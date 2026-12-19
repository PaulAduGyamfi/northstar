import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { readOutreachDraftInput } from "./outreach-draft-read.js";
import {
  addOutreachTarget,
  fileOutreachDraft,
  MAX_OUTREACH_PER_DAY,
  optOutTarget,
} from "./outreach-write.js";
import { application, company, job } from "./schema.js";
import { createTestDb, seedApplication } from "./test/pglite.js";

// What a note is drafted from (NS-538 slice 4b-3) on PGlite. Invented people and example
// addresses only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let jobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitted");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  jobId = seeded.jobId;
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

describe("readOutreachDraftInput (NS-538 slice 4b-3)", () => {
  it("gives the target and its application's job", async () => {
    await db.update(job).set({ description: "Build the payments API." }).where(eq(job.id, jobId));
    const id = await target();
    expect(await readOutreachDraftInput(db, candidateId, id)).toEqual({
      targetId: id,
      firstName: "Dana",
      role: "hiring_manager",
      knownFrom: "none",
      email: "dana.quill@initech.example",
      optedOut: false,
      ended: false,
      dayFull: false,
      title: "Backend Engineer",
      company: "Example Corp",
      posting: "Build the payments API.",
    });
  });

  it("says when the person opted out", async () => {
    const id = await target();
    await optOutTarget(db, candidateId, id);
    expect((await readOutreachDraftInput(db, candidateId, id))?.optedOut).toBe(true);
  });

  it("says when the application ended", async () => {
    const id = await target();
    await db
      .update(application)
      .set({ status: "withdrawn" })
      .where(eq(application.id, applicationId));
    expect((await readOutreachDraftInput(db, candidateId, id))?.ended).toBe(true);
  });

  it("says when the day's notes are used up", async () => {
    const id = await target();
    // One person at each of ten other companies: the Gate takes one open note per person.
    for (let i = 0; i < MAX_OUTREACH_PER_DAY; i += 1) {
      const [co] = await db
        .insert(company)
        .values({ candidateId, name: `Co ${i}` })
        .returning();
      const [j] = await db
        .insert(job)
        .values({
          candidateId,
          companyId: co?.id ?? "",
          title: "Engineer",
          url: `https://jobs.example.com/${i}`,
        })
        .returning();
      const [a] = await db
        .insert(application)
        .values({ candidateId, jobId: j?.id ?? "", status: "queued" })
        .returning();
      const to = `p${i}@co${i}.example`;
      const other = await addOutreachTarget(db, {
        candidateId,
        applicationId: a?.id ?? "",
        contactId: null,
        firstName: "Sam",
        lastName: "Reyes",
        role: "recruiter",
        knownFrom: "none",
        email: to,
        emailSource: "paul",
      });
      if (!other.ok) throw new Error(other.error.kind);
      const filed = await fileOutreachDraft(db, {
        candidateId,
        note: {
          targetId: other.id,
          to,
          subject: "About the Engineer role",
          body: "Hi Sam, a note.",
          cites: ["atom-1"],
        },
      });
      if (!filed.ok) throw new Error(filed.error.kind);
    }
    expect((await readOutreachDraftInput(db, candidateId, id))?.dayFull).toBe(true);
  });

  it("gives nothing for another candidate's target", async () => {
    const id = await target();
    const other = await seedApplication(db, "submitted");
    expect(await readOutreachDraftInput(db, CandidateId.parse(other.candidateId), id)).toBeNull();
  });
});
