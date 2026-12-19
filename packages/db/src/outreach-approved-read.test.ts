import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decideApprovals, undoDecision } from "./approval-write.js";
import type { Db } from "./db.js";
import { outreachRequestIds, readApprovedOutreach } from "./outreach-approved-read.js";
import {
  addOutreachTarget,
  fileOutreachDraft,
  forgetOutreachTarget,
  optOutTarget,
} from "./outreach-write.js";
import { claimDraft, recordDraft } from "./reply-ledger-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, setGateClock } from "./test/pglite.js";

// The approved outreach notes the drafts pass writes as Gmail drafts (NS-538) on PGlite.
// Invented people and example addresses only.

const T0 = new Date("2026-12-19T06:00:00.000Z");
// Past the Gate's 2-minute undo window.
const AFTER_UNDO = 3 * 60 * 1000;

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, T0);
});
afterEach(() => close());

async function target(email = "dana.quill@initech.example"): Promise<string> {
  const added = await addOutreachTarget(db, {
    candidateId,
    applicationId,
    contactId: null,
    firstName: "Dana",
    lastName: "Quill",
    role: "team_engineer",
    knownFrom: "none",
    email,
    emailSource: "paul",
  });
  if (!added.ok) throw new Error(added.error.kind);
  return added.id;
}

async function filed(targetId: string, to = "dana.quill@initech.example"): Promise<string> {
  const result = await fileOutreachDraft(db, {
    candidateId,
    note: {
      targetId,
      to,
      subject: "About the Backend Engineer role",
      body: "Hi Dana, I'm applying for the Backend Engineer role at Initech.",
      cites: ["atom-1"],
    },
  });
  if (!result.ok) throw new Error(result.error.kind);
  return result.value.requestId;
}

async function approve(requestId: string): Promise<string> {
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requestId],
    decision: "approve",
  });
  if (!decided.ok) throw new Error(decided.error.kind);
  const result = decided.value[0]?.result;
  if (!result?.ok) throw new Error("not decided");
  return result.value.decisionId;
}

const later = () => setGateClock(db, new Date(T0.getTime() + AFTER_UNDO));

describe("readApprovedOutreach (NS-538)", () => {
  it("lists a note Paul approved once its undo window has passed", async () => {
    const requestId = await filed(await target());
    const decisionId = await approve(requestId);
    await later();
    expect(await readApprovedOutreach(db, candidateId)).toEqual([{ requestId, decisionId }]);
  });

  it("leaves out a waiting note and an approval still in its undo window", async () => {
    await filed(await target());
    await approve(
      await filed(await target("ana.lime@initech.example"), "ana.lime@initech.example"),
    );
    expect(await readApprovedOutreach(db, candidateId)).toEqual([]);
  });

  it("leaves out an approval Paul undid", async () => {
    const decisionId = await approve(await filed(await target()));
    await undoDecision(db, { candidateId, decisionId });
    await later();
    expect(await readApprovedOutreach(db, candidateId)).toEqual([]);
  });

  it("leaves out an approved note once the person opts out", async () => {
    const id = await target();
    await approve(await filed(id));
    await later();
    await optOutTarget(db, candidateId, id);
    expect(await readApprovedOutreach(db, candidateId)).toEqual([]);
  });

  it("leaves out an approved note to a person Paul forgot", async () => {
    const id = await target();
    await approve(await filed(id));
    await later();
    await forgetOutreachTarget(db, candidateId, id);
    expect(await readApprovedOutreach(db, candidateId)).toEqual([]);
  });

  it("leaves out a note whose draft is recorded, and the record's feed line says note", async () => {
    const decisionId = await approve(await filed(await target()));
    await later();
    await claimDraft(db, candidateId, decisionId);
    await recordDraft(db, candidateId, decisionId, "18c3f0a2b4d6aa01", "outreach");
    const types = await db
      .select({ type: domainEvent.type, reason: domainEvent.reason })
      .from(domainEvent)
      .where(eq(domainEvent.type, "outreach.draft_created"));
    expect([await readApprovedOutreach(db, candidateId), types]).toEqual([
      [],
      [
        {
          type: "outreach.draft_created",
          reason: "Wrote your approved note as a Gmail draft for you to send",
        },
      ],
    ]);
  });

  it("never lists another candidate's note", async () => {
    await approve(await filed(await target()));
    await later();
    const other = CandidateId.parse((await seedApplication(db, "submitted")).candidateId);
    expect(await readApprovedOutreach(db, other)).toEqual([]);
  });
});

describe("outreachRequestIds (NS-538)", () => {
  it("names only the candidate's own outreach requests among the ids given", async () => {
    const requestId = await filed(await target());
    const other = CandidateId.parse((await seedApplication(db, "submitted")).candidateId);
    const stranger = "55555555-5555-4555-8555-555555555555";
    expect([
      await outreachRequestIds(db, candidateId, [requestId, stranger]),
      await outreachRequestIds(db, other, [requestId]),
      await outreachRequestIds(db, candidateId, []),
    ]).toEqual([[requestId], [], []]);
  });
});
