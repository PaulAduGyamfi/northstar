import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { onRequest as observe } from "../functions/api/study.js";
import { onRequest as signup } from "../functions/api/waitlist.js";

const origin = "https://northstar.example";

function setup(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  db.exec(readFileSync("migrations/0001_waitlist.sql", "utf8"));
  db.exec(readFileSync("scripts/study.sql", "utf8"));
  const env = {
    PUBLIC_ORIGIN: origin,
    HEADLINE_STUDY: "1",
    WAITLIST: {
      prepare: (sql) => ({
        bind: (...args) => ({
          run: () => ({ success: true, meta: db.prepare(sql).run(...args) }),
        }),
      }),
    },
  };
  async function send(action, headline, event, options = {}) {
    const jobs = [];
    const waitlist = action === signup;
    const request = new Request(origin + (waitlist ? "/api/waitlist" : "/api/study"), {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
        "X-Headline": headline,
        "X-Goal": event,
        ...options.headers,
      },
      body: waitlist ? JSON.stringify({ email: "test@example.org" }) : options.body,
    });
    const response = await action({ request, env, waitUntil: (job) => jobs.push(job) });
    await Promise.all(jobs);
    return response;
  }
  return { env, db, send };
}

test("only enrolled variants and approved goals from the configured origin count", async (t) => {
  const { env, db, send } = setup(t);
  for (const [variant, goal, options] of [
    ["A", "signup"],
    ["A", "email"],
    ["bad", "visit"],
    ["A", "visit", { body: "unexpected" }],
    ["A", "visit", { headers: { Origin: "https://other.example" } }],
  ])
    assert.equal((await send(observe, variant, goal, options)).ok, false);
  assert.equal((await send(observe, "B", "visit")).status, 204);
  env.HEADLINE_STUDY = "0";
  assert.equal((await send(observe, "A", "visit")).ok, false);
  assert.deepEqual(
    db
      .prepare("SELECT * FROM headline_study")
      .all()
      .map((row) => ({ ...row })),
    [{ headline: "B", goal: "visit", n: 1 }],
  );
});

test("only the winning insert counts and measurement failures cannot block signup", async (t) => {
  const { db, send } = setup(t);
  assert.deepEqual(await (await send(signup, "B")).json(), { ok: true });
  assert.deepEqual(await (await send(signup, "A")).json(), { ok: true });
  assert.deepEqual(
    db
      .prepare("SELECT * FROM headline_study")
      .all()
      .map((row) => ({ ...row })),
    [{ headline: "B", goal: "signup", n: 1 }],
  );
  db.exec("DROP TABLE headline_study; DELETE FROM waitlist;");
  const log = t.mock.method(console, "error", () => {});
  assert.equal((await send(signup, "A")).status, 200);
  assert.equal(log.mock.callCount(), 1);
  assert.doesNotMatch(JSON.stringify(log.mock.calls), /@/);
});

test("Cloudflare can represent a bodyless POST as an empty stream", async (t) => {
  const { send } = setup(t);
  assert.equal((await send(observe, "A", "visit", { body: "" })).status, 204);
});
