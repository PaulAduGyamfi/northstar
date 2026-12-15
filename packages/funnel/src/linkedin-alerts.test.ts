import { createHash } from "node:crypto";
import * as store from "@northstar/db";
import {
  alertCoverage,
  pendingAlerts,
  readDirectOnly,
  recordJobChannel,
  saveAlert,
  schema,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { ALERT_SENDER, GmailError } from "@northstar/inbox";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { importAlerts } from "./linkedin-alerts.js";

const now = new Date("2026-12-15T00:00:00Z");
const mailbox = "reader@example.com";
let test: Awaited<ReturnType<typeof createTestDb>>;
let owner: CandidateId;
beforeEach(async () => {
  test = await createTestDb();
  const [row] = await test.db.insert(schema.candidate).values({ displayName: "Test" }).returning();
  owner = CandidateId.parse(row?.id);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await test.close();
});
function setup() {
  const headers = (id: string) => ({
    id,
    threadId: id,
    from: ALERT_SENDER,
    senderDomain: "linkedin.com",
    subject: "",
    deliveredTo: mailbox,
    authenticationResults:
      id === "fake" ? null : "mx.google.com; dmarc=pass header.from=linkedin.com",
    receivedAt: now,
  });
  const gmail = {
    listIds: vi.fn(async () => ["one", "two", "fake"].map((id) => ({ id, threadId: id }))),
    getHeaders: vi.fn(async (id: string) => headers(id)),
    getFull: vi.fn(async (id: string) => ({
      ...headers(id),
      body: "Engineer\nGlobex Inc\nBoston, MA\nView job: https://www.linkedin.com/comm/jobs/view/12345?secret=value",
    })),
  };
  return { gmail, run: () => importAlerts(test.db, owner, gmail, mailbox, now) };
}
async function board(url: string, location = "Boston, MA, USA") {
  const { db } = test;
  const [c] = await db
    .insert(schema.company)
    .values({ candidateId: owner, name: "Globex" })
    .onConflictDoNothing()
    .returning();
  const companyId = c?.id ?? (await db.select().from(schema.company))[0]?.id;
  const [j] = await db
    .insert(schema.job)
    .values({
      candidateId: owner,
      companyId: companyId ?? null,
      title: "Engineer",
      url,
      location,
      status: "ready",
    })
    .returning();
  if (!j) throw new Error("missing job");
  await recordJobChannel(db, owner, "direct", [j.id]);
  return j.id;
}
it("resumes a 30-day import and attaches later employer evidence without creating a second job", async () => {
  const { gmail, run } = setup();
  await run();
  expect(gmail.listIds).toHaveBeenCalledWith(
    `from:${ALERT_SENDER} newer_than:30d -in:spam -in:trash`,
  );
  expect(gmail.getFull.mock.calls.flat()).toEqual(["one", "two"]);
  expect(await pendingAlerts(test.db, owner, now)).toEqual([
    { postingId: "12345", title: "Engineer", company: "Globex Inc", location: "Boston, MA" },
  ]);
  expect(await test.db.select().from(schema.job)).toHaveLength(0);
  const id = await board("https://example.com/jobs/1");
  await run();
  expect(gmail.getFull).toHaveBeenCalledTimes(2);
  expect(await alertCoverage(test.db, owner, now)).toEqual({
    messages: 2,
    unique: 1,
    duplicates: 1,
    jobIds: new Set([id]),
  });
  expect(await readDirectOnly(test.db, owner)).toEqual(new Set());
  expect(await test.db.select().from(schema.job)).toHaveLength(1);
});
it("never guesses between multiple employer requisitions", async () => {
  await board("https://example.com/a");
  await board("https://example.com/b");
  await setup().run();
  expect(await pendingAlerts(test.db, owner, now)).toHaveLength(1);
});
it("links an alert to the employer before Check now reads the next message", async () => {
  const { gmail } = setup();
  const jobId = await board("https://example.com/jobs/1");
  const getHeaders = gmail.getHeaders.getMockImplementation();
  if (!getHeaders) throw new Error("missing stub");
  gmail.getHeaders.mockImplementation(async (id) => {
    if (id === "two") {
      expect((await alertCoverage(test.db, owner, now)).jobIds).toEqual(new Set([jobId]));
      expect(await readDirectOnly(test.db, owner)).toEqual(new Set());
    }
    return getHeaders(id);
  });
  await importAlerts(test.db, owner, gmail, mailbox, now, { manual: true });
});
it("retries an unavailable employer index after importing the rest of the mail", async () => {
  const { gmail } = setup();
  const jobId = await board("https://example.com/jobs/1");
  const targets = vi.spyOn(store, "alertTargets").mockRejectedValueOnce(new Error("offline"));
  await importAlerts(test.db, owner, gmail, mailbox, now, { manual: true });
  expect(targets).toHaveBeenCalledTimes(2);
  expect(gmail.getFull.mock.calls.flat()).toEqual(["one", "two"]);
  expect((await alertCoverage(test.db, owner, now)).jobIds).toEqual(new Set([jobId]));
});
it("reuses one board snapshot during a scan and checks again for new employer postings at the end", async () => {
  const { gmail } = setup();
  const targets = vi.spyOn(store, "alertTargets");
  const full = gmail.getFull.getMockImplementation();
  if (!full) throw new Error("missing stub");
  gmail.listIds.mockResolvedValue(["1", "2", "3"].map((id) => ({ id, threadId: id })));
  let jobId: string | undefined;
  gmail.getFull.mockImplementation(async (id) => {
    const mail = await full(id);
    if (id === "3") jobId = await board("https://example.com/jobs/1");
    return { ...mail, body: mail.body.replace("12345", id) };
  });
  await importAlerts(test.db, owner, gmail, mailbox, now, { manual: true });
  expect(targets).toHaveBeenCalledTimes(2);
  expect((await alertCoverage(test.db, owner, now)).jobIds).toEqual(new Set([jobId]));
  expect(await pendingAlerts(test.db, owner, now)).toEqual([]);
});
it("matches only the stored card when a repeat carries conflicting employer details", async () => {
  const { gmail } = setup();
  await board("https://example.com/jobs/1");
  const full = gmail.getFull.getMockImplementation();
  if (!full) throw new Error("missing stub");
  const first = await full("one");
  gmail.getFull.mockResolvedValueOnce({
    ...first,
    receivedAt: new Date(now.getTime() - 1000),
    body: first.body.replace("Globex Inc", "Different Company"),
  });
  await importAlerts(test.db, owner, gmail, mailbox, now, { manual: true });
  expect((await alertCoverage(test.db, owner, now)).jobIds).toEqual(new Set());
});
it("never accepts an employer URL or job reference from an email card", async () => {
  const card = { postingId: "42", title: "Engineer", company: "Globex", location: "Boston" };
  const extra = {
    ...card,
    employerUrl: "https://example.com/jobs/1",
    jobId: await board("https://example.com/jobs/1"),
  };
  expect(await saveAlert(test.db, owner, previousDigest("one"), now, [extra])).toEqual([card]);
  expect(await test.db.select().from(schema.alertLead)).toEqual([
    { ...card, candidateId: owner, lastSeen: now, employerUrl: null, jobId: null },
  ]);
});
it("retains earlier receipts after an interrupted batch and retries only unfinished messages", async () => {
  const { gmail, run } = setup();
  const fn = gmail.getFull.getMockImplementation();
  if (!fn) throw new Error("missing stub");
  gmail.getFull.mockImplementationOnce(fn).mockRejectedValueOnce(new Error("offline"));
  await expect(run()).rejects.toThrow("offline");
  await run();
  expect(gmail.getFull.mock.calls.flat()).toEqual(["one", "two", "two"]);
});

it("limits each run to twenty messages and resumes without losing the last card", async () => {
  const { gmail, run } = setup();
  gmail.listIds.mockResolvedValue(
    Array.from({ length: 21 }, (_, i) => ({ id: String(i), threadId: String(i) })),
  );
  await run();
  expect(gmail.getFull).toHaveBeenCalledTimes(20);
  await run();
  expect(gmail.getFull).toHaveBeenCalledTimes(21);
  expect(await alertCoverage(test.db, owner, now)).toEqual({
    messages: 21,
    unique: 1,
    duplicates: 20,
    jobIds: new Set(),
  });
  expect((await alertCoverage(test.db, owner, new Date("2027-01-16"))).unique).toBe(0);
});

function previousDigest(id: string) {
  return createHash("sha256").update(owner).update(":").update(id).digest("hex");
}

it("checks the whole month on demand and counts already imported messages without rereading them", async () => {
  const { gmail, run } = setup();
  const ids = Array.from({ length: 45 }, (_, i) => String(i));
  gmail.listIds.mockResolvedValue([...ids, "44"].map((id) => ({ id, threadId: id })));
  await run();
  expect(gmail.getFull).toHaveBeenCalledTimes(20);
  await saveAlert(test.db, owner, previousDigest("21"), now, []);
  const onProgress = vi.fn();
  const scan = () =>
    importAlerts(test.db, owner, gmail, mailbox, now, { manual: true, onProgress });
  const result = { checked: 45, total: 45, listings: 1 };
  expect(await scan()).toEqual(result);
  expect(onProgress).toHaveBeenNthCalledWith(1, { checked: 20, total: 45 });
  expect(onProgress).toHaveBeenLastCalledWith({ checked: 45, total: 45 });
  expect(gmail.listIds).toHaveBeenCalledTimes(2);
  expect(await scan()).toEqual(result);
  expect(gmail.listIds).toHaveBeenCalledTimes(3);
  expect(gmail.getHeaders).toHaveBeenCalledTimes(45);
  expect(gmail.getFull).toHaveBeenCalledTimes(45);
  expect((await alertCoverage(test.db, owner, now)).messages).toBe(45);
});

it("recovers empty and ignored receipts on demand after rechecking delivery and age", async () => {
  const { gmail, run } = setup();
  const header = gmail.getHeaders.getMockImplementation();
  const full = gmail.getFull.getMockImplementation();
  if (!header || !full) throw new Error("missing stub");
  gmail.getHeaders.mockRejectedValueOnce(new GmailError("deleted", 404));
  gmail.getFull.mockResolvedValueOnce({ ...(await full("two")), body: "" });
  await run();
  await run();
  expect(gmail.getHeaders).toHaveBeenCalledTimes(3);
  expect((await alertCoverage(test.db, owner, now)).unique).toBe(0);
  gmail.listIds.mockResolvedValue(
    ["one", "two", "fake", "old"].map((id) => ({ id, threadId: id })),
  );
  gmail.getHeaders.mockImplementation(async (id) => ({
    ...(await header(id)),
    receivedAt: id === "old" ? new Date(now.getTime() - 31 * 86_400_000) : now,
  }));
  expect(await importAlerts(test.db, owner, gmail, mailbox, now, { manual: true })).toEqual({
    checked: 4,
    total: 4,
    listings: 1,
  });
  expect(gmail.getFull.mock.calls.flat()).toEqual(["two", "one", "two"]);
  expect(await test.db.select().from(schema.alertReceipt)).toHaveLength(4);
  expect((await alertCoverage(test.db, owner, now)).messages).toBe(2);
});

it("keeps one receipt when the scheduled pass commits during a manual read", async () => {
  const { gmail } = setup();
  const scheduled = setup();
  const full = gmail.getFull.getMockImplementation();
  if (!full) throw new Error("missing stub");
  gmail.getFull.mockImplementationOnce(async (id) => {
    await scheduled.run();
    return full(id);
  });
  await importAlerts(test.db, owner, gmail, mailbox, now, { manual: true });
  expect(await test.db.select().from(schema.alertReceipt)).toHaveLength(3);
  expect(await alertCoverage(test.db, owner, now)).toEqual({
    messages: 2,
    unique: 1,
    duplicates: 1,
    jobIds: new Set(),
  });
});

it("recovers missed cards from empty and partial receipts once without counting the messages twice", async () => {
  const { gmail, run } = setup();
  const original = {
    postingId: "12345",
    title: "Engineer",
    company: "Globex Inc",
    location: "Boston, MA",
  };
  await saveAlert(test.db, owner, previousDigest("one"), now, [original]);
  await saveAlert(test.db, owner, previousDigest("two"), now, []);
  await saveAlert(test.db, owner, previousDigest("fake"), now, null);
  const old = gmail.getFull.getMockImplementation();
  if (!old) throw new Error("missing stub");
  gmail.getFull.mockImplementation(async (id) => {
    const mail = await old(id);
    const missed = mail.body
      .replace("12345", "12346")
      .replace("View job:", "This company is actively hiring\nView job:");
    return { ...mail, body: id === "one" ? [mail.body, missed].join("\n----------\n") : missed };
  });
  await run();
  await run();
  expect(gmail.getHeaders.mock.calls.flat()).toEqual(["one", "two", "fake"]);
  expect(gmail.getFull.mock.calls.flat()).toEqual(["one", "two"]);
  expect(await alertCoverage(test.db, owner, now)).toEqual({
    messages: 2,
    unique: 2,
    duplicates: 1,
    jobIds: new Set(),
  });
  expect(await test.db.select().from(schema.alertReceipt)).toHaveLength(3);
});

it("reserves the 20-message budget for new deliveries first and resumes old receipts later", async () => {
  const { gmail, run } = setup();
  const ids = Array.from({ length: 20 }, (_, i) => String(i));
  for (const id of ids) await saveAlert(test.db, owner, previousDigest(id), now, []);
  gmail.listIds.mockResolvedValue([...ids, "new", "new"].map((id) => ({ id, threadId: id })));
  await run();
  expect(gmail.getFull.mock.calls.flat()).toEqual(["new", ...ids.slice(0, 19)]);
  await run();
  expect(gmail.getFull.mock.calls.flat()).toEqual(["new", ...ids]);
  expect((await alertCoverage(test.db, owner, now)).messages).toBe(21);
});

it("rechecks old ignored headers once and uses delivery time when a signature now verifies", async () => {
  const { gmail, run } = setup();
  const receivedAt = new Date(now.getTime() - 25 * 86_400_000);
  const authenticationResults =
    'mx.google.com; dkim=pass header.i=@linkedin.com header.s=a header.b="ab012+/x"';
  await saveAlert(test.db, owner, previousDigest("one"), now, null);
  gmail.listIds.mockResolvedValue([{ id: "one", threadId: "one" }]);
  const old = gmail.getFull.getMockImplementation();
  if (!old) throw new Error("missing stub");
  const mail = { ...(await old("one")), receivedAt, authenticationResults };
  gmail.getHeaders.mockResolvedValue(mail);
  gmail.getFull.mockResolvedValue(mail);
  await run();
  await run();
  expect(gmail.getFull).toHaveBeenCalledTimes(1);
  expect(await alertCoverage(test.db, owner, now)).toEqual({
    messages: 1,
    unique: 1,
    duplicates: 0,
    jobIds: new Set(),
  });
  expect(
    (await alertCoverage(test.db, owner, new Date(now.getTime() + 6 * 86_400_000))).messages,
  ).toBe(0);
});
