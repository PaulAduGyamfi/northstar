import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { approvalRequest } from "./approval-schema.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { readApprovalsToNotify } from "./push-approval-write.js";
import { candidate } from "./schema.js";
import { createTestDb, setGateClock } from "./test/pglite.js";

// The `career_dna_publish` kind's exclusions (NS-525, ADR-0081 item 2): only Paul's own click
// files it, it is decided only alone, and no notification ever names it.

const T0 = new Date("2026-12-18T12:00:00Z");
const HASH = "a".repeat(64);

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  await setGateClock(db, T0);
});
afterEach(() => close());

// A waiting request of this kind, as a stored row (the write path files it in part 2b).
async function cardRequest(actor = "user"): Promise<string> {
  const [row] = await db
    .insert(approvalRequest)
    .values({
      candidateId,
      kind: "career_dna_publish",
      subject: `career_dna:${randomUUID()}`,
      contentSha256: HASH,
      facts: null,
      actor,
      idempotencyKey: `career_dna:${randomUUID()}`,
      requestedAt: T0,
    })
    .returning();
  if (!row) throw new Error("no request");
  return row.id;
}

async function replyRequest(): Promise<string> {
  const filed = await requestApproval(db, {
    candidateId,
    kind: "email_reply",
    subject: `email_reply:${randomUUID()}`,
    contentSha256: HASH,
    facts: null,
    actor: "agent:reply-draft",
    idempotencyKey: `reply:${randomUUID()}`,
  });
  if (!filed.ok) throw new Error(filed.error.kind);
  return filed.value.requestId;
}

describe("the career_dna_publish kind (NS-525)", () => {
  it("is never filed through the general request path", async () => {
    const filed = await requestApproval(db, {
      candidateId,
      kind: "career_dna_publish",
      subject: `career_dna:${randomUUID()}`,
      contentSha256: HASH,
      facts: null,
      actor: "system",
      idempotencyKey: `career_dna:${randomUUID()}`,
    });
    expect(filed).toEqual({ ok: false, error: { kind: "InvalidRequest", fields: ["kind"] } });
  });

  it("is refused inside a batch of more than one, and the rest of the batch is decided", async () => {
    const card = await cardRequest();
    const reply = await replyRequest();
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [card, reply],
      decision: "approve",
    });
    const outcomes = decided.ok ? decided.value : [];
    expect([outcomes[0]?.result, outcomes[1]?.result.ok]).toEqual([
      { ok: false, error: { kind: "NotAlone" } },
      true,
    ]);
  });

  it("is approved alone", async () => {
    const card = await cardRequest();
    const decided = await decideApprovals(db, {
      candidateId,
      requestIds: [card],
      decision: "approve",
    });
    expect(decided.ok && decided.value[0]?.result.ok).toBe(true);
  });

  it("is never named by a notification, even when an agent filed it", async () => {
    await cardRequest("system");
    expect(await readApprovalsToNotify(db, candidateId)).toEqual([]);
  });
});
