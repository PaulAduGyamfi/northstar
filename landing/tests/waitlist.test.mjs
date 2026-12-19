import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { onRequest } from "../functions/api/waitlist.js";

const origin = "https://northstar.example";
const address = "apply+early@example.org";
const migration = readFileSync(new URL("../migrations/0001_waitlist.sql", import.meta.url), "utf8");

function fixture(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(migration);
  const WAITLIST = {
    prepare: (sql) => ({
      bind: (...args) => ({
        run() {
          const { changes } = db.prepare(sql).run(...args);
          return { success: true, meta: { changes } };
        },
      }),
    }),
  };
  return { db, WAITLIST };
}

async function submit(
  WAITLIST,
  { email = address, website = "", method = "POST", headers, raw } = {},
  context = {},
) {
  const request = new Request(origin + "/api/waitlist", {
    method,
    headers: { Origin: origin, "Content-Type": "application/json; charset=utf-8", ...headers },
    body: method === "POST" ? (raw ?? JSON.stringify({ email, website })) : null,
  });
  const response = await onRequest({
    request,
    env: { WAITLIST, ...context.env },
    waitUntil: context.waitUntil,
  });
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(await response.json(), { ok: response.status === 200 });
  return response.status;
}

test("repeated signups share one case-insensitive record and the same response", async (t) => {
  const { db, WAITLIST } = fixture(t);
  const statuses = await Promise.all([
    submit(WAITLIST, { email: "  Apply+EARLY@Example.org " }),
    submit(WAITLIST),
  ]);
  assert.deepEqual(statuses, [200, 200]);
  const rows = db.prepare("SELECT * FROM waitlist").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, address);
  assert.equal(new Date(rows[0].created_at).toISOString(), rows[0].created_at);
  assert.throws(
    () => db.prepare("INSERT INTO waitlist (email) VALUES (?)").run(address.toUpperCase()),
    /UNIQUE/,
  );
});

