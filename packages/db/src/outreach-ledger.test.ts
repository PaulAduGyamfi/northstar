import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { recordDeadLetter, resolveDeadLetter } from "./dead-letter-write.js";
import { claimOutreachDraft, markNothingWritten } from "./outreach-ledger.js";
import { recordDraft } from "./reply-ledger-write.js";
import { createTestDb, seedApplication, setGateClock } from "./test/pglite.js";

// The outreach note writer's claims (NS-538) on PGlite: an attempt in doubt is never followed by a
// blind second create. Invented ids only.

// The Gate's clock is pinned an hour before the real one: a letter's Try again is stamped by the
// database's own now() (in production both are the same clock).
const T0 = new Date(Date.now() - 60 * 60_000);
const DECISION = "44444444-4444-4444-8444-444444444444";
// Past the claim's 5-minute lease.
const lapse = (n: number) => setGateClock(db, new Date(T0.getTime() + n * 6 * 60_000));

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "submitted")).candidateId);
  await setGateClock(db, T0);
});
afterEach(() => close());

const claim = () => claimOutreachDraft(db, candidateId, DECISION);

// The drafts pass's "can't tell" letter for this decision, and Paul's Try again on it.
async function letterRetriedByPaul(): Promise<void> {
  const letter = await recordDeadLetter(db, {
    candidateId,
    kind: "mail.outreach_draft",
    subject: `approval_decision:${DECISION}`,
    reasonCode: "draft_outcome_unknown",
    attempts: 1,
    idempotencyKey: `mail.outreach_draft:${DECISION}:1`,
  });
  if (!letter.ok) throw new Error(letter.error.field);
  const resolved = await resolveDeadLetter(db, {
    candidateId,
    deadLetterId: letter.value.deadLetterId,
    action: "retry",
    actor: "user",
  });
  if (!resolved.ok) throw new Error(resolved.error.kind);
}

describe("claimOutreachDraft (NS-538)", () => {
  it("takes the first claim, and a second caller waits while it is live", async () => {
    expect([await claim(), await claim()]).toEqual([
      { state: "new", attempt: 1 },
      { state: "in_progress", retryAt: new Date(T0.getTime() + 5 * 60_000) },
    ]);
  });

  it("answers done with the recorded draft", async () => {
    await claim();
    await recordDraft(db, candidateId, DECISION, "18c3f0a2b4d6bb01", "outreach");
    expect(await claim()).toEqual({ state: "done", draftMessageId: "18c3f0a2b4d6bb01" });
  });

  it("answers unknown, and takes no claim, after a lapsed attempt with no outcome", async () => {
    await claim();
    await lapse(1);
    expect([await claim(), await claim()]).toEqual([{ state: "unknown" }, { state: "unknown" }]);
  });

  it("claims afresh after an attempt the writer marked as writing nothing", async () => {
    await claim();
    await markNothingWritten(db, candidateId, DECISION, 1);
    await lapse(1);
    expect(await claim()).toEqual({ state: "new", attempt: 2 });
  });

  it("claims afresh once Paul presses Try again on the can't-tell letter", async () => {
    await claim();
    await lapse(1);
    await claim();
    await letterRetriedByPaul();
    expect(await claim()).toEqual({ state: "new", attempt: 2 });
  });

  it("is in doubt again after a new attempt that ends with no outcome, even after Paul's Try again", async () => {
    await claim();
    await lapse(1);
    await letterRetriedByPaul();
    // Later than the Try again, on the real clock.
    await setGateClock(db, new Date(Date.now() + 60_000));
    await claim();
    await setGateClock(db, new Date(Date.now() + 10 * 60_000));
    expect(await claim()).toEqual({ state: "unknown" });
  });

  it("never lets a late run's mark clear a newer run's attempt", async () => {
    await claim();
    await markNothingWritten(db, candidateId, DECISION, 1);
    await lapse(1);
    await claim();
    // The first run, late, marks its own attempt again; the second attempt stays in doubt.
    await markNothingWritten(db, candidateId, DECISION, 1);
    await lapse(2);
    expect(await claim()).toEqual({ state: "unknown" });
  });

  it("marks an attempt once however often it is marked", async () => {
    await claim();
    await markNothingWritten(db, candidateId, DECISION, 1);
    await markNothingWritten(db, candidateId, DECISION, 1);
    const rows = (await db.execute(
      `select count(*)::int as n from domain_event where type = 'outreach.draft_not_written'`,
    )) as unknown as { rows: { n: number }[] };
    expect(rows.rows[0]?.n).toBe(1);
  });
});
