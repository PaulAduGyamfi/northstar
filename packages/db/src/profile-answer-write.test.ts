import { CandidateId } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { bankAnswer } from "./answer-schema.js";
import { readBankAnswer, saveProfileAnswer } from "./answer-write.js";
import { readNewestBankAnswers } from "./by-hand-fill-write.js";
import type { Db } from "./db.js";
import { candidate, domainEvent } from "./schema.js";
import { createTestDb } from "./test/pglite.js";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(() => close());

describe("saveProfileAnswer", () => {
  it("banks only the user's own reusable answer, versions edits, and keeps text out of events", async () => {
    const [person] = await db.insert(candidate).values({ displayName: "Example" }).returning();
    const candidateId = CandidateId.parse(person?.id);
    const input = {
      candidateId,
      canonicalId: "about-yourself",
      text: "I build reliable web applications.",
    };
    const first = await saveProfileAnswer(db, input);
    const again = await saveProfileAnswer(db, input);
    const edited = await saveProfileAnswer(db, {
      ...input,
      text: "I build accessible web applications.",
    });
    const current = await readBankAnswer(db, candidateId, input.canonicalId);
    const rows = await db.select().from(bankAnswer).where(eq(bankAnswer.candidateId, candidateId));
    const events = await db
      .select({ payload: domainEvent.payload })
      .from(domainEvent)
      .where(eq(domainEvent.candidateId, candidateId));
    expect([
      first.ok && first.value.version,
      again.ok && again.value.saved,
      edited.ok && edited.value.version,
      current?.shortText,
    ]).toEqual([1, false, 2, "I build accessible web applications."]);
    expect(rows.map((row) => [row.approvalDecisionId, row.authoredByUser])).toEqual([
      [null, true],
      [null, true],
    ]);
    expect(
      (await readNewestBankAnswers(db, candidateId, { approvedByPaulOnly: true })).map(
        (a) => a.shortText,
      ),
    ).toEqual(["I build accessible web applications."]);
    expect(JSON.stringify(events)).not.toContain("accessible web applications");
  });

  it("refuses invented question ids, company-specific templates, and empty text", async () => {
    const [person] = await db.insert(candidate).values({ displayName: "Example" }).returning();
    const candidateId = CandidateId.parse(person?.id);
    expect(
      await Promise.all([
        saveProfileAnswer(db, { candidateId, canonicalId: "unknown", text: "X" }),
        saveProfileAnswer(db, { candidateId, canonicalId: "why-this-company", text: "X" }),
        saveProfileAnswer(db, { candidateId, canonicalId: "about-yourself", text: " " }),
      ]),
    ).toEqual(Array(3).fill({ ok: false, error: { kind: "InvalidAnswer" } }));
  });
});
