import { CandidateId } from "@northstar/domain";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import {
  decideMailStatusProposal,
  moveByMail,
  recordMailStatusProposal,
} from "./mail-status-write.js";
import {
  claimConfirmedNotification,
  confirmedNotifyKey,
  readConfirmedToNotify,
} from "./push-event-write.js";
import { pushNotification } from "./push-schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// The push for a company confirming an application (#794) on the real write paths, PGlite.
// Invented Gmail ids only.

// The Gate's clock for these tests: an hour after the emails below are handled.
const NOW = new Date("2026-11-25T12:00:00Z");
const AT = new Date("2026-11-25T11:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

const gateNow = (at: Date) =>
  db.execute(sql`select set_config('northstar.gate_test_now', ${at.toISOString()}, false)`);

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await gateNow(NOW);
});
afterEach(() => close());

// The inbox run moving the application by itself, or Paul confirming in the Inbox.
async function confirm(by: "system" | "user", gmailMessageId = "a1", at = AT): Promise<void> {
  const moved = await moveByMail(db, {
    candidateId,
    applicationId,
    gmailMessageId,
    kind: "confirmation",
    from: "submitted",
    to: "confirmed",
    by,
    now: at,
  });
  if (!moved.ok) throw new Error(`move: ${moved.error.kind}`);
}

// The inbox run filing a proposal the email may confirm the application.
async function propose(to: "confirmed" | "in_process" = "confirmed", gmailMessageId = "b1") {
  const filed = await recordMailStatusProposal(db, {
    candidateId,
    applicationId,
    gmailMessageId,
    kind: to === "confirmed" ? "confirmation" : "interview_request",
    from: "submitted",
    to,
    reason: "sender_not_verified",
    now: AT,
  });
  if (!filed.ok) throw new Error("proposal refused");
}

describe("the confirmed push (#794)", () => {
  it("lists a confirmation the company's domain vouched for as checked, and claims it once", async () => {
    await confirm("system");
    const listed = await readConfirmedToNotify(db, candidateId);
    const first = await claimConfirmedNotification(db, candidateId, applicationId);
    const second = await claimConfirmedNotification(db, candidateId, applicationId);
    expect([listed, first.kind, second.kind, await readConfirmedToNotify(db, candidateId)]).toEqual(
      [[{ applicationId, checked: true }], "claimed", "already_claimed", []],
    );
  });

  it("lists a proposal that an email may confirm the application as unchecked", async () => {
    await propose("confirmed");
    expect(await readConfirmedToNotify(db, candidateId)).toEqual([
      { applicationId, checked: false },
    ]);
  });

  it("claims under the application's own key, so one push covers a proposal and a later move", async () => {
    await propose("confirmed");
    await claimConfirmedNotification(db, candidateId, applicationId);
    await confirm("system", "c1");
    const keys = await db
      .select({ key: pushNotification.itemKey })
      .from(pushNotification)
      .where(eq(pushNotification.candidateId, candidateId));
    expect([keys, await readConfirmedToNotify(db, candidateId)]).toEqual([
      [{ key: confirmedNotifyKey(applicationId) }],
      [],
    ]);
  });

  it("never lists or claims Paul's own confirm from the Inbox", async () => {
    await confirm("user");
    expect([
      await readConfirmedToNotify(db, candidateId),
      (await claimConfirmedNotification(db, candidateId, applicationId)).kind,
    ]).toEqual([[], "not_found"]);
  });

  it("never lists or claims a proposal Paul dismissed", async () => {
    await propose("confirmed");
    const decided = await decideMailStatusProposal(db, {
      candidateId,
      gmailMessageId: "b1",
      decision: "dismiss",
    });
    if (!decided.ok) throw new Error(decided.error.kind);
    expect([
      await readConfirmedToNotify(db, candidateId),
      (await claimConfirmedNotification(db, candidateId, applicationId)).kind,
    ]).toEqual([[], "not_found"]);
  });

  it("never lists a proposal Paul already confirmed himself", async () => {
    await propose("confirmed");
    const decided = await decideMailStatusProposal(db, {
      candidateId,
      gmailMessageId: "b1",
      decision: "confirm",
      seenStatus: "submitted",
    });
    if (!decided.ok) throw new Error(decided.error.kind);
    expect(await readConfirmedToNotify(db, candidateId)).toEqual([]);
  });

  it("never lists a proposal toward another status", async () => {
    await propose("in_process");
    expect(await readConfirmedToNotify(db, candidateId)).toEqual([]);
  });

  it("never lists or claims a confirmation older than the window, so turning push on sends no backlog", async () => {
    await confirm("system");
    await gateNow(new Date("2026-11-26T12:00:00Z"));
    expect([
      await readConfirmedToNotify(db, candidateId),
      (await claimConfirmedNotification(db, candidateId, applicationId)).kind,
    ]).toEqual([[], "not_found"]);
  });

  it("never lists or claims another candidate's confirmation", async () => {
    await confirm("system");
    const other = await seedApplication(db, "submitted");
    const otherCandidate = CandidateId.parse(other.candidateId);
    expect([
      await readConfirmedToNotify(db, otherCandidate),
      (await claimConfirmedNotification(db, otherCandidate, applicationId)).kind,
    ]).toEqual([[], "not_found"]);
  });

  it("refuses a claim for an id that isn't one", async () => {
    expect((await claimConfirmedNotification(db, candidateId, "../x")).kind).toBe("not_found");
  });
});
