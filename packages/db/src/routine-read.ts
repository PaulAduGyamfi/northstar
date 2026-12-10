import { type CandidateId, isNudgeBody } from "@northstar/domain";
import { and, eq, inArray, ne } from "drizzle-orm";
import { answerDraft } from "./answer-draft-schema.js";
import type { Db } from "./db.js";
import { prepPlanRequest } from "./prep-plan-schema.js";
import { replyDraft } from "./reply-schema.js";

// Which waiting requests are routine (NS-353): the ones To approve gathers into one digest card,
// approved or turned down together. Read-only, from stored rows only, never from a producer's word.
// A request is routine when it is:
// - an answer with its stored draft (approving one only banks it, for Paul to reuse), never one for
//   a single application's own question (NS-374 item 10: approving it fills that form, and the
//   employer wrote the question, so it gets its own card);
// - a prep plan with its stored plan (approving one only adds time to Northstar's own calendar);
// - an email reply whose stored draft is exactly a follow-up nudge: the fixed nudge body, citing
//   and asking nothing, with no Reply-To on another domain (approving one only lets it be put in
//   Gmail drafts).
// Everything else, applications and other replies above all, stays one by one.
export async function routineRequests(
  db: Db,
  candidateId: CandidateId,
  requestIds: readonly string[],
): Promise<string[]> {
  if (requestIds.length === 0) return [];
  const ids = [...requestIds];
  const answers = await db
    .select({ id: answerDraft.requestId })
    .from(answerDraft)
    .where(
      and(
        eq(answerDraft.candidateId, candidateId),
        inArray(answerDraft.requestId, ids),
        ne(answerDraft.kind, "this_application"),
      ),
    );
  const plans = await db
    .select({ id: prepPlanRequest.requestId })
    .from(prepPlanRequest)
    .where(
      and(eq(prepPlanRequest.candidateId, candidateId), inArray(prepPlanRequest.requestId, ids)),
    );
  const replies = await db
    .select({
      id: replyDraft.requestId,
      body: replyDraft.body,
      cites: replyDraft.cites,
      followUps: replyDraft.followUps,
      otherDomain: replyDraft.replyToOtherDomain,
    })
    .from(replyDraft)
    .where(and(eq(replyDraft.candidateId, candidateId), inArray(replyDraft.requestId, ids)));
  // The nudge test is plain code over the stored body. It is deliberately looser than the Gate's
  // policy rule (`isEligibleNudge`: the company's own domain, a nudge stage): this only groups what
  // Paul still decides himself, so it never lets a rule approve anything.
  const nudges = replies.filter(
    (r) =>
      isNudgeBody(r.body) && r.cites.length === 0 && r.followUps.length === 0 && !r.otherDomain,
  );
  const routine = new Set([...answers, ...plans, ...nudges].map((r) => r.id));
  // In the caller's order, so the digest lists them as the queue does.
  return ids.filter((id) => routine.has(id));
}
