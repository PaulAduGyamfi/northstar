import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";

// Narrower than a confirmation classification. Only a deterministic check on the exact
// tagged message can vouch for a shared hiring platform. Used under both transition locks.
// Aliases l, s and c name the link, latest submission and optional classification.
export const handoffMailProof = sql`l.sender_verified and (
  (s.reason in ('no_confirmation','driver_error','outcome_unknown')
    and (l.step = 'thread' or (l.step = 'tag' and not exists (
      select 1 from mail_tag t where t.candidate_id = l.candidate_id and t.application_id = l.application_id
    ))) and l.verified_by = 'company'
    and c.outcome = 'classified' and c.kind = 'confirmation' and c.decided_by = 'rules')
  or (s.reason in ('no_confirmation','driver_error','outcome_unknown','captcha','mfa')
    and l.step = 'tag' and l.verified_by in ('company','ats')
    and exists (select 1 from mail_tag t where t.candidate_id = l.candidate_id and t.application_id = l.application_id)
    and exists (select 1 from mail_receipt_check r where r.link_id = l.id and r.matched)
    and (c.kind is null or c.kind in ('confirmation','info_other')) and c.outcome is distinct from 'skipped')
)`;

export type TaggedHandoffMail = {
  linkId: string;
  gmailMessageId: string;
  applicationId: string;
  verifiedBy: "ats" | "company";
  tag: string;
  company: string;
  title: string;
  matched: boolean | null;
};

// Only the latest application attempt can still be reconciled.
const openAttempt = sql`
    from application a
    join job j on j.id = a.job_id and j.candidate_id = a.candidate_id
    join company co on co.id = j.company_id and co.candidate_id = a.candidate_id
    join apply_submission s on s.id = (
      select s2.id from apply_submission s2 where s2.application_id = a.id and s2.candidate_id = a.candidate_id
      order by s2.started_at desc, s2.id desc limit 1
    )
    join apply_handoff h on h.submission_id = s.id and h.stage = 'form'
`;
const unresolved = sql`
  a.status = 'needs_human' and j.title is not null
  and s.status = 'needs_human' and s.reason in ('no_confirmation','driver_error','outcome_unknown','captcha','mfa')
  and not exists (select 1 from apply_handoff_done d where d.handoff_id = h.id)
`;

// A first inbox poll covers recent mail only. Find older open attempts for one narrowly
// addressed Gmail search per tag, independently of the ordinary mail cursor.
export async function receiptSearchTargets(db: Db, candidateId: CandidateId, before: Date) {
  const result = await db.execute(sql`
    select h.id as "handoffId", t.tag,
      (select max(x.through collate "C") from handoff_receipt_scan x where x.handoff_id = h.id) as "through"
    ${openAttempt}
    join mail_tag t on t.candidate_id = a.candidate_id and t.application_id = a.id
    where a.candidate_id = ${candidateId} and ${unresolved}
      and (select max(p.pressed_at) from apply_submission_press p where p.submission_id = s.id) < ${before}
      and not exists (select 1 from handoff_receipt_scan x where x.handoff_id = h.id and x.through = 'done')
    order by h.created_at, h.id limit 5
  `);
  return (result as { rows: { handoffId: string; tag: string; through: string | null }[] }).rows;
}

export async function recordReceiptProgress(
  db: Db,
  candidateId: CandidateId,
  handoffId: string,
  through: string,
) {
  await db.execute(sql`
    insert into handoff_receipt_scan (handoff_id, through)
    select h.id, ${through} from apply_handoff h where h.id = ${handoffId} and h.candidate_id = ${candidateId}
    on conflict (handoff_id, through) do nothing
  `);
}

// No age cutoff. The newest attempt's last press is the lower bound. Read positive checks
// again until the handoff closes (e.g. a pause between checking Gmail and moving the row).
export async function readTaggedHandoffMail(
  db: Db,
  candidateId: CandidateId,
  limit: number,
): Promise<TaggedHandoffMail[]> {
  const result = await db.execute(sql`
    select l.id as "linkId", l.gmail_message_id as "gmailMessageId", a.id as "applicationId",
      l.verified_by as "verifiedBy", t.tag, co.name as company, j.title, r.matched
    ${openAttempt}
    join mail_link l on l.application_id = a.id and l.candidate_id = a.candidate_id
    join mail_tag t on t.candidate_id = a.candidate_id and t.application_id = a.id
    left join mail_classification c on c.candidate_id = l.candidate_id and c.gmail_message_id = l.gmail_message_id
    left join mail_receipt_check r on r.link_id = l.id
    where a.candidate_id = ${candidateId} and ${unresolved}
      and l.step = 'tag' and l.sender_verified and l.verified_by in ('company','ats')
      and l.received_at > (select max(p.pressed_at) from apply_submission_press p where p.submission_id = s.id)
      and (c.kind is null or c.kind in ('confirmation','info_other')) and c.outcome is distinct from 'skipped'
      and r.matched is distinct from false
      and not exists (select 1 from domain_event e where e.candidate_id = a.candidate_id
        and e.idempotency_key in ('mail:' || l.gmail_message_id || ':status',
          'mail:' || l.gmail_message_id || ':status_proposed','mail:' || l.gmail_message_id || ':status_dismissed'))
    order by r.matched desc nulls last, l.received_at, l.gmail_message_id
    limit ${limit}
  `);
  return (result as { rows: TaggedHandoffMail[] }).rows;
}

export async function recordReceiptCheck(
  db: Db,
  candidateId: CandidateId,
  linkId: string,
  matched: boolean,
): Promise<void> {
  await db.execute(sql`
    insert into mail_receipt_check (link_id, matched)
    select l.id, ${matched} from mail_link l
    join mail_tag t on t.candidate_id = l.candidate_id and t.application_id = l.application_id
    where l.id = ${linkId} and l.candidate_id = ${candidateId}
      and l.step = 'tag' and l.sender_verified and l.verified_by in ('ats','company')
    on conflict (link_id) do nothing
  `);
}
