import {
  type CandidateId,
  PUSH_REPLY_KINDS,
  type PushReplyAbout,
  replyAboutOf,
} from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { MAX_NOTIFY_PER_PASS } from "./push-notify-write.js";
import { pushNotification } from "./push-schema.js";
import { inSpan } from "./resilience-event.js";

// Pushes for two moments Paul cares about most (NS-374 item 23): an application Northstar sent,
// and a company writing back about one. Read from what is already stored (the status move's event
// and the sorted email's classification), claimed once per item before any push goes out, exactly
// as handoffs and fresh jobs are (push-notify-write.ts). Ids and codes only leave this file.

// An application's one push: claimed under this key, once, ever.
export const appliedNotifyKey = (applicationId: string): string =>
  `application_submitted:${applicationId}:notify`;

// A sorted email's one push: claimed under its classification's own id, once, ever.
export const replyNotifyKey = (classificationId: string): string =>
  `mail_reply:${classificationId}:notify`;

// How recent a submission or a sorted email must be to be pushed, by the Gate's clock: an older one
// is never pushed, so turning notifications on (or back on) sends no backlog.
export const APPLIED_PUSH_WINDOW_HOURS = 24;
export const REPLY_PUSH_WINDOW_HOURS = 24;

// Only Northstar's own submissions are pushed: `auto` or `approved` from the Apply Gateway. Paul's
// own "I submitted it" or "I applied" (`handoff`) is his, so it is never pushed back to him.
const SENT_BY_NORTHSTAR = ["auto", "approved"] as const;

// The mail kinds a reply push is for (PUSH_REPLY_KINDS in packages/domain): a company's answer.
const REPLY_KINDS = Object.keys(PUSH_REPLY_KINDS);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// The aggregate's uuid, as transitionApplication writes it (`application:<uuid>`).
const APPLICATION_AGGREGATE =
  "^application:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";

export type AppliedToNotify = { applicationId: string };
export type ReplyToNotify = { replyId: string; about: PushReplyAbout };

export type EventClaimResult =
  | { kind: "claimed"; notificationId: string }
  // Another run (or an earlier pass) already claimed it: send nothing.
  | { kind: "already_claimed" }
  // Not the candidate's, not one that is pushed, or outside the window: send nothing.
  | { kind: "not_found" };

type Rows<T> = { rows: T[] };

// The candidate's applications Northstar sent within the window with no claim yet, oldest first.
// A submission is an `application.submitted` event: one per application (an application moves to
// submitted once), carrying who sent it in `submittedVia`.
export async function readAppliedToNotify(
  db: Db,
  candidateId: CandidateId,
  limit = MAX_NOTIFY_PER_PASS,
): Promise<AppliedToNotify[]> {
  return inSpan("db.push.read_applied", {}, async (span) => {
    const { rows } = (await db.execute(sql`
      select substring(e.aggregate from 13) as "applicationId"
      from domain_event e
      where e.candidate_id = ${candidateId}
        and e.type = 'application.submitted'
        and e.aggregate ~ ${APPLICATION_AGGREGATE}
        and (e.payload ->> 'submittedVia') in (${sql.join(
          SENT_BY_NORTHSTAR.map((v) => sql`${v}`),
          sql`, `,
        )})
        and e.occurred_at > northstar_gate_now() - make_interval(hours => ${APPLIED_PUSH_WINDOW_HOURS})
        -- A stop the company's email cleared (NS-427) gets the confirmed push alone, never two.
        and (e.payload ->> 'reasonCode') is distinct from 'mail_confirmed_handoff'
        and not exists (
          select 1 from push_notification p
          where p.candidate_id = e.candidate_id
            and p.item_key = 'application_submitted:' || substring(e.aggregate from 13) || ':notify'
        )
      order by e.occurred_at asc, e.id asc
      limit ${limit}
    `)) as unknown as Rows<AppliedToNotify>;
    const applied = rows.filter((r) => UUID.test(r.applicationId));
    span.setAttribute("northstar.push.applied", applied.length);
    return applied;
  });
}

