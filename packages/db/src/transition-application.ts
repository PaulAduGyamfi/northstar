import { randomUUID } from "node:crypto";
import {
  type ApplicationId,
  type ApplicationStatus,
  applicationEventType,
  type CandidateId,
  type DomainEvent,
  err,
  type IllegalTransition,
  type InvalidEvent,
  isApplicationStatus,
  type MailKind,
  mayApplyByHand,
  nextStatus,
  ok,
  parseDomainEvent,
  type Result,
  type SubmittedVia,
} from "@northstar/domain";
import { isSpanContextValid, type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { hasLinkedApplication } from "./duplicate-hold-read.js";
import { rowToStoredEvent, type StoredEvent } from "./events.js";
import { handoffMailProof } from "./mail-receipt-write.js";
import { application, domainEvent } from "./schema.js";

export type TransitionInput = {
  candidateId: CandidateId;
  applicationId: ApplicationId;
  // The status the caller believes the application is in. The write only happens if it still is.
  from: ApplicationStatus;
  to: ApplicationStatus;
  actor: string;
  reason: string;
  inputsSummary: string;
  links: { rel: string; href: string }[];
  // Same key, same move: the second call returns the first event and changes nothing (RES-006).
  // The key names one attempt, not one kind of move: a legal loop (queued → … → awaiting_approval
  // → queued) needs a fresh key each time round, or the second lap silently replays the first.
  idempotencyKey: string;
  // How it went out (INB-007): required for a move to `submitted`, and stored in that move's
  // event, so the origin is written in the same transaction as the move. Ignored otherwise.
  submittedVia?: SubmittedVia;
  // A fixed code for why the move happened, stored in the event's payload so the feed can say
  // so. A closed list, never free text: no title, company or URL.
  reasonCode?: TransitionReasonCode;
  // The kind of email that moved it (NS-321), stored with a mail reason code only. A closed list.
  mailKind?: MailKind;
  // Injected clock for tests; defaults to the current time.
  now?: Date;
};

// Why a move happened, when it isn't the usual reason for that move. NS-218: the job's posting
// closed before the application went out. NS-293: Paul sent a turned-down application back to
// be prepared again. NS-321: a sorted email moved it, by itself from a verified sender
// (`mail_verified`) or after Paul confirmed the proposal (`mail_confirmed`).
export type TransitionReasonCode =
  | "posting_closed"
  | "prepare_again"
  | "mail_verified"
  | "mail_confirmed"
  // NS-322 slice 3d-2c: Paul finished an account step's handoff.
  | "account_ready"
  // NS-420: Paul sent a form's stop back to be prepared again (retryHandoff).
  | "handoff_retry"
  // NS-393 slice 2: Paul applied himself on a site Northstar never opens (the only queued →
  // submitted).
  | "applied_by_hand"
  // NS-374 finding 4: a crashed round resumed with changed inputs and was never filed (the only
  // package_ready → queued).
  | "inputs_changed"
  // NS-405: Paul took a job out of his queue before it went out (to withdrawn, by `user`).
  | "removed_by_you"
  // NS-417: Paul put back a job he removed (the only withdrawn → queued, by `user`).
  | "put_back"
  // NS-427: a verified receipt cleared a pressed may-have-gone form handoff (the
  // only needs_human → submitted by `system`).
  | "mail_confirmed_handoff"
  // The job site asked for a CAPTCHA, so Northstar skipped the application cleanly without
  // opening a Finish it yourself handoff.
  | "captcha_skipped";

export type StaleStatus = {
  kind: "StaleStatus";
  applicationId: string;
  expected: ApplicationStatus;
  actual: ApplicationStatus;
};
export type NotFound = { kind: "NotFound"; applicationId: string };
export type IdempotencyKeyReused = { kind: "IdempotencyKeyReused"; idempotencyKey: string };
// A move to `submitted` that doesn't say how it went out (INB-007).
export type MissingSubmittedVia = { kind: "MissingSubmittedVia" };
// needs_human → queued other than Paul's account_ready (ADR-0039 item 7): a run that stopped on
// the form may have sent it, so only an account step's handoff may send it back (RES-006).
export type NotAccountReady = { kind: "NotAccountReady" };
// queued → submitted other than Paul's "I applied" on a by-hand stop (NS-393): nothing else may
// skip the Gate and the Apply Gateway to reach submitted.
export type NotAppliedByHand = { kind: "NotAppliedByHand" };
// needs_human → submitted by anyone but Paul, other than a confirmation email that closed the
// pressed handoff its key names (NS-427): only he may say a stopped application went out.
export type NotMailConfirmed = { kind: "NotMailConfirmed" };
// package_ready → queued other than the package step's own requeue of a round it never filed
// (NS-374 finding 4): a filed round's request would be left waiting with no run behind it.
export type NotRequeueable = { kind: "NotRequeueable" };
// withdrawn → queued other than Paul's put-back of his own removal (NS-417): a job closed any other
// way (its posting closed, a company's answer) stays closed.
export type NotPutBack = { kind: "NotPutBack" };

export type TransitionError =
  | IllegalTransition
  | InvalidEvent
  | StaleStatus
  | NotFound
  | IdempotencyKeyReused
  | MissingSubmittedVia
  | NotAccountReady
  | NotAppliedByHand
  | NotMailConfirmed
  | NotRequeueable
  | NotPutBack
  | { kind: "LinkedApplication" };

export type TransitionResult = StoredEvent & { replayed: boolean };

// Raised inside the transaction to roll it back; turned back into a value below.
class Rollback extends Error {
  constructor(readonly reason: TransitionError) {
    super(reason.kind);
  }
}

const tracer = () => trace.getTracer("@northstar/db");

// Moves an application to a new status and appends its domain event in one transaction
// (the outbox pattern, ADR-0012). Expected refusals come back as values, never half-written.
export async function transitionApplication(
  db: Db,
  input: TransitionInput,
): Promise<Result<TransitionResult, TransitionError>> {
  return tracer().startActiveSpan("db.application.transition", async (span) => {
    span.setAttributes({
      "northstar.application.id": input.applicationId,
      "northstar.status.from": input.from,
      "northstar.status.to": input.to,
    });
    try {
      const result = await transition(db, input, span);
      span.setAttribute("northstar.idempotent_replay", result.ok && result.value.replayed);
      if (!result.ok) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: result.error.kind });
      }
      return result;
    } catch (error) {
      // A driver or database failure: record the kind only, never row data.
      span.setStatus({ code: SpanStatusCode.ERROR, message: "DatabaseError" });
      throw error;
    } finally {
      span.end();
    }
  });
}

