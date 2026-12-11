import {
  type Db,
  dbCalendarLedger,
  dbMailLedger,
  isSubsystemOn,
  readApprovedPrepPlans,
  readApprovedReplies,
  readBreakers,
  readDeadLetterKeys,
  readPrepPlan,
  readReplyDraft,
  recordDeadLetter,
  verifyApproval,
  withdrawApproval,
} from "@northstar/db";
import { type CandidateId, refusedUntil } from "@northstar/domain";
import type { CalendarPorts, MailPorts } from "@northstar/gateways";
import type { CallGuard } from "@northstar/llm";
import type { DraftsRunDeps } from "./drafts.js";
import type { PrepWriteDeps } from "./prep.js";

// The stored records the two writers use (NS-415 slice 3): the same for `funnel drafts`,
// `funnel prep` and the worker's loops, so a reply or plan is found, claimed, lettered and passed
// over the same way whichever of them writes it. Only consent differs: a run's own Google consent,
// or the stored write grant (ADR-0052). Type-only imports from the gateways, so loading this
// never loads a writer.

// Everything `runDrafts` needs but the writer itself.
export function storedDraftsDeps(db: Db, candidateId: CandidateId): Omit<DraftsRunDeps, "consent"> {
  return {
    approved: () => readApprovedReplies(db, candidateId),
    letters: () => readDeadLetterKeys(db, candidateId, "mail.draft_write"),
    recordLetter: async (reply, reason, key) => {
      const saved = await recordDeadLetter(db, {
        candidateId,
        kind: "mail.draft_write",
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
