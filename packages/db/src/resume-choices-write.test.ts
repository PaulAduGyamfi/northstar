import { CandidateId } from "@northstar/domain";
import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { EMPTY_CHOICES, readResumeChoices, setResumeChoices } from "./resume-choices-write.js";
import { candidate, domainEvent } from "./schema.js";
import { type PackageFixture, packageFixture } from "./test/package-fixture.js";
import { createTestDb } from "./test/pglite.js";

// Paul's choices for one job's resume (NS-413 slice 2), on PGlite. Synthetic ids only.

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const H = "a".repeat(64);

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let fixture: PackageFixture;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  fixture = await packageFixture(db, candidateId);
});
afterEach(() => close());

const set = (choices: Partial<typeof EMPTY_CHOICES>, jobId = fixture.jobId) =>
  setResumeChoices(db, { candidateId, jobId, ...EMPTY_CHOICES, ...choices });

describe("setResumeChoices", () => {
  it("stores the newest choices, sorted and without repeats, and reads them back", async () => {
    await set({ keep: [A] });
    const r = await set({ keep: [B, A, B], leaveOut: [], dropSkillSha256: [H] });
    expect([r, await readResumeChoices(db, candidateId, fixture.jobId)]).toEqual([
      { ok: true, value: { changed: true } },
      { keep: [A, B], leaveOut: [], dropSkillSha256: [H] },
    ]);
  });

  it("stores nothing when the choices are the ones already in force", async () => {
    await set({ leaveOut: [A] });
    const again = await set({ leaveOut: [A, A] });
    const events = await db
      .select({ id: domainEvent.id })
      .from(domainEvent)
      .where(
        and(eq(domainEvent.candidateId, candidateId), eq(domainEvent.type, "resume.choices_set")),
      );
    expect([again, events.length]).toEqual([{ ok: true, value: { changed: false } }, 1]);
  });

  it("writes ids, hashes and counts only, by Paul", async () => {
    await set({ keep: [A], dropSkillSha256: [H] });
    const [e] = await db
      .select({ actor: domainEvent.actor, payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.type, "resume.choices_set"));
    expect(e).toEqual({
      actor: "user",
      payload: {
        jobId: fixture.jobId,
        keep: [A],
        leaveOut: [],
        dropSkillSha256: [H],
        keepCount: 1,
        leaveOutCount: 0,
        dropCount: 1,
      },
    });
  });

  it("refuses a line both kept and left out, an id that isn't one and a bad hash", async () => {
    expect([
      await set({ keep: [A], leaveOut: [A] }),
      await set({ leaveOut: ["not an id"] }),
      await set({ dropSkillSha256: ["Terraform"] }),
    ]).toEqual([
      { ok: false, error: { kind: "Invalid", field: "keep" } },
      { ok: false, error: { kind: "Invalid", field: "leaveOut" } },
      { ok: false, error: { kind: "Invalid", field: "dropSkillSha256" } },
    ]);
  });

  it("refuses another candidate's job and a job that doesn't exist", async () => {
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!other) throw new Error("no candidate");
    const theirs = await setResumeChoices(db, {
      candidateId: CandidateId.parse(other.id),
      jobId: fixture.jobId,
      ...EMPTY_CHOICES,
    });
    expect([theirs, await set({}, B)]).toEqual([
      { ok: false, error: { kind: "NotFound" } },
      { ok: false, error: { kind: "NotFound" } },
    ]);
  });
});

describe("readResumeChoices", () => {
  it("reads no choices for a job with none, and none for a malformed id", async () => {
    expect([
      await readResumeChoices(db, candidateId, fixture.jobId),
      await readResumeChoices(db, candidateId, "x"),
    ]).toEqual([EMPTY_CHOICES, EMPTY_CHOICES]);
  });
});
