import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decideApprovals } from "./approval-write.js";
import type { Db } from "./db.js";
import { readOutreachCompanies } from "./outreach-companies-read.js";
import { claimOutreachDraft } from "./outreach-ledger.js";
import { addOutreachTarget, fileOutreachDraft, forgetOutreachTarget } from "./outreach-write.js";
import { recordDraft } from "./reply-ledger-write.js";
import { domainEvent } from "./schema.js";
import { createTestDb, seedApplication, setGateClock } from "./test/pglite.js";

// The companies Paul reached out at (NS-538 slice 4c-2) on PGlite. Invented people and example
// addresses only.

const T0 = new Date("2026-12-19T06:00:00.000Z");
// The application's company, job title and start, as the reader gives them.
const reached = () => [
  { company: "Example Corp", role: "Backend Engineer", startedAt: expect.any(Date) },
];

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

async function target(): Promise<string> {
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
  return added.id;
}

// A note Paul approved; `write` also has the writer put it in his Gmail drafts.
async function written(targetId: string, write = true): Promise<void> {
  const filed = await fileOutreachDraft(db, {
    candidateId,
    note: {
      targetId,
      to: "dana.quill@initech.example",
      subject: "About the Backend Engineer role",
      body: "Hi Dana, I'm applying for the Backend Engineer role at Example Corp.",
      cites: ["atom-1"],
    },
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [filed.value.requestId],
    decision: "approve",
  });
  const result = decided.ok ? decided.value[0]?.result : null;
  if (!result?.ok) throw new Error("not decided");
  const decisionId = result.value.decisionId;
  await claimOutreachDraft(db, candidateId, decisionId);
  if (write) await recordDraft(db, candidateId, decisionId, "18c3f0a2b4d6bb01", "outreach");
}

describe("readOutreachCompanies (NS-538 slice 4c-2)", () => {
  it("names a company once a note to someone there went into Gmail drafts", async () => {
    const id = await target();
    const before = await readOutreachCompanies(db, candidateId);
    await written(id);
    expect([before, await readOutreachCompanies(db, candidateId)]).toEqual([[], reached()]);
  });

  it("names a company where Paul recorded what came of writing to someone", async () => {
    const id = await target();
    await db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: `application:${applicationId}`,
      type: "outreach.outcome",
      actor: "user",
      reason: "Someone you wrote to replied",
      inputsSummary: "",
      payload: { applicationId, targetId: id, outcome: "replied", role: "hiring_manager" },
      links: [],
      traceId: null,
      idempotencyKey: `outreach.outcome:${id}:replied`,
      occurredAt: new Date(),
    });
    expect(await readOutreachCompanies(db, candidateId)).toEqual(reached());
  });

  it("leaves out a note Paul approved that isn't in his Gmail drafts yet", async () => {
    await written(await target(), false);
    expect(await readOutreachCompanies(db, candidateId)).toEqual([]);
  });

  it("leaves out a person only picked, and a forgotten one, and another candidate's", async () => {
    const picked = await target();
    const other = await seedApplication(db, "submitted");
    const onlyPicked = await readOutreachCompanies(db, candidateId);
    await written(picked);
    const elsewhere = await readOutreachCompanies(db, CandidateId.parse(other.candidateId));
    await forgetOutreachTarget(db, candidateId, picked);
    expect([onlyPicked, elsewhere, await readOutreachCompanies(db, candidateId)]).toEqual([
      [],
      [],
      [],
    ]);
  });
});
