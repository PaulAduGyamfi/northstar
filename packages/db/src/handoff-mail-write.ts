import { randomUUID } from "node:crypto";
import {
  ApplicationId,
  type CandidateId,
  err,
  ok,
  parseDomainEvent,
  type Result,
} from "@northstar/domain";
import { isSpanContextValid, trace } from "@opentelemetry/api";
import { sql } from "drizzle-orm";
import { gateNow, inSpan } from "./apply-write.js";
import type { Db } from "./db.js";
import { applyHandoffDone } from "./handoff-schema.js";
import { MAY_HAVE_GONE_REASONS } from "./handoff-write.js";
import { mailStatusKeys } from "./mail-status-write.js";
import { domainEvent } from "./schema.js";
import { transitionApplication } from "./transition-application.js";

// A confirmation email clears a handoff (NS-427, Paul's audit of 2026-12-10). The run pressed
// submit and then stopped where the form may have gone out (MAY_HAVE_GONE_REASONS:
// `no_confirmation`, `driver_error`, `outcome_unknown`), handing the application to Paul. When the
// company's own confirmation email arrives later, it shows the form went out:
//   1. the handoff is closed once as `mail_confirmed` (by `system`);
//   2. the application moves needs_human → submitted by `system` (reason code
//      `mail_confirmed_handoff`, `submittedVia` from the stopped run's own decision), keyed by the
//      email (`mail:<id>:status_submitted`);
//   3. it moves submitted → confirmed by `system` (`mail_verified`), under the email's own move key,
//      so the inbox step never reads that email again.
// Every condition is checked again here, in the close's own transaction, from storage: the
// caller's word is never enough to say a stopped application went out. A trigger holds the outcome
// to a pressed may-have-gone form stop, and the move to `submitted` checks the closed handoff its
// key names. Each step replays by its key, so a run that stopped between them is finished by the
// next. Events carry ids and codes only.

const GMAIL_ID = /^[0-9a-f]{1,32}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type ClearHandoffRefusal =
  // Not this case: no pressed may-have-gone form stop for this email to clear, the email isn't
  // a rules-sorted confirmation from the company's own domain linked to this application, or it
  // came before the stop.
  | { kind: "NotEligible" }
  // The application moved on meanwhile (Paul's "I submitted it", a withdrawal): nothing to clear.
  | { kind: "Changed" };

// The first move's key: one per email.
export const mailClearKey = (gmailMessageId: string): string =>
  `mail:${gmailMessageId}:status_submitted`;

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

type Facts = {
  handoffId: string;
  applicationStatus: string;
  outcome: string | null;
  submittedVia: "auto" | "approved";
};

// The application's newest submission, if it is a pressed may-have-gone form stop whose handoff
// the email may clear: a rules-sorted confirmation that matchMail linked to this application by its
// own tag or thread (never by sender alone, which can't tell two jobs at one company apart), from a
// sender the company's own domain vouched for, received after the handoff opened. The handoff's row
// is locked first, then the application's (the order resolving a handoff takes).
async function readFacts(
  tx: Tx,
  candidateId: CandidateId,
  applicationId: string,
  gmailMessageId: string,
): Promise<Facts | null> {
  const found = (await tx.execute(sql`
    select h.id from apply_handoff h
    join apply_submission s on s.id = h.submission_id
    where h.candidate_id = ${candidateId} and s.application_id = ${applicationId}
      and s.id = (
        select s2.id from apply_submission s2
        where s2.candidate_id = ${candidateId} and s2.application_id = ${applicationId}
        order by s2.started_at desc, s2.id desc
        limit 1
      )
    for update of h
  `)) as unknown as { rows: { id: string }[] };
  const handoffId = found.rows[0]?.id;
  if (!handoffId) return null;
  const result = (await tx.execute(sql`
    select a.status as application_status, d.outcome, dec.decided_by
    from apply_handoff h
    join apply_submission s on s.id = h.submission_id
    join application a on a.id = s.application_id and a.candidate_id = h.candidate_id
    join approval_decision dec on dec.id = s.decision_id
    left join apply_handoff_done d on d.handoff_id = h.id
    where h.id = ${handoffId} and h.candidate_id = ${candidateId}
      and h.stage = 'form'
      and s.status = 'needs_human'
      and s.reason in (${sql.join(
        MAY_HAVE_GONE_REASONS.map((r) => sql`${r}`),
        sql`, `,
      )})
      and exists (select 1 from apply_submission_press p where p.submission_id = s.id)
      and exists (
        select 1 from mail_link l
        join mail_classification c
          on c.candidate_id = l.candidate_id and c.gmail_message_id = l.gmail_message_id
        where l.candidate_id = h.candidate_id and l.gmail_message_id = ${gmailMessageId}
          -- Only the application's own tag or thread proves this form's confirmation: a sender-only
          -- link would take a confirmation of another job at the same company (security review).
          and l.application_id = s.application_id and l.step in ('tag', 'thread')
          and l.sender_verified and l.verified_by = 'company'
          -- After this submission's press, not after the handoff opened: the confirmation often
          -- lands while the run still waits for the page, and an earlier round's mail to the same
          -- tag stays out (review).
          and l.received_at > (select max(p.pressed_at) from apply_submission_press p where p.submission_id = s.id)
          and c.outcome = 'classified' and c.kind = 'confirmation' and c.decided_by = 'rules'
      )
    for update of a
  `)) as unknown as {
    rows: { application_status: string; outcome: string | null; decided_by: string }[];
  };
  const row = result.rows[0];
  if (!row) return null;
  return {
    handoffId,
    applicationStatus: row.application_status,
    outcome: row.outcome,
    submittedVia: row.decided_by === "policy" ? "auto" : "approved",
  };
}

