import {
  type Db,
  dbCalendarLedger,
  dbMailLedger,
  dbOutreachLedger,
  isSubsystemOn,
  readApprovedOutreach,
  readApprovedPrepPlans,
  readApprovedReplies,
  readBreakers,
  readDeadLetterKeys,
  readOutreachDraft,
  readPrepPlan,
  readReplyDraft,
  recordDeadLetter,
  verifyApproval,
  withdrawApproval,
} from "@northstar/db";
import { type CandidateId, refusedUntil } from "@northstar/domain";
import type {
  CalendarPorts,
  GmailComposeAccess,
  MailPorts,
  OutreachMailPorts,
  writeOutreachDraft,
  writeReplyDraft,
} from "@northstar/gateways";
import type { CallGuard } from "@northstar/llm";
import { type DraftsRunDeps, type DraftWriter, LETTER_KINDS } from "./drafts.js";
import type { PrepWriteDeps } from "./prep.js";

// The stored records the two writers use (NS-415 slice 3): the same for `funnel drafts`,
// `funnel prep` and the worker's loops, so a reply or plan is found, claimed, lettered and passed
// over the same way whichever of them writes it. Only consent differs: a run's own Google consent,
// or the stored write grant (ADR-0052). Type-only imports from the gateways, so loading this
// never loads a writer.

// Everything `runDrafts` needs but the writer itself.
export function storedDraftsDeps(db: Db, candidateId: CandidateId): Omit<DraftsRunDeps, "consent"> {
  return {
    // Replies first, then outreach notes (NS-538): each list is newest first and capped.
    approved: async () => [
      ...(await readApprovedReplies(db, candidateId)).map((r) => ({
        kind: "reply" as const,
        ...r,
      })),
      ...(await readApprovedOutreach(db, candidateId)).map((o) => ({
        kind: "outreach" as const,
        ...o,
      })),
    ],
    letters: async () => [
      ...(await readDeadLetterKeys(db, candidateId, "mail.draft_write")),
      ...(await readDeadLetterKeys(db, candidateId, "mail.outreach_draft")),
    ],
    recordLetter: async (reply, reason, key) => {
      const saved = await recordDeadLetter(db, {
        candidateId,
        kind: LETTER_KINDS[reply.kind],
        subject: `approval_decision:${reply.decisionId}`,
        reasonCode: reason,
        attempts: 1,
        idempotencyKey: key,
      });
      // A letter that can't be stored stops the run: a silent drop would hide the reply.
      if (!saved.ok) throw new Error(`dead letter refused: ${saved.error.field}`);
    },
    switchOn: () => isSubsystemOn(db, candidateId, "gmail_drafts"),
  };
}

// `writeReplyDraft`'s ports: the stored draft, the Gate, the ledger and the `gmail_drafts` switch
// and `gmail` breaker through the guard, asked per request.
export function draftWriterPorts(db: Db, guard: CallGuard): MailPorts {
  return {
    readReplyDraft: (owner, requestId) => readReplyDraft(db, owner, requestId),
    verifyApproval: (input) => verifyApproval(db, input),
    ...dbMailLedger(db),
    guard: () => guard,
    refusedUntil: (owner, dependency) => storedRefusedUntil(db, owner, dependency),
  };
}

// `writeOutreachDraft`'s ports (NS-538): the stored note, the Gate, the shared ledger (with the
// note's own event) and the same guard, which also answers for `outreach_send`.
export function outreachWriterPorts(db: Db, guard: CallGuard): OutreachMailPorts {
  return {
    readOutreachDraft: (owner, requestId) => readOutreachDraft(db, owner, requestId),
    verifyApproval: (input) => verifyApproval(db, input),
    ...dbOutreachLedger(db),
    guard: () => guard,
    refusedUntil: (owner, dependency) => storedRefusedUntil(db, owner, dependency),
  };
}

// The drafts pass's writer for one compose token (NS-538): a reply goes to writeReplyDraft, a note
// to writeOutreachDraft, each with its own ports. The writers come from the caller's own import of
// the gateways, so loading this file never loads them.
export function storedDraftWriter(
  db: Db,
  guard: CallGuard,
  candidateId: CandidateId,
  access: GmailComposeAccess,
  writers: {
    writeReplyDraft: typeof writeReplyDraft;
    writeOutreachDraft: typeof writeOutreachDraft;
  },
): DraftWriter {
  const replyPorts = draftWriterPorts(db, guard);
  const notePorts = outreachWriterPorts(db, guard);
  return (item, round) => {
    const input = { candidateId, decisionId: item.decisionId, requestId: item.requestId, round };
    return item.kind === "outreach"
      ? writers.writeOutreachDraft(notePorts, access, input)
      : writers.writeReplyDraft(replyPorts, access, input);
  };
}

// Everything `writePrep` needs but the writer itself.
export function storedPrepWriteDeps(
  db: Db,
  candidateId: CandidateId,
): Omit<PrepWriteDeps, "consent"> {
  return {
    approved: () => readApprovedPrepPlans(db, candidateId),
    letters: () => readDeadLetterKeys(db, candidateId, "calendar.prep_write"),
    recordLetter: async (plan, reason, key) => {
      const saved = await recordDeadLetter(db, {
        candidateId,
        kind: "calendar.prep_write",
        subject: `approval_decision:${plan.decisionId}`,
        reasonCode: reason,
        attempts: 1,
        idempotencyKey: key,
      });
      // A letter that can't be stored stops the run: a silent drop would hide the plan.
      if (!saved.ok) throw new Error(`dead letter refused: ${saved.error.field}`);
    },
    switchOn: () => isSubsystemOn(db, candidateId, "calendar_writes"),
  };
}

// `writePrepPlan`'s ports: the stored plan, the Gate, the ledger and the `calendar_writes` switch
// and `calendar` breaker through the guard, asked per request.
export function prepWriterPorts(db: Db, guard: CallGuard): CalendarPorts {
  return {
    readPrepPlan: (owner, requestId) => readPrepPlan(db, owner, requestId),
    verifyApproval: (input) => verifyApproval(db, input),
    withdrawApproval: (input) => withdrawApproval(db, input),
    ...dbCalendarLedger(db),
    guard: () => guard,
    refusedUntil: (owner, dependency) => storedRefusedUntil(db, owner, dependency),
  };
}

// Until when the stored breaker would refuse a call to this dependency, read without asking: no
// probe is taken and nothing is written (NS-428). A breaker never stored is closed.
async function storedRefusedUntil(
  db: Db,
  candidateId: CandidateId,
  dependency: string,
): Promise<Date | null> {
  const breaker = (await readBreakers(db, candidateId)).find((b) => b.dependency === dependency);
  return breaker ? refusedUntil(breaker, new Date()) : null;
}