test("rejects malformed or cross-origin submissions before persistence", async (t) => {
  const { db, WAITLIST } = fixture(t);
  assert.equal(await submit(WAITLIST, { method: "GET" }), 405);
  for (const Origin of [
    "",
    "null",
    origin + ".invalid",
    origin + ":443",
    "http://northstar.example",
  ]) {
    assert.equal(await submit(WAITLIST, { headers: { Origin } }), 403);
  }
  assert.equal(await submit(WAITLIST, { headers: { "Content-Type": "text/plain" } }), 415);
  assert.equal(await submit(WAITLIST, { raw: " ".repeat(1025) }), 413);
  for (const raw of ["{", "null", "[]", "{}", "1"]) {
    assert.equal(await submit(WAITLIST, { raw }), 400);
  }
  assert.equal(await submit(WAITLIST, { website: "https://bot.invalid" }), 400);
  for (const email of [
    null,
    123,
    "",
    "a@",
    "name @example.org",
    "a@@example.org",
    "a..b@example.org",
    "a@host",
    "a@-bad.example",
    "a@example.org\nb@example.org",
    "a".repeat(65) + "@example.org",
    "a@" + ("b".repeat(63) + ".").repeat(4) + "org",
  ]) {
    assert.equal(await submit(WAITLIST, { email }), 400);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM waitlist").get().count, 0);
});

test("missing bindings and write failures cannot confirm a signup", async (t) => {
  const { db, WAITLIST } = fixture(t);
  assert.equal(await submit(undefined), 503);
  db.exec("DROP TABLE waitlist");
  assert.equal(await submit(WAITLIST), 503);
});

function withMail(t, send) {
  const pending = [];
  const transport = t.mock.method(globalThis, "fetch", send);
  const env = {
    PUBLIC_ORIGIN: origin,
    WAITLIST_FROM_EMAIL: "team@example.com",
    BREVO_API_KEY: crypto.randomUUID(),
  };
  return { env, waitUntil: (task) => pending.push(task), pending, transport };
}

test("only the new insert schedules one private confirmation without waiting for Brevo", async (t) => {
  const { WAITLIST } = fixture(t);
  const provider = Promise.withResolvers();
  const mail = withMail(t, () => provider.promise);
  const statuses = await Promise.all([
    submit(WAITLIST, {}, mail),
    submit(WAITLIST, { email: address.toUpperCase() }, mail),
  ]);
  assert.deepEqual(statuses, [200, 200]);
  assert.equal(mail.pending.length, 1);
  provider.resolve(new Response(null, { status: 201 }));
  await Promise.all(mail.pending);
  assert.equal(mail.transport.mock.callCount(), 1);
  const [url, options] = mail.transport.mock.calls[0].arguments;
  assert.equal(url, "https://api.brevo.com/v3/smtp/email");
  assert.equal(options.method, "POST");
  assert.equal(options.redirect, "error");
  assert.equal(options.headers["api-key"], mail.env.BREVO_API_KEY);
  const message = JSON.parse(options.body);
  assert.deepEqual(message.to, [{ email: address }]);
  assert.deepEqual(message.sender, { email: mail.env.WAITLIST_FROM_EMAIL, name: "Northstar" });
  assert.deepEqual(message.replyTo, message.sender);
  assert.match(message.headers.idempotencyKey, /^[0-9a-f-]{36}$/);
  assert.match(message.subject, /Northstar waitlist/);
  for (const part of [message.htmlContent, message.textContent]) {
    assert.doesNotMatch(part, /#demo|try (the )?demo/i);
    assert.ok(part.includes("early access"));
    assert.match(part, /reply to this email/i);
    assert.match(part, /remove your address/i);
    assert.doesNotMatch(part, /ignore this|when your early access is ready/i);
    assert.ok(!part.includes(address));
    assert.ok(!part.includes(mail.env.BREVO_API_KEY));
  }
  assert.ok(message.htmlContent.includes(origin + "/assets/waitlist-sky.jpg"));
});

test("signup stays available without secrets and local or preview traffic never sends", async (t) => {
  const { WAITLIST } = fixture(t);
  const mail = withMail(t, () => new Response(null, { status: 201 }));
  for (const [index, disabled] of [
    { WAITLIST_FROM_EMAIL: "" },
    { BREVO_API_KEY: undefined },
    { PUBLIC_ORIGIN: "https://other.example" },
  ].entries()) {
    const email = "local" + index + "@example.com";
    assert.equal(
      await submit(WAITLIST, { email }, { ...mail, env: { ...mail.env, ...disabled } }),
      200,
    );
    assert.equal(await submit(WAITLIST, { email }, mail), 200);
  }
  assert.equal(await submit(WAITLIST, { website: "bot" }, mail), 400);
  assert.equal(await submit(undefined, {}, mail), 503);
  assert.equal(mail.pending.length, 0);
  assert.equal(mail.transport.mock.callCount(), 0);
});

test("provider errors and timeouts preserve signup and never log personal data or retry blindly", async (t) => {
  const { db, WAITLIST } = fixture(t);
  const log = t.mock.method(console, "error", () => {});
  const mail = withMail(t, async () => {
    throw new Error(address);
  });
  mail.transport.mock.mockImplementationOnce(async () => new Response(address, { status: 401 }));
  for (const email of [address, "second@example.org"]) {
    assert.equal(await submit(WAITLIST, { email }, mail), 200);
    await Promise.all(mail.pending);
    assert.equal(await submit(WAITLIST, { email }, mail), 200);
  }
  assert.equal(db.prepare("SELECT COUNT(*) AS count FROM waitlist").get().count, 2);
  assert.equal(mail.transport.mock.callCount(), 2);
  assert.equal(log.mock.callCount(), 2);
  const logs = JSON.stringify(log.mock.calls.map((call) => call.arguments));
  assert.match(logs, /401/);
  assert.ok(!logs.includes("@"));
  assert.ok(!logs.includes(mail.env.BREVO_API_KEY));
});