// Step 1: the handoff closed once as `mail_confirmed`, under its row lock. A repeat (closed so
// already) only hands back what the moves need.
async function closeByMail(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
  gmailMessageId: string,
): Promise<Result<{ submittedVia: "auto" | "approved" }, ClearHandoffRefusal>> {
  return db.transaction(async (tx) => {
    const facts = await readFacts(tx, candidateId, applicationId, gmailMessageId);
    if (!facts) return err({ kind: "NotEligible" as const });
    if (facts.outcome !== null) {
      return facts.outcome === "mail_confirmed"
        ? ok({ submittedVia: facts.submittedVia })
        : err({ kind: "Changed" as const });
    }
    if (facts.applicationStatus !== "needs_human") return err({ kind: "Changed" as const });
    const now = await gateNow(tx);
    await tx.insert(applyHandoffDone).values({
      candidateId,
      handoffId: facts.handoffId,
      outcome: "mail_confirmed",
      doneAt: now,
    });
    const context = trace.getActiveSpan()?.spanContext();
    const parsed = parseDomainEvent({
      id: randomUUID(),
      candidateId,
      aggregate: `apply_handoff:${facts.handoffId}`,
      type: "handoff.resolved",
      actor: "system",
      reason: "",
      inputsSummary: "",
      payload: { applicationId, outcome: "mail_confirmed" },
      links: [],
      traceId: context && isSpanContextValid(context) ? context.traceId : null,
      idempotencyKey: `apply_handoff:${facts.handoffId}:resolved`,
      occurredAt: now,
    });
    // Every field is built here, so a bad event is a bug, not an input error.
    if (!parsed.ok) throw new Error(`invalid handoff event: ${parsed.error.fields.join(", ")}`);
    await tx.insert(domainEvent).values(parsed.value);
    return ok({ submittedVia: facts.submittedVia });
  });
}

export function clearHandoffByMail(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string; gmailMessageId: string },
): Promise<Result<{ replayed: boolean }, ClearHandoffRefusal>> {
  // One span per email, with the outcome code only (OBS-001).
  return inSpan("db.apply.handoff_mail_clear", {}, async (span) => {
    const result = await clearInner(db, input);
    span.setAttribute(
      "northstar.handoff.mail_clear",
      result.ok ? (result.value.replayed ? "replayed" : "cleared") : result.error.kind,
    );
    return result;
  });
}

async function clearInner(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string; gmailMessageId: string },
): Promise<Result<{ replayed: boolean }, ClearHandoffRefusal>> {
  const { candidateId, applicationId, gmailMessageId } = input;
  if (!UUID.test(applicationId) || !GMAIL_ID.test(gmailMessageId)) {
    return err({ kind: "NotEligible" });
  }
  const closed = await closeByMail(db, candidateId, applicationId, gmailMessageId);
  if (!closed.ok) return closed;
  const id = ApplicationId.parse(applicationId);
  // Step 2: the form went out. Replays by its key when an earlier run made it.
  const sent = await transitionApplication(db, {
    candidateId,
    applicationId: id,
    from: "needs_human",
    to: "submitted",
    actor: "system",
    reason: "The company's email confirmed the application went through",
    inputsSummary: "mail kind confirmation",
    links: [],
    idempotencyKey: mailClearKey(gmailMessageId),
    reasonCode: "mail_confirmed_handoff",
    submittedVia: closed.value.submittedVia,
  });
  if (!sent.ok) {
    if (sent.error.kind === "StaleStatus") return err({ kind: "Changed" });
    throw new Error(`moving a confirmed handoff to submitted was refused: ${sent.error.kind}`);
  }
  // Step 3: the company confirmed it, under the email's own move key.
  const confirmed = await transitionApplication(db, {
    candidateId,
    applicationId: id,
    from: "submitted",
    to: "confirmed",
    actor: "system",
    reason: "A verified email from the company moved the application",
    inputsSummary: "mail kind confirmation",
    links: [],
    idempotencyKey: mailStatusKeys(gmailMessageId).move,
    reasonCode: "mail_verified",
    mailKind: "confirmation",
  });
  if (!confirmed.ok) {
    if (confirmed.error.kind === "StaleStatus") return err({ kind: "Changed" });
    throw new Error(`moving a confirmed handoff to confirmed was refused: ${confirmed.error.kind}`);
  }
  return ok({ replayed: sent.value.replayed && confirmed.value.replayed });
}
