import { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readOutreachOutcomes, recordOutreachOutcome } from "./outreach-outcome-write.js";
import { addOutreachTarget, forgetOutreachTarget } from "./outreach-write.js";
import { readApplicationTimeline } from "./pipeline-read.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// What came of writing to someone (NS-538 slice 4c-1) on PGlite. Invented people and example
// addresses only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let targetId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  const added = await addOutreachTarget(db, {
    candidateId,
    applicationId,
    contactId: null,
    firstName: "Dana",
    lastName: "Quill",
    role: "hiring_manager",
    knownFrom: "none",
    email: "dana.quill@initech.example",
    emailSource: "paul",
  });
  if (!added.ok) throw new Error(added.error.kind);
  targetId = added.id;
});
afterEach(() => close());

const outcomeEvents = () =>
  db
    .select({ payload: domainEvent.payload, actor: domainEvent.actor, reason: domainEvent.reason })
    .from(domainEvent)
    .where(and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.type, "outreach.outcome")));

describe("recordOutreachOutcome (NS-538 slice 4c-1)", () => {
  it("records Paul's word once, with ids, the outcome and the role only", async () => {
    const first = await recordOutreachOutcome(db, { candidateId, targetId, outcome: "referral" });
    const again = await recordOutreachOutcome(db, { candidateId, targetId, outcome: "referral" });
    expect([first, again, await outcomeEvents()]).toEqual([
      "recorded",
      "already",
      [
        {
          payload: { applicationId, targetId, outcome: "referral", role: "hiring_manager" },
          actor: "user",
          reason: "Someone you wrote to referred you",
        },
      ],
    ]);
  });

  it("shows on the application's timeline", async () => {
    await recordOutreachOutcome(db, { candidateId, targetId, outcome: "replied" });
    const timeline = await readApplicationTimeline(db, candidateId, applicationId);
    expect(
      (timeline?.items ?? [])
        .filter((i) => i.type === "outreach.outcome")
        .map((i) => [i.actor, i.line]),
    ).toEqual([["user", "Someone you wrote to replied"]]);
  });

  it("lists an application's outcomes by person", async () => {
    await recordOutreachOutcome(db, { candidateId, targetId, outcome: "replied" });
    await recordOutreachOutcome(db, { candidateId, targetId, outcome: "intro" });
    expect(await readOutreachOutcomes(db, candidateId, applicationId)).toEqual([
      { targetId, outcome: "replied" },
      { targetId, outcome: "intro" },
    ]);
  });

  it("no longer lists a forgotten person's outcomes", async () => {
    await recordOutreachOutcome(db, { candidateId, targetId, outcome: "replied" });
    await forgetOutreachTarget(db, candidateId, targetId);
    expect(await readOutreachOutcomes(db, candidateId, applicationId)).toEqual([]);
  });

  it("answers not found for a forgotten person or another candidate's", async () => {
    const other = await seedApplication(db, "submitted");
    const elsewhere = await recordOutreachOutcome(db, {
      candidateId: CandidateId.parse(other.candidateId),
      targetId,
      outcome: "replied",
    });
    await forgetOutreachTarget(db, candidateId, targetId);
    const forgotten = await recordOutreachOutcome(db, {
      candidateId,
      targetId,
      outcome: "replied",
    });
    expect([elsewhere, forgotten, (await outcomeEvents()).length]).toEqual([
      "not_found",
      "not_found",
      0,
    ]);
  });
});