// Takes an application's one claim, only when the candidate's own submission by Northstar is
// stored and inside the window by the Gate's clock, so no caller can push one it names. The unique
// key is the guard: a second claim stores nothing.
export async function claimAppliedNotification(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<EventClaimResult> {
  if (!UUID.test(applicationId)) return { kind: "not_found" };
  return inSpan("db.push.claim_applied", {}, (span) =>
    db.transaction(async (tx) => {
      const { rows } = (await tx.execute(sql`
        select 1 as found
        from domain_event e
        where e.candidate_id = ${candidateId}
          and e.type = 'application.submitted'
          and e.aggregate = ${`application:${applicationId}`}
          and (e.payload ->> 'submittedVia') in (${sql.join(
            SENT_BY_NORTHSTAR.map((v) => sql`${v}`),
            sql`, `,
          )})
          and e.occurred_at > northstar_gate_now() - make_interval(hours => ${APPLIED_PUSH_WINDOW_HOURS})
          and (e.payload ->> 'reasonCode') is distinct from 'mail_confirmed_handoff'
        limit 1
      `)) as unknown as Rows<{ found: number }>;
      if (rows.length === 0) {
        span.setAttribute("northstar.push.claim", "not_found");
        return { kind: "not_found" as const };
      }
      return insertClaim(tx, span, candidateId, appliedNotifyKey(applicationId));
    }),
  );
}

// The candidate's sorted emails within the window that are a company's answer about one of his
// applications, with no claim yet, oldest first. An email belongs to an application when the link
// step tied it to one, or Paul linked it himself (a dismissed one never). Only `classified` rows of
// an answer kind: a confirmation, recruiter mail, a review or a verification email is never pushed.
export async function readRepliesToNotify(
  db: Db,
  candidateId: CandidateId,
): Promise<ReplyToNotify[]> {
  return inSpan("db.push.read_replies", {}, async (span) => {
    const { rows } = (await db.execute(sql`
      select c.id as "replyId", c.kind as kind, c.decided_by as "decidedBy"
      from mail_classification c
      ${replyJoins}
      where c.candidate_id = ${candidateId}
        and ${replyRule}
        and not exists (
          select 1 from push_notification p
          where p.candidate_id = c.candidate_id
            and p.item_key = 'mail_reply:' || c.id::text || ':notify'
        )
      order by c.classified_at asc, c.id asc
      limit ${MAX_NOTIFY_PER_PASS}
    `)) as unknown as Rows<{ replyId: string; kind: string; decidedBy: string }>;
    const replies: ReplyToNotify[] = [];
    for (const r of rows) {
      const about = replyAboutOf(r.kind);
      // The SQL already keeps to the answer kinds: a row that isn't one is never guessed into a push.
      if (about === null) continue;
      // Only the rules' reading of an email may say "offer" on the lock screen: the model's reading
      // of an untrusted body is worded as any answer, as mailStatusDecision treats it as a proposal.
      replies.push({
        replyId: r.replyId,
        about: about === "offer" && r.decidedBy !== "rules" ? "other" : about,
      });
    }
    span.setAttribute("northstar.push.replies", replies.length);
    return replies;
  });
}

// Takes a sorted email's one claim, only when the reader's rule still holds for it (the
// candidate's own, an answer kind, on one of his applications, inside the window).
export async function claimReplyNotification(
  db: Db,
  candidateId: CandidateId,
  replyId: string,
): Promise<EventClaimResult> {
  if (!UUID.test(replyId)) return { kind: "not_found" };
  return inSpan("db.push.claim_reply", {}, (span) =>
    db.transaction(async (tx) => {
      const { rows } = (await tx.execute(sql`
        select 1 as found
        from mail_classification c
        ${replyJoins}
        where c.candidate_id = ${candidateId}
          and c.id = ${replyId}
          and ${replyRule}
        limit 1
      `)) as unknown as Rows<{ found: number }>;
      if (rows.length === 0) {
        span.setAttribute("northstar.push.claim", "not_found");
        return { kind: "not_found" as const };
      }
      return insertClaim(tx, span, candidateId, replyNotifyKey(replyId));
    }),
  );
}

// Where an email belongs: the link step's application, else Paul's own link (never a dismissal).
// The application must be the candidate's own.
const replyJoins = sql`
  join mail_link l
    on l.candidate_id = c.candidate_id and l.gmail_message_id = c.gmail_message_id
  left join mail_link_decision d
    on d.candidate_id = c.candidate_id and d.gmail_message_id = c.gmail_message_id
       and d.decision = 'linked'
  join application a
    on a.candidate_id = c.candidate_id and a.id = coalesce(l.application_id, d.application_id)
`;

// One rule for the reader and the claim: a classified answer kind, received and sorted inside the
// window. Both: an old email sorted late (the first read after Gmail is connected, a retried letter,
// a backlog the spend cap held) is old news, never a burst on the lock screen.
const replyRule = sql`c.outcome = 'classified'
  and c.kind in (${sql.join(
    REPLY_KINDS.map((k) => sql`${k}`),
    sql`, `,
  )})
  and c.classified_at > northstar_gate_now() - make_interval(hours => ${REPLY_PUSH_WINDOW_HOURS})
  and l.received_at > northstar_gate_now() - make_interval(hours => ${REPLY_PUSH_WINDOW_HOURS})`;

// A company confirming it got an application (#794): one push per application, ever.
export const confirmedNotifyKey = (applicationId: string): string =>
  `application_confirmed:${applicationId}:notify`;

// How recent the confirmation must be to be pushed, by the Gate's clock: no backlog.
export const CONFIRMED_PUSH_WINDOW_HOURS = 24;

// `checked`: an email the company's own domain vouched for moved the application to confirmed by
// itself. Otherwise an email only may confirm it (a proposal waiting in the Inbox).
export type ConfirmedToNotify = { applicationId: string; checked: boolean };

// One rule for the reader and the claim, over the application's own events inside the window:
// the inbox run's move to `confirmed` by `system` with reason code `mail_verified` (never Paul's
// own confirm from the Inbox, `mail_confirmed` by `user`), or its `mail.status_proposed` toward
// `confirmed`. Both are written only by mail-status-write.ts.
const confirmedRule = sql`e.aggregate ~ ${APPLICATION_AGGREGATE}
  and (
    (e.type = 'application.confirmed' and e.actor = 'system'
      and (e.payload ->> 'reasonCode') = 'mail_verified')
    or (e.type = 'mail.status_proposed' and (e.payload ->> 'to') = 'confirmed'
      -- Still open: Paul hasn't dismissed it, and the application hasn't moved since (his own
      -- Confirm in the Inbox is such a move), so a decided proposal is never pushed.
      and not exists (
        select 1 from domain_event d
        where d.candidate_id = e.candidate_id and d.aggregate = e.aggregate
          and d.type = 'mail.status_proposal_dismissed'
          and (d.payload ->> 'gmailMessageId') = (e.payload ->> 'gmailMessageId')
      )
      and not exists (
        select 1 from domain_event m
        where m.candidate_id = e.candidate_id and m.aggregate = e.aggregate
          and m.type like 'application.%' and m.occurred_at > e.occurred_at
      ))
  )
  and e.occurred_at > northstar_gate_now() - make_interval(hours => ${CONFIRMED_PUSH_WINDOW_HOURS})`;

// The candidate's applications a company confirmed (or may have) within the window, with no
// claim yet, oldest first. Checked when any of its events is the verified move: `confirmedRule`
// lets `application.confirmed` in only by `system` with `mail_verified`. One push per application,
// so a proposal pushed first is never followed by a second, "checked" one.
export async function readConfirmedToNotify(
  db: Db,
  candidateId: CandidateId,
  limit = MAX_NOTIFY_PER_PASS,
  checkedOnly = false,
): Promise<ConfirmedToNotify[]> {
  return inSpan("db.push.read_confirmed", {}, async (span) => {
    const { rows } = (await db.execute(sql`
      select substring(e.aggregate from 13) as "applicationId",
        bool_or(e.type = 'application.confirmed') as checked
      from domain_event e
      where e.candidate_id = ${candidateId}
        and ${confirmedRule} and (not ${checkedOnly}::boolean or e.type='application.confirmed')
        and not exists (
          select 1 from push_notification p
          where p.candidate_id = e.candidate_id
            and p.item_key = 'application_confirmed:' || substring(e.aggregate from 13) || ':notify'
        )
      group by e.aggregate
      order by min(e.occurred_at) asc, e.aggregate asc
      limit ${limit}
    `)) as unknown as Rows<ConfirmedToNotify>;
    const confirmed = rows
      .filter((r) => UUID.test(r.applicationId))
      .map((r) => ({ applicationId: r.applicationId, checked: r.checked === true }));
    span.setAttribute("northstar.push.confirmed", confirmed.length);
    return confirmed;
  });
}

// Takes an application's one confirmation claim, only when the reader's rule still holds for it.
export async function claimConfirmedNotification(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<EventClaimResult> {
  if (!UUID.test(applicationId)) return { kind: "not_found" };
  return inSpan("db.push.claim_confirmed", {}, (span) =>
    db.transaction(async (tx) => {
      const { rows } = (await tx.execute(sql`
        select 1 as found
        from domain_event e
        where e.candidate_id = ${candidateId}
          and e.aggregate = ${`application:${applicationId}`}
          and ${confirmedRule}
        limit 1
      `)) as unknown as Rows<{ found: number }>;
      if (rows.length === 0) {
        span.setAttribute("northstar.push.claim", "not_found");
        return { kind: "not_found" as const };
      }
      return insertClaim(tx, span, candidateId, confirmedNotifyKey(applicationId));
    }),
  );
}

// A live check's one push (NS-602 item 1): claimed under the waiting submission's own id, so each
// submission whose browser waits for Paul's check pushes once, ever, and a later round's
// submission (a new row) may push again.
export const liveCheckNotifyKey = (submissionId: string): string =>
  `live_check:${submissionId}:notify`;

// Claims the push for a check the browser is showing now (NS-602 item 1): only while the
// candidate's own application has a submission in progress, and once for that submission. The
// application id comes from the worker's own binding, never a page; nothing about the site or
// the check is read or kept here.
export async function claimLiveCheckNotification(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<EventClaimResult> {
  if (!UUID.test(applicationId)) return { kind: "not_found" };
  return inSpan("db.push.claim_live_check", {}, (span) =>
    db.transaction(async (tx) => {
      // At most one submission per application is in progress (apply_submission_one_per_application).
      const { rows } = (await tx.execute(sql`
        select s.id as id
        from apply_submission s
        where s.candidate_id = ${candidateId}
          and s.application_id = ${applicationId}
          and s.status = 'in_progress'
        limit 1
      `)) as unknown as Rows<{ id: string }>;
      const [row] = rows;
      if (!row) {
        span.setAttribute("northstar.push.claim", "not_found");
        return { kind: "not_found" as const };
      }
      return insertClaim(tx, span, candidateId, liveCheckNotifyKey(row.id));
    }),
  );
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Span = { setAttribute: (key: string, value: string) => unknown };

async function insertClaim(
  tx: Tx,
  span: Span,
  candidateId: CandidateId,
  itemKey: string,
): Promise<EventClaimResult> {
  const [row] = await tx
    .insert(pushNotification)
    .values({ candidateId, itemKey })
    .onConflictDoNothing({ target: [pushNotification.candidateId, pushNotification.itemKey] })
    .returning({ id: pushNotification.id });
  span.setAttribute("northstar.push.claim", row ? "claimed" : "already_claimed");
  return row ? { kind: "claimed", notificationId: row.id } : { kind: "already_claimed" };
}
