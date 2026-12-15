import {
  alertCoverage,
  pendingAlerts,
  readDirectOnly,
  recordJobChannel,
  schema,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { ALERT_SENDER } from "@northstar/inbox";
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