async function transition(
  db: Db,
  input: TransitionInput,
  span: Span,
): Promise<Result<TransitionResult, TransitionError>> {
  // 1. Plain code decides whether the move is legal (ADR-0007). No database work if it isn't.
  const legal = nextStatus(input.from, input.to);
  if (!legal.ok) return legal;
  const submitted = input.to === "submitted";
  if (submitted && input.submittedVia === undefined) return err({ kind: "MissingSubmittedVia" });
  // The ways back from needs_human to queued are Paul's own: his finished account step
  // (finishAccountHandoff) or, since NS-420, his "Prepare it again" on a form's stop
  // (retryHandoff). Each handoff is checked below, in the move's own transaction.
  const requeued = input.from === "needs_human" && input.to === "queued";
  if (
    requeued &&
    !(
      input.actor === "user" &&
      (input.reasonCode === "account_ready" || input.reasonCode === "handoff_retry")
    )
  ) {
    return err({ kind: "NotAccountReady" });
  }
  // queued → submitted is Paul's "I applied" on a site he applies to himself, alone (NS-393): by
  // `user`, with its reason code, as a handoff (he sent it). The stop itself is checked below.
  const byHand = input.from === "queued" && input.to === "submitted";
  if (
    byHand &&
    !(
      input.actor === "user" &&
      input.reasonCode === "applied_by_hand" &&
      input.submittedVia === "handoff"
    )
  ) {
    return err({ kind: "NotAppliedByHand" });
  }

  // needs_human → submitted is Paul's "I submitted it", or (NS-427) by `system` only for a
  // confirmation email that cleared the handoff its key names, checked below.
  const mailCleared = input.from === "needs_human" && input.to === "submitted";
  if (
    mailCleared &&
    input.actor !== "user" &&
    !(input.actor === "system" && input.reasonCode === "mail_confirmed_handoff")
  ) {
    return err({ kind: "NotMailConfirmed" });
  }

  // package_ready → queued is the package step's own requeue of a round whose inputs changed
  // after a crash (NS-374 finding 4): by `system`, with its reason code. The round is checked below.
  const unfiled = input.from === "package_ready" && input.to === "queued";
  if (unfiled && !(input.actor === "system" && input.reasonCode === "inputs_changed")) {
    return err({ kind: "NotRequeueable" });
  }

  // withdrawn → queued is Paul's "Put it back" (NS-417): by `user`, with its reason code. That
  // the removal it undoes is his own and the newest move is checked below.
  const putBack = input.from === "withdrawn" && input.to === "queued";
  if (putBack && !(input.actor === "user" && input.reasonCode === "put_back")) {
    return err({ kind: "NotPutBack" });
  }

  // 2. Build and check the event before the transaction starts, so a bad one writes nothing.
  const spanContext = span.spanContext();
  const aggregate = `application:${input.applicationId}`;
  const parsed = parseDomainEvent({
    id: randomUUID(),
    candidateId: input.candidateId,
    aggregate,
    type: applicationEventType(input.to),
    actor: input.actor,
    reason: input.reason,
    inputsSummary: input.inputsSummary,
    payload: {
      from: input.from,
      to: input.to,
      ...(submitted ? { submittedVia: input.submittedVia } : {}),
      ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
      ...(input.mailKind !== undefined && input.reasonCode?.startsWith("mail_")
        ? { mailKind: input.mailKind }
        : {}),
    },
    links: input.links,
    // A no-op tracer (OpenTelemetry not set up) has an all-zero context: store null instead.
    traceId: isSpanContextValid(spanContext) ? spanContext.traceId : null,
    idempotencyKey: input.idempotencyKey,
    occurredAt: input.now ?? new Date(),
  });
  if (!parsed.ok) return parsed;
  const event = parsed.value;

  try {
    const stored = await db.transaction(async (tx) => {
      // 3. A repeat of a move that already happened: hand back the original event.
      const before = await findReplay(tx, event);
      if (before) return before;

      // 3b. needs_human → queued only for the account handoff its key names, closed by Paul's
      //     "I'm done" (ADR-0039 item 7): checked here, in the move's own transaction, so no
      //     caller can send back a run whose form may have gone out (RES-006).
      if (input.from === "needs_human" && input.to === "queued") {
        const handed =
          input.reasonCode === "handoff_retry"
            ? await retriedHandoff(tx, input)
            : await accountReadyHandoff(tx, input);
        if (!handed) throw new Rollback({ kind: "NotAccountReady" });
      }
      // 3c. queued → submitted only while the application's newest status move or package stop
      //     is the package step's `apply_by_hand` stop (NS-393) or a question stop (#794), checked in the move's own
      //     transaction: a queued application Northstar is still preparing never skips the Gate.
      if (byHand && !(await stoppedForHand(tx, input))) {
        throw new Rollback({ kind: "NotAppliedByHand" });
      }

      // 3c'. needs_human → submitted by `system` only for the handoff the confirmation email's key
      //      names, closed as `mail_confirmed` (NS-427), checked in the move's own transaction.
      if (mailCleared && input.actor === "system" && !(await mailClearedHandoff(tx, input))) {
        throw new Rollback({ kind: "NotMailConfirmed" });
      }

      // 3d. package_ready → queued only for the round its key names, the application's newest,
      //     with no Gate request filed for its package, checked here so a filed request is never
      //     left waiting with no run behind it.
      if (unfiled && !(await unfiledNewestRound(tx, input))) {
        throw new Rollback({ kind: "NotRequeueable" });
      }

      // 3e. withdrawn → queued only while the application's newest status move is Paul's own
      //     `removed_by_you` removal, and only under its key's round (NS-417): never a job
      //     closed another way.
      if (putBack) {
        if (!(await removedByPaulLast(tx, input))) throw new Rollback({ kind: "NotPutBack" });
        const [row] = await tx
          .select({ jobId: application.jobId })
          .from(application)
          .where(
            and(
              eq(application.id, input.applicationId),
              eq(application.candidateId, input.candidateId),
            ),
          );
        // Serialize restores with new queue entries for the same linked role.
        if (row && (await hasLinkedApplication(tx, input.candidateId, row.jobId))) {
          throw new Rollback({ kind: "LinkedApplication" });
        }
      }

      // 4. Conditional update: only succeeds if the status is still `from`, so of two racing
      //    workers exactly one wins.
      const moved = await tx
        .update(application)
        .set({ status: input.to, updatedAt: event.occurredAt })
        .where(
          and(
            eq(application.id, input.applicationId),
            eq(application.candidateId, input.candidateId),
            eq(application.status, input.from),
          ),
        )
        .returning({ id: application.id });

      if (moved.length === 0) {
        // A concurrent call with the same key may have committed in the meantime.
        const raced = await findReplay(tx, event);
        if (raced) return raced;
        throw new Rollback(await whyNotMoved(tx, input));
      }

      // 5. Append the event in the same transaction as the status change.
      const [row] = await tx.insert(domainEvent).values(event).returning();
      if (!row) throw new Error("domain_event insert returned no row");
      return { ...rowToStoredEvent(row), replayed: false };
    });
    return ok(stored);
  } catch (error) {
    if (error instanceof Rollback) return err(error.reason);
    throw error;
  }
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// The account handoff a requeue's key names (`application:<id>:handoff:<handoffId>:requeue`), of
// this candidate and application, at the `account` stage and closed as `account_ready`.
const REQUEUE_KEY = /^application:([0-9a-f-]{36}):handoff:([0-9a-f-]{36}):requeue$/;
async function accountReadyHandoff(tx: Tx, input: TransitionInput): Promise<boolean> {
  const key = REQUEUE_KEY.exec(input.idempotencyKey);
  if (!key || key[1] !== input.applicationId) return false;
  const result = (await tx.execute(sql`
    select 1 as yes from apply_handoff h
    join apply_submission s on s.id = h.submission_id
    join apply_handoff_done d on d.handoff_id = h.id
    where h.id = ${key[2]} and h.candidate_id = ${input.candidateId}
      and s.application_id = ${input.applicationId}
      and h.stage = 'account' and d.outcome = 'account_ready'
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}

// The form handoff a retry's key names (`application:<id>:handoff:<handoffId>:retry`, NS-420), of
// this candidate and application, at the `form` stage and closed by retryHandoff. The outcome's own
// trigger already refused a `retry` after a press, so a row here is one Paul may send back.
const RETRY_KEY = /^application:([0-9a-f-]{36}):handoff:([0-9a-f-]{36}):retry$/;
async function retriedHandoff(tx: Tx, input: TransitionInput): Promise<boolean> {
  const key = RETRY_KEY.exec(input.idempotencyKey);
  if (!key || key[1] !== input.applicationId) return false;
  const result = (await tx.execute(sql`
    select 1 as yes from apply_handoff h
    join apply_submission s on s.id = h.submission_id
    join apply_handoff_done d on d.handoff_id = h.id
    where h.id = ${key[2]} and h.candidate_id = ${input.candidateId}
      and s.application_id = ${input.applicationId}
      and h.stage = 'form' and d.outcome in ('retry', 'retry_not_sent')
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}

// The move's key names a confirmation email (`mail:<gmail id>:status_submitted`, NS-427); that
// email is linked to this application by its tag or thread from the company's own domain and came
// after that submission's press, and the
// application's newest submission's form handoff is closed as `mail_confirmed` (its trigger already
// held it to a pressed may-have-gone stop).
const MAIL_CLEAR_KEY = /^mail:([0-9a-f]{1,32}):status_submitted$/;
async function mailClearedHandoff(tx: Tx, input: TransitionInput): Promise<boolean> {
  const key = MAIL_CLEAR_KEY.exec(input.idempotencyKey);
  if (!key) return false;
  const result = (await tx.execute(sql`
    select 1 as yes from apply_handoff h
    join apply_submission s on s.id = h.submission_id
    join apply_handoff_done d on d.handoff_id = h.id
    join mail_link l on l.candidate_id = h.candidate_id and l.gmail_message_id = ${key[1]}
    left join mail_classification c on c.candidate_id = l.candidate_id and c.gmail_message_id = l.gmail_message_id
    where h.candidate_id = ${input.candidateId}
      and s.application_id = ${input.applicationId}
      and s.id = (
        select s2.id from apply_submission s2
        where s2.candidate_id = ${input.candidateId} and s2.application_id = ${input.applicationId}
        order by s2.started_at desc, s2.id desc
        limit 1
      )
      and l.application_id = ${input.applicationId}
      and ${handoffMailProof}
      and l.received_at > (
        select max(p.pressed_at) from apply_submission_press p where p.submission_id = s.id
      )
      and h.stage = 'form' and d.outcome = 'mail_confirmed'
  `)) as unknown as { rows: unknown[] };
  return result.rows.length > 0;
}

// The round a requeue's key names (`application:<id>:package:<packageId>:requeued`) is this
// application's newest (its round-opening move is the newest, readPackageRounds' rule), and the
// Gate holds no request for its package's subject (packageSubject). A stored package is filed in
// the request's own transaction, so no request means no package either.
const UNFILED_KEY = /^application:([0-9a-f-]{36}):package:([0-9a-f-]{36}):requeued$/;
async function unfiledNewestRound(tx: Tx, input: TransitionInput): Promise<boolean> {
  const key = UNFILED_KEY.exec(input.idempotencyKey);
  if (!key || key[1] !== input.applicationId) return false;
  // The application's row lock, the one the Gate's package filing takes first
  // (`refuseRequeuedRound`): a filing and a requeue of one round never both pass their checks.
  await tx.execute(sql`
    select 1 from application
    where id = ${input.applicationId} and candidate_id = ${input.candidateId}
    for update
  `);
  const prefix = `application:${input.applicationId}:package:`;
  const newest = (await tx.execute(sql`
    select idempotency_key as key from domain_event
    where candidate_id = ${input.candidateId}
      and aggregate = ${`application:${input.applicationId}`}
      and idempotency_key ~ ${`^${prefix}[0-9a-f-]{36}:package_ready$`}
    order by position desc limit 1
  `)) as unknown as { rows: { key: string }[] };
  if (newest.rows[0]?.key !== `${prefix}${key[2]}:package_ready`) return false;
  const filed = (await tx.execute(sql`
    select 1 as yes from approval_request
    where candidate_id = ${input.candidateId}
      and subject = ${`application_package:${key[2]}`}
    limit 1
  `)) as unknown as { rows: unknown[] };
  return filed.rows.length === 0;
}

// Whether the application's newest status move (an `application.*` event with a `to`) is Paul's
// own removal from his queue (`removed_by_you`, by `user`), and the put-back's key
// (`application:<id>:put_back:<n>`) names this application. It takes no row lock: a move that lands
// meanwhile changes the status, and step 4's conditional update then refuses as StaleStatus.
const PUT_BACK_KEY = /^application:([0-9a-f-]{36}):put_back:[1-9][0-9]*$/;
async function removedByPaulLast(tx: Tx, input: TransitionInput): Promise<boolean> {
  const key = PUT_BACK_KEY.exec(input.idempotencyKey);
  if (!key || key[1] !== input.applicationId) return false;
  const result = (await tx.execute(sql`
    select actor, payload ->> 'reasonCode' as code from domain_event
    where candidate_id = ${input.candidateId}
      and aggregate = ${`application:${input.applicationId}`}
      and type like 'application.%'
      and payload ? 'to'
    order by position desc limit 1
  `)) as unknown as { rows: { actor: string; code: string | null }[] };
  const newest = result.rows[0];
  return newest?.actor === "user" && newest.code === "removed_by_you";
}

// Whether the application's newest status move or package stop is a `package.needs_human` whose
// reasons name `apply_by_hand` or (2026-12-10 pass, #794) a question Northstar can't fix with what is stored
// now (`mayApplyByHand`; the progress reader's rule, readApplicationProgress).
// It takes no row lock: a pipeline run that moves the application meanwhile changes its status,
// and step 4's conditional update (`status = 'queued'`) then refuses the move as StaleStatus.
async function stoppedForHand(tx: Tx, input: TransitionInput): Promise<boolean> {
  const result = (await tx.execute(sql`
    select type, payload from domain_event
    where candidate_id = ${input.candidateId}
      and aggregate = ${`application:${input.applicationId}`}
      and (type = 'package.needs_human' or type like 'application.%')
    order by position desc limit 1
  `)) as unknown as { rows: { type: string; payload: unknown }[] };
  const [newest] = result.rows;
  if (newest?.type !== "package.needs_human") return false;
  const reasons = (newest.payload as { reasons?: unknown } | null)?.reasons;
  // A by-hand site's stop, or a form question Northstar can't fix now (2026-12-10 pass, #794).
  return (
    typeof reasons === "object" &&
    reasons !== null &&
    mayApplyByHand(reasons as Record<string, unknown>)
  );
}

// The stored event for this idempotency key, if the same move already happened.
async function findReplay(tx: Tx, event: DomainEvent): Promise<TransitionResult | null> {
  const [row] = await tx
    .select()
    .from(domainEvent)
    .where(
      and(
        eq(domainEvent.candidateId, event.candidateId),
        eq(domainEvent.idempotencyKey, event.idempotencyKey),
      ),
    );
  if (!row) return null;
  // The key must describe the same move, or a caller reused a key by mistake.
  const sameMove =
    row.aggregate === event.aggregate &&
    row.type === event.type &&
    row.payload.from === event.payload.from &&
    // A repeat must say the same about how it went out (INB-007).
    row.payload.submittedVia === event.payload.submittedVia &&
    // And the same about why (NS-218).
    row.payload.reasonCode === event.payload.reasonCode;
  if (!sameMove) {
    throw new Rollback({ kind: "IdempotencyKeyReused", idempotencyKey: event.idempotencyKey });
  }
  return { ...rowToStoredEvent(row), replayed: true };
}

// After an update that touched no row: the application is missing or has moved on.
async function whyNotMoved(tx: Tx, input: TransitionInput): Promise<NotFound | StaleStatus> {
  const [row] = await tx
    .select({ status: application.status })
    .from(application)
    .where(
      and(eq(application.id, input.applicationId), eq(application.candidateId, input.candidateId)),
    );
  // An unknown status can't happen (the CHECK constraint refuses it); it only narrows the type.
  if (!row || !isApplicationStatus(row.status)) {
    return { kind: "NotFound", applicationId: input.applicationId };
  }
  return {
    kind: "StaleStatus",
    applicationId: input.applicationId,
    expected: input.from,
    actual: row.status,
  };
}

// A package round that `preparePackage` sent back to `queued` (NS-374 finding 4) never files: a
// run still holding that round (an attempt past its timeout, an older day's run) would otherwise
// file it beside the fresh round. Called first in the Gate's package filing transactions, under
// the application's row lock, which the requeue's check takes too, so the two serialise.
export async function refuseRequeuedRound(
  tx: Tx,
  candidateId: string,
  applicationId: string,
  packageId: string,
): Promise<boolean> {
  const locked = (await tx.execute(sql`
    select status from application
    where id = ${applicationId} and candidate_id = ${candidateId}
    for update
  `)) as unknown as { rows: { status: string }[] };
  // A withdrawn application never files a round (NS-405): Paul removed it from his queue, or its
  // posting closed, while the round was being prepared. Its open requests were closed then; a
  // request filed after that would wait in To approve for a job that is gone.
  if (locked.rows[0]?.status === "withdrawn") return true;
  const requeued = (await tx.execute(sql`
    select 1 as yes from domain_event
    where candidate_id = ${candidateId}
      and idempotency_key = ${`application:${applicationId}:package:${packageId}:requeued`}
    limit 1
  `)) as unknown as { rows: unknown[] };
  return requeued.rows.length > 0;
}
