import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { readPackageRounds } from "./package-read.js";
import { isKept } from "./queue-actions-write.js";
import { application } from "./schema.js";

// Where one application stands for the job pipeline workflow (NS-280 slice 2), read-only: its
// status, its job and, once a round was filed, the stored package of the newest round (its hash
// only, never the package). A run that crashed after filing finds its round's hash here and
// starts that round's submission instead of filing again.

export type PipelineState = {
  status: string;
  jobId: string;
  // The newest round's stored package (packageSha256), or null before any round was filed.
  packageSha256: string | null;
  // Which table that package is in (NS-316 slice 8b): a general filler round is `generic`.
  // Null with no stored package.
  packageKind: "deterministic" | "generic" | null;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function readPipelineState(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<PipelineState | null> {
  if (!UUID.test(applicationId)) return null;
  const [app] = await db
    .select({ status: application.status, jobId: application.jobId })
    .from(application)
    .where(and(eq(application.id, applicationId), eq(application.candidateId, candidateId)));
  if (!app) return null;
  // The newest round's package id comes from its own round-opening move (readPackageRounds); a
  // round that crashed before filing has no stored package yet.
  const { lastPackageId } = await readPackageRounds(db, candidateId, applicationId);
  const none = { status: app.status, jobId: app.jobId, packageSha256: null, packageKind: null };
  if (lastPackageId === null) return none;
  const [stored] = await db
    .select({ sha256: applicationPackage.contentSha256 })
    .from(applicationPackage)
    .where(
      and(
        eq(applicationPackage.candidateId, candidateId),
        eq(applicationPackage.applicationId, applicationId),
        sql`${applicationPackage.package} ->> 'packageId' = ${lastPackageId}`,
      ),
    )
    // An edited package (NS-203 slice 4) is stored again under the same package id: the newest
    // row is the one the Gate's live request pins.
    .orderBy(desc(applicationPackage.createdAt), desc(applicationPackage.id))
    .limit(1);
  if (stored) {
    return {
      status: app.status,
      jobId: app.jobId,
      packageSha256: stored.sha256,
      packageKind: "deterministic",
    };
  }
  // A general filler round (NS-316 slice 8b) is stored apart, never edited: one row per round.
  const [generic] = await db
    .select({ sha256: genericApplicationPackage.contentSha256 })
    .from(genericApplicationPackage)
    .where(
      and(
        eq(genericApplicationPackage.candidateId, candidateId),
        eq(genericApplicationPackage.applicationId, applicationId),
        sql`${genericApplicationPackage.package} ->> 'packageId' = ${lastPackageId}`,
      ),
    )
    .orderBy(desc(genericApplicationPackage.createdAt), desc(genericApplicationPackage.id))
    .limit(1);
  return generic
    ? {
        status: app.status,
        jobId: app.jobId,
        packageSha256: generic.sha256,
        packageKind: "generic",
      }
    : none;
}

// What the job pipeline's starter picks up each pass (NS-280 slice 3), read-only, ids and hashes
// only:
// - applications to prepare: `queued`, or `package_ready` (left by a run that opened a round and
//   stopped; preparePackage resumes it), freshest first (SRC-013), each with its round count
//   (readPackageRounds);
// - open rounds: an application at awaiting_approval whose newest stored package (an edit stores a
//   new one, NS-203 slice 4) has a request that is not withdrawn and either still waits for a
//   decision or was approved within the last OPEN_ROUND_APPROVED_HOURS by the Gate's clock. Its
//   submission run is started (once per hash), so an edited package's round runs. Never an older
//   approval: a round whose submission run already ended (gave up, failed) must not get a fresh
//   run once Temporal forgets the closed one (its dev server keeps closed runs about a day); a run
//   started within the hour is still known to Temporal, which refuses the duplicate start.
export type PipelineWork = {
  toPrepare: { applicationId: string; rounds: number; resumeKey?: string }[];
  openRounds: { applicationId: string; packageSha256: string }[];
};

// At most this many of each a pass; the rest wait for the next pass.
export const PIPELINE_WORK_LIMIT = 50;
// How long after its approval took effect a round still counts as open (see above).
export const OPEN_ROUND_APPROVED_HOURS = 1;

// The starter and its read-only preview must agree even on a filtered list or one timeline.
// Starred first, then freshest, so blocked applications can't crowd out new ones.
export const preparationOrder = () => [
  desc(isKept(application.candidateId, application.id)),
  desc(application.createdAt),
  desc(application.id),
];

export async function readPipelineWork(
  db: Db,
  candidateId: CandidateId,
  applicationId?: string,
): Promise<PipelineWork> {
  if (applicationId !== undefined && !UUID.test(applicationId)) {
    return { toPrepare: [], openRounds: [] };
  }
  const prepareRows = await db
    .select({
      id: application.id,
      // Only effective, live approvals can wake preparation. The workflow banks them before use.
      // An answer drafted for another application wakes this one too while its newest stop waits
      // on a banked answer (NS-422): answer drafting files a question once while it is open
      // (answers.ts), so the other applications stopped on it would otherwise wait for the next
      // day's run. A banked answer is reused on every form; an answer for one application's own
      // field never is. Each approval names one new run per such application (the key is the
      // newest decision id), at most 10 new runs a pass, the starter's own limit.
      answer: sql<string | null>`(
        select d.id from answer_draft a
        join approval_decision d on d.request_id = a.request_id and d.candidate_id = a.candidate_id
        where a.candidate_id = ${candidateId}
          and (
            a.application_id = ${application}."id"
            or (
              a.kind <> 'this_application'
              -- Only while the application's newest stop waits on a banked answer
              -- (no_bank_answer, the questions drafting serves): a stop for anything else
              -- (contact, browser, by hand) isn't cleared by an answer, so it isn't woken.
              and coalesce((
                select jsonb_exists(s.payload -> 'reasons', 'no_bank_answer') from domain_event s
                where s.candidate_id = ${candidateId} and s.type = 'package.needs_human'
                  and s.aggregate = 'application:' || ${application}."id"::text
                order by s.position desc limit 1
              ), false)
            )
          )
          and d.decision = 'approved' and d.effective_at <= northstar_gate_now()
          and not exists (select 1 from approval_undo u where u.decision_id = d.id)
          and not exists (select 1 from approval_withdrawal w where w.request_id = a.request_id)
        order by d.effective_at desc, d.id desc limit 1
      )`,
      profile: sql<string | null>`(
        select max(e.position)::text from domain_event e
        where e.candidate_id = ${candidateId}
          and (e.type in ('profile.contact_set', 'profile.address_set', 'profile.setting_set', 'profile.imported', 'profile.resume_mode_changed')
            or (e.type = 'answer.approved' and (coalesce(e.payload ->> 'scope', '') <> 'application'
              or e.aggregate = 'application:' || ${application}."id"::text))
            -- A file Paul added for this application's upload field (#794 item 11).
            or (e.type = 'package.file_added' and e.aggregate = 'application:' || ${application}."id"::text))
          and e.position > (
            select min(s.position) from domain_event s
            where s.candidate_id = e.candidate_id and s.type = 'package.needs_human'
              and s.aggregate = 'application:' || ${application}."id"::text
          )
      )`,
      // Paul's newest "Put it back" (NS-417): a run started today for the round before his
      // removal must not keep this one waiting for tomorrow, so the put-back names a new run.
      putBack: sql<string | null>`(
        select 'p' || max(e.position)::text from domain_event e
        where e.candidate_id = ${candidateId}
          and e.aggregate = 'application:' || ${application}."id"::text
          and e.type = 'application.queued'
          and e.payload ->> 'reasonCode' = 'put_back'
      )`,
      // A form handoff Paul sent back must start a fresh run even if today's earlier run ended
      // before he supplied the missing answer. The handoff id makes the restart idempotent.
      retry: sql<string | null>`(
        select h.id::text from apply_handoff_done d
        join apply_handoff h on h.id = d.handoff_id
        join apply_submission s on s.id = h.submission_id
        where d.candidate_id = ${candidateId} and s.application_id = ${application}."id"
          and d.outcome in ('retry', 'retry_not_sent')
        order by d.done_at desc, h.id desc limit 1
      )`,
    })
    .from(application)
    .where(
      and(
        eq(application.candidateId, candidateId),
        inArray(application.status, ["queued", "package_ready"]),
        ...(applicationId === undefined ? [] : [eq(application.id, applicationId)]),
      ),
    )
    .orderBy(...preparationOrder())
    .limit(PIPELINE_WORK_LIMIT);
  const toPrepare: PipelineWork["toPrepare"] = [];
  for (const row of prepareRows) {
    const { rounds } = await readPackageRounds(db, candidateId, row.id);
    const resumeKey = [row.answer, row.profile, row.putBack, row.retry].filter(Boolean).join(":");
    toPrepare.push({ applicationId: row.id, rounds, ...(resumeKey ? { resumeKey } : {}) });
  }
  // The same cast as package-signal-read.ts: both drivers hand back `{ rows }`.
  // The newest stored package is taken across both package tables (NS-316), so an older round
  // behind the newest is never started instead. Since slice 8c a general filler round is started
  // too: its submission loads the package from either table (readDecisionPackage).
  const result = (await db.execute(sql`
    with stored as (
      select application_id, content_sha256, request_id, candidate_id, created_at, id
      from application_package where candidate_id = ${candidateId}
      union all
      select application_id, content_sha256, request_id, candidate_id, created_at, id
      from generic_application_package where candidate_id = ${candidateId}
    ),
    newest as (
      select distinct on (p.application_id) p.application_id, p.content_sha256, p.request_id,
             p.candidate_id
      from stored p
      join application a on a.id = p.application_id and a.candidate_id = p.candidate_id
      where a.status = 'awaiting_approval'
      order by p.application_id, p.created_at desc, p.id desc
    )
    select n.application_id, n.content_sha256
    from newest n
    where not exists (
        select 1 from approval_withdrawal w
        where w.request_id = n.request_id and w.candidate_id = n.candidate_id)
      -- No live decision yet, or a live approval that took effect within the hour; never a
      -- rejection, and never an older approval.
      and not exists (
        select 1 from approval_decision d
        where d.request_id = n.request_id and d.candidate_id = n.candidate_id
          and not exists (select 1 from approval_undo u where u.decision_id = d.id)
          and not (
            d.decision = 'approved'
            and d.effective_at > northstar_gate_now()
              - make_interval(hours => ${OPEN_ROUND_APPROVED_HOURS})
          ))
    order by n.application_id
    limit ${PIPELINE_WORK_LIMIT}
  `)) as unknown as { rows: { application_id: string; content_sha256: string }[] };
  return {
    toPrepare,
    openRounds: result.rows.map((r) => ({
      applicationId: r.application_id,
      packageSha256: r.content_sha256,
    })),
  };
}
