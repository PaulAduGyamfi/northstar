import { createHash } from "node:crypto";
import {
  type CandidateId,
  evaluatePolicies,
  evaluateProfileRule,
  genericHost,
  hostedAdapter,
  isOracleHost,
  isPackageRule,
  type PackageFacts,
  type PolicyCondition,
  PROFILE_RULE_NAME,
  PROFILE_RULE_SITES,
  PROFILE_SEND_SWITCH,
  type ProfileSite,
  parsePolicySet,
  profileSiteSwitch,
  REWORDED_RESUME_KEY,
} from "@northstar/domain";
import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { DEFAULT_APPLY_LIMITS } from "./apply-config.js";
import { applySubmission, applySubmissionPress } from "./apply-schema.js";
import { approvalDecision, approvalPolicySet, approvalUndo } from "./approval-schema.js";
import { BY_HAND_OFFER_CODES } from "./by-hand-offered-read.js";
import type { Db } from "./db.js";
import { isSubsystemOn } from "./kill-switch-write.js";
import { readClosedJobIds } from "./liveness-write.js";
import { inSpan } from "./resilience-event.js";
import { dependencyBreaker } from "./resilience-schema.js";
import { readSetupFacts, type SetupEnvText } from "./setup-read.js";

// Specific non-failure blockers that stop an application at `awaiting_approval` from auto-submitting:
// either it is already approved and held by a setting/switch/limit/cooldown (`approved_waiting`),
// or it is still waiting for Paul's manual OK (`needs_approval`) because a safety rule, setting,
// or condition kept it from auto-approving. Read-only, fixed codes only (no URLs or personal data).

export const AUTO_SUBMIT_BLOCKER_CODES = [
  // Approved, waiting to send:
  "undo_window_open",
  "posting_closed",
  "sending_paused",
  "sending_off",
  "browser_not_ready",
  "site_paused",
  "account_create_paused",
  "site_cooling_down",
  "daily_cap_reached",
  "site_busy",
  "pacing_wait",
  "approved_queued",
  // Waiting for manual OK (why auto-approve did not send it):
  "account_step",
  "oracle_signature",
  "sent_back_before",
  "declined_before",
  "by_hand_offered",
  "edited_by_you",
  "reworded_resume",
  "cover_letter",
  "extra_files",
  "profile_send_paused",
  // NS-552 (ADR-0093): the built-in rule isn't switched on for this job site.
  "site_not_admitted",
  // NS-564 (ADR-0095): the built-in rule made its daily limit on this job site today.
  "site_daily_limit",
  "auto_send_off",
  "new_site",
  "new_form",
  "new_answers",
  "low_fit",
  "answer_too_long",
  "auto_daily_limit",
  "facts_missing",
] as const;

export type AutoSubmitBlockerCode = (typeof AUTO_SUBMIT_BLOCKER_CODES)[number];

export type ApplicationBlocker = {
  stage: "approved_waiting" | "needs_approval";
  reasons: AutoSubmitBlockerCode[];
  retryAt: Date | null;
  // Only while the current package's approval request awaits a decision.
  pendingSince?: Date;
  // Only for an unblocked approval. Match the exact package round in the relay preview.
  queuedApproval?: { requestId: string; effectiveAt: Date };
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BLOCKER_APPS = 500;
const DAY_MS = 24 * 60 * 60 * 1000;
const ASHBY_APPLY_HOST = "jobs.ashbyhq.com";

const genericDependency = (host: string) =>
  `ats:generic:${createHash("sha256").update(host).digest("hex").slice(0, 16)}`;

type PackageSnapshot = {
  applicationId: string;
  jobId: string;
  requestId: string;
  requestedAt: Date;
  kind: "deterministic" | "generic";
  ats: string;
  applyUrl: string | null;
  hasAccount: boolean;
  hasOracle: boolean;
  hasCoverLetter: boolean;
  hasExtraFiles: boolean;
  resumeSha256: string | null;
  facts: PackageFacts | null;
  edited: boolean;
  withdrawn: boolean;
  approved: boolean;
  rejected: boolean;
  effectiveAt: Date | null;
};

function addUnique(list: AutoSubmitBlockerCode[], code: AutoSubmitBlockerCode): void {
  if (!list.includes(code)) list.push(code);
}

export async function readApplicationBlockers(
  db: Db,
  candidateId: CandidateId,
  applicationIds: readonly string[],
  envText: SetupEnvText = {},
): Promise<Map<string, ApplicationBlocker>> {
  const ids = [...new Set(applicationIds.filter((id) => UUID.test(id)))].slice(0, MAX_BLOCKER_APPS);
  const out = new Map<string, ApplicationBlocker>();
  if (ids.length === 0) return out;
  return inSpan(
    "db.pipeline.blockers",
    { "northstar.pipeline.applications": ids.length },
    async () => {
      const idList = sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      );
      const pkgRows = (await db.execute(sql`
        with stored as (
          select
            p.application_id,
            p.request_id,
            p.candidate_id,
            p.created_at,
            p.id,
            'deterministic'::text as kind,
            p.package->>'ats' as ats,
            p.package->>'applyUrl' as apply_url,
            false as has_account,
            false as has_oracle,
            (p.package->'coverLetter' is not null and jsonb_typeof(p.package->'coverLetter') = 'object') as has_cover_letter,
            (jsonb_typeof(p.package->'extraFiles') = 'array' and jsonb_array_length(p.package->'extraFiles') > 0) as has_extra_files,
            p.package->'resume'->>'sha256' as resume_sha256
          from application_package p
          where p.candidate_id = ${candidateId} and p.application_id in (${idList})
          union all
          select
            g.application_id,
            g.request_id,
            g.candidate_id,
            g.created_at,
            g.id,
            'generic'::text as kind,
            'generic'::text as ats,
            g.package->>'applyUrl' as apply_url,
            (g.package->'account' is not null and jsonb_typeof(g.package->'account') = 'object') as has_account,
            (g.package->'oracle' is not null and jsonb_typeof(g.package->'oracle') = 'object') as has_oracle,
            (g.package->'coverLetter' is not null and jsonb_typeof(g.package->'coverLetter') = 'object') as has_cover_letter,
            false as has_extra_files,
            g.package->'resume'->>'sha256' as resume_sha256
          from generic_application_package g
          where g.candidate_id = ${candidateId} and g.application_id in (${idList})
        ),
        newest as (
          select distinct on (s.application_id)
            s.*,
            a.job_id
          from stored s
          join application a on a.id = s.application_id and a.candidate_id = s.candidate_id
          where a.status = 'awaiting_approval'
          order by s.application_id, s.created_at desc, s.id desc
        ),
        live_decision as (
          select distinct on (d.request_id)
            d.request_id,
            d.decision,
            d.effective_at
          from approval_decision d
          where d.candidate_id = ${candidateId}
            and not exists (select 1 from approval_undo u where u.decision_id = d.id)
          order by d.request_id, d.decided_at desc, d.id desc
        )
        select
          n.application_id as "applicationId",
          n.job_id as "jobId",
          n.request_id as "requestId",
          r.requested_at as "requestedAt",
          n.kind,
          n.ats,
          n.apply_url as "applyUrl",
          n.has_account as "hasAccount",
          n.has_oracle as "hasOracle",
          n.has_cover_letter as "hasCoverLetter",
          n.has_extra_files as "hasExtraFiles",
          n.resume_sha256 as "resumeSha256",
          r.facts,
          exists (select 1 from approval_edit e where e.request_id = n.request_id and e.candidate_id = n.candidate_id) as "edited",
          exists (select 1 from approval_withdrawal w where w.request_id = n.request_id and w.candidate_id = n.candidate_id) as "withdrawn",
          (ld.decision = 'approved') as "approved",
          (ld.decision = 'rejected') as "rejected",
          ld.effective_at as "effectiveAt",
          northstar_gate_now() as "now"
        from newest n
        join approval_request r on r.id = n.request_id and r.candidate_id = n.candidate_id
        left join live_decision ld on ld.request_id = n.request_id
      `)) as unknown as {
        rows: (Omit<PackageSnapshot, "requestedAt" | "effectiveAt"> & {
          requestedAt: Date | string;
          effectiveAt: Date | string | null;
          now: Date | string;
        })[];
      };

      if (pkgRows.rows.length === 0) return out;
      const now = new Date(pkgRows.rows[0]?.now ?? new Date());
      const snapshots: PackageSnapshot[] = pkgRows.rows.map((r) => ({
        ...r,
        approved: r.approved === true,
        rejected: r.rejected === true,
        edited: r.edited === true,
        withdrawn: r.withdrawn === true,
        hasAccount: r.hasAccount === true,
        hasOracle: r.hasOracle === true,
        hasCoverLetter: r.hasCoverLetter === true,
        hasExtraFiles: r.hasExtraFiles === true,
        requestedAt: new Date(r.requestedAt),
        effectiveAt: r.effectiveAt === null ? null : new Date(r.effectiveAt),
      }));

      const approvedApps = snapshots.filter((s) => s.approved && !s.withdrawn);
      const pendingApps = snapshots.filter((s) => !s.approved && !s.rejected && !s.withdrawn);

      if (approvedApps.length > 0) {
        await fillApprovedBlockers(db, candidateId, approvedApps, now, envText, out);
      }
      if (pendingApps.length > 0) {
        await fillPendingBlockers(db, candidateId, pendingApps, out);
      }
      return out;
    },
  );
}

async function fillApprovedBlockers(
  db: Db,
  candidateId: CandidateId,
  approved: PackageSnapshot[],
  now: Date,
  envText: SetupEnvText,
  out: Map<string, ApplicationBlocker>,
): Promise<void> {
  const { dailyCap, minGapMs } = DEFAULT_APPLY_LIMITS;
  const since = new Date(now.getTime() - DAY_MS);
  const countsForPacing = or(
    eq(applySubmission.status, "in_progress"),
    eq(applySubmission.status, "submitted"),
    eq(applySubmission.reason, "outcome_unknown"),
    sql`exists (select 1 from ${applySubmissionPress}
      where ${applySubmissionPress.submissionId} = ${applySubmission.id})`,
  );

  // Determine which adapter switches and circuit breakers apply to these approved apps.
  const switchNames = new Set<string>(["account_create"]);
  const depNames = new Set<string>();
  const appDeps = new Map<string, { switches: string[]; dependency: string | null }>();
  for (const s of approved) {
    const switches = [`adapter:${s.ats}`];
    let dependency: string | null = `ats:${s.ats}`;
    if (s.ats === "generic") {
      const host = s.applyUrl ? genericHost(s.applyUrl) : null;
      const adapter = host && hostedAdapter(host);
      if (adapter) switches.push(`adapter:${adapter}`);
      else if (host === ASHBY_APPLY_HOST) switches.push("adapter:ashby");
      else if (host !== null && isOracleHost(host)) switches.push("adapter:oracle");
      dependency = host === null ? null : genericDependency(host);
    }
    for (const sw of switches) switchNames.add(sw);
    if (dependency !== null) depNames.add(dependency);
    appDeps.set(s.applicationId, { switches, dependency });
  }

  const [facts, closedJobs, recentSubmissions, inProgressRows, breakerRows, switchPairs] =
    await Promise.all([
      readSetupFacts(db, candidateId, envText),
      readClosedJobIds(db, candidateId),
      db
        .select({ ats: applySubmission.ats, startedAt: applySubmission.startedAt })
        .from(applySubmission)
        .where(
          and(
            eq(applySubmission.candidateId, candidateId),
            sql`${applySubmission.startedAt} > ${since.toISOString()}`,
            countsForPacing,
          ),
        )
        .orderBy(applySubmission.startedAt),
      db
        .select({ ats: applySubmission.ats })
        .from(applySubmission)
        .where(
          and(
            eq(applySubmission.candidateId, candidateId),
            eq(applySubmission.status, "in_progress"),
          ),
        ),
      depNames.size > 0
        ? db
            .select({
              dependency: dependencyBreaker.dependency,
              status: dependencyBreaker.status,
              retryAt: dependencyBreaker.retryAt,
            })
            .from(dependencyBreaker)
            .where(
              and(
                eq(dependencyBreaker.candidateId, candidateId),
                inArray(dependencyBreaker.dependency, [...depNames]),
              ),
            )
        : Promise.resolve([]),
      Promise.all(
        [...switchNames].map(
          async (sub) => [sub, await isSubsystemOn(db, candidateId, sub)] as const,
        ),
      ),
    ]);

  const switchOn = new Map(switchPairs);
  const busyAts = new Set(inProgressRows.map((r) => r.ats));
  const lastByAts = new Map<string, Date>();
  for (const r of recentSubmissions) {
    const prev = lastByAts.get(r.ats);
    if (!prev || r.startedAt > prev) lastByAts.set(r.ats, r.startedAt);
  }
  const capFull = recentSubmissions.length >= dailyCap;
  const capRetryAt = capFull
    ? new Date(
        (recentSubmissions[recentSubmissions.length - dailyCap]?.startedAt ?? now).getTime() +
          DAY_MS,
      )
    : null;
  const openBreakers = new Map<string, Date | null>();
  for (const b of breakerRows) {
    if (b.status === "open" && b.retryAt && b.retryAt > now) {
      openBreakers.set(b.dependency, b.retryAt);
    }
  }

  for (const s of approved) {
    const reasons: AutoSubmitBlockerCode[] = [];
    let retryAt: Date | null = null;
    const setRetry = (at: Date | null) => {
      if (retryAt === null && at !== null) retryAt = at;
    };

    if (s.effectiveAt && s.effectiveAt > now) {
      addUnique(reasons, "undo_window_open");
      setRetry(s.effectiveAt);
    }
    if (closedJobs.has(s.jobId)) addUnique(reasons, "posting_closed");
    if (!facts.sendingUnpaused) addUnique(reasons, "sending_paused");
    if (!facts.sending) addUnique(reasons, "sending_off");
    if (facts.sending && !facts.browserReady) addUnique(reasons, "browser_not_ready");

    const meta = appDeps.get(s.applicationId);
    if (meta?.switches.some((sw) => switchOn.get(sw) === false)) {
      addUnique(reasons, "site_paused");
    }
    if (s.hasAccount && switchOn.get("account_create") === false) {
      addUnique(reasons, "account_create_paused");
    }
    if (meta?.dependency && openBreakers.has(meta.dependency)) {
      addUnique(reasons, "site_cooling_down");
      setRetry(openBreakers.get(meta.dependency) ?? null);
    }
    if (capFull) {
      addUnique(reasons, "daily_cap_reached");
      setRetry(capRetryAt);
    }
    if (busyAts.has(s.ats)) {
      addUnique(reasons, "site_busy");
    } else {
      const last = lastByAts.get(s.ats);
      if (last && now.getTime() - last.getTime() < minGapMs) {
        addUnique(reasons, "pacing_wait");
        setRetry(new Date(last.getTime() + minGapMs));
      }
    }

    if (reasons.length === 0) reasons.push("approved_queued");
    out.set(s.applicationId, {
      stage: "approved_waiting",
      reasons,
      retryAt,
      ...(reasons.includes("approved_queued") && s.effectiveAt
        ? { queuedApproval: { requestId: s.requestId, effectiveAt: s.effectiveAt } }
        : {}),
    });
  }
}

async function fillPendingBlockers(
  db: Db,
  candidateId: CandidateId,
  pending: PackageSnapshot[],
  out: Map<string, ApplicationBlocker>,
): Promise<void> {
  const appIds = pending.map((p) => p.applicationId);
  const appIdList = sql.join(
    appIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const aggregates = sql.join(
    appIds.map((id) => sql`${`application:${id}`}`),
    sql`, `,
  );
  const byHandCodes = sql.join(
    BY_HAND_OFFER_CODES.map((c) => sql`${c}`),
    sql`, `,
  );

  const [
    policyRow,
    profileSendOn,
    approvedTodayResult,
    declinedResult,
    sentBackResult,
    byHandResult,
    rewordedResult,
    sitesOn,
    siteTodayResult,
  ] = await Promise.all([
    db
      .select({ rules: approvalPolicySet.rules })
      .from(approvalPolicySet)
      .where(eq(approvalPolicySet.candidateId, candidateId))
      .orderBy(desc(approvalPolicySet.version))
      .limit(1),
    isSubsystemOn(db, candidateId, PROFILE_SEND_SWITCH),
    db.execute(sql`
        select count(*)::int as n
        from ${approvalDecision} d
        join approval_request r on r.id = d.request_id
        where d.candidate_id = ${candidateId}
          and r.kind = 'application_package'
          and d.decided_by = 'policy'
          and (d.decided_at at time zone 'UTC')::date = (northstar_gate_now() at time zone 'UTC')::date
          and not exists (select 1 from ${approvalUndo} u where u.decision_id = d.id)
      `) as unknown as Promise<{ rows: { n: number }[] }>,
    db.execute(sql`
        select distinct p.application_id as "applicationId"
        from (
          select request_id, candidate_id, application_id from application_package
          union all
          select request_id, candidate_id, application_id from generic_application_package
        ) p
        where p.candidate_id = ${candidateId}
          and p.application_id in (${appIdList})
          and (
            exists (
              select 1 from approval_decision d
              where d.request_id = p.request_id and d.candidate_id = p.candidate_id
                and (d.decision = 'rejected'
                  or exists (select 1 from approval_undo u where u.decision_id = d.id)))
            or exists (
              select 1 from approval_withdrawal w
              where w.request_id = p.request_id and w.candidate_id = p.candidate_id
                and w.withdrawn_by = 'user'))
      `) as unknown as Promise<{ rows: { applicationId: string }[] }>,
    db.execute(sql`
        select distinct s.application_id as "applicationId"
        from apply_handoff_done d
        join apply_handoff h on h.id = d.handoff_id
        join apply_submission s on s.id = h.submission_id
        where d.candidate_id = ${candidateId}
          and s.application_id in (${appIdList})
          and d.outcome in ('retry', 'retry_not_sent')
      `) as unknown as Promise<{ rows: { applicationId: string }[] }>,
    db.execute(sql`
        select distinct aggregate
        from domain_event
        where candidate_id = ${candidateId}
          and type = 'package.needs_human'
          and aggregate in (${aggregates})
          and jsonb_exists_any(payload->'reasons', array[${byHandCodes}]::text[])
      `) as unknown as Promise<{ rows: { aggregate: string }[] }>,
    db.execute(sql`
        select distinct a.id as "applicationId", t.pdf_sha256 as "sha256"
        from tailored_resume t
        join application a on a.job_id = t.job_id and a.candidate_id = t.candidate_id
        where t.candidate_id = ${candidateId}
          and a.id in (${appIdList})
          and jsonb_exists(t.resume, ${REWORDED_RESUME_KEY})
      `) as unknown as Promise<{ rows: { applicationId: string; sha256: string | null }[] }>,
    // ADR-0093: the job sites Paul switched on for the built-in rule (no row is off).
    Promise.all(
      PROFILE_RULE_SITES.map(async (site) =>
        (await isSubsystemOn(db, candidateId, profileSiteSwitch(site))) ? site : null,
      ),
    ).then((sites) => sites.filter((site): site is ProfileSite => site !== null)),
    // ADR-0095: the built-in rule's approvals today per job site, as the Gate counts them.
    db.execute(sql`
        select r.facts ->> 'site' as site, count(*)::int as n
        from ${approvalDecision} d
        join approval_request r on r.id = d.request_id
        where d.candidate_id = ${candidateId}
          and r.kind = 'application_package'
          and d.decided_by = 'policy'
          and d.rule_name = ${PROFILE_RULE_NAME}
          and (d.decided_at at time zone 'UTC')::date = (northstar_gate_now() at time zone 'UTC')::date
          and not exists (select 1 from ${approvalUndo} u where u.decision_id = d.id)
        group by r.facts ->> 'site'
      `) as unknown as Promise<{ rows: { site: string | null; n: number }[] }>,
  ]);

  const parsedPolicy = policyRow[0] ? parsePolicySet(policyRow[0].rules) : null;
  const rules = parsedPolicy?.ok ? parsedPolicy.value : [];
  const hasPackageRules = rules.some(isPackageRule);
  const approvedToday = Number(approvedTodayResult.rows[0]?.n ?? 0);
  const siteToday = new Map(siteTodayResult.rows.map((r) => [r.site, Number(r.n)]));
  const declinedSet = new Set(declinedResult.rows.map((r) => r.applicationId));
  const sentBackSet = new Set(sentBackResult.rows.map((r) => r.applicationId));
  const byHandSet = new Set(byHandResult.rows.map((r) => r.aggregate.slice("application:".length)));
  const rewordedSet = new Set(
    rewordedResult.rows
      .filter((r) => r.sha256 !== null)
      .map((r) => `${r.applicationId}:${r.sha256}`),
  );

  for (const s of pending) {
    const reasons: AutoSubmitBlockerCode[] = [];
    // Hard human-only gates checked before any policy rule:
    if (s.hasAccount || s.facts?.newAccount === true) addUnique(reasons, "account_step");
    if (s.hasOracle) addUnique(reasons, "oracle_signature");
    if (sentBackSet.has(s.applicationId)) addUnique(reasons, "sent_back_before");
    if (declinedSet.has(s.applicationId)) addUnique(reasons, "declined_before");
    if (byHandSet.has(s.applicationId)) addUnique(reasons, "by_hand_offered");
    if (s.edited) addUnique(reasons, "edited_by_you");
    if (s.resumeSha256 && rewordedSet.has(`${s.applicationId}:${s.resumeSha256}`)) {
      addUnique(reasons, "reworded_resume");
    }
    if (s.hasCoverLetter) addUnique(reasons, "cover_letter");
    if (s.hasExtraFiles) addUnique(reasons, "extra_files");

    if (s.facts === null) {
      addUnique(reasons, "facts_missing");
    } else {
      // Built-in "Your profile only" auto-send check (ADR-0050):
      const profileCheck = evaluateProfileRule(
        s.facts,
        approvedToday,
        sitesOn,
        siteToday.get(s.facts.site ?? null) ?? 0,
      );
      if (profileCheck.auto && !profileSendOn) {
        addUnique(reasons, "profile_send_paused");
      } else if (!profileCheck.auto && Array.isArray(profileCheck.why)) {
        const failed = profileCheck.why[0]?.failed ?? [];
        if (failed.includes("daily_limit") && !failed.includes("profile_only")) {
          addUnique(reasons, "auto_daily_limit");
        }
        // Built only from Paul's details, but its site isn't one he switched on (ADR-0093).
        if (failed.includes("site_not_admitted") && !failed.includes("profile_only")) {
          addUnique(reasons, "site_not_admitted");
        }
        // Its site reached the rule's daily limit there today (ADR-0095).
        if (failed.includes("site_daily_limit") && !failed.includes("profile_only")) {
          addUnique(reasons, "site_daily_limit");
        }
      }

      // User's own auto-send rule check (APPLY-004):
      if (!hasPackageRules) {
        if (s.facts.profileOnly !== true) {
          if (s.facts.adapter === "generic") addUnique(reasons, "new_site");
          else if (!s.facts.formSeenBefore) addUnique(reasons, "new_form");
          if (s.facts.answers.some((a) => a.source === "new")) addUnique(reasons, "new_answers");
          if (reasons.length === 0) addUnique(reasons, "auto_send_off");
        } else if (reasons.length === 0 && !profileSendOn) {
          addUnique(reasons, "profile_send_paused");
        }
      } else {
        const policyCheck = evaluatePolicies("application_package", s.facts, rules, approvedToday);
        if (!policyCheck.auto && Array.isArray(policyCheck.why)) {
          // Pick the closest rule (fewest failed conditions) so the user sees the most relevant blockers.
          const best = [...policyCheck.why].sort((a, b) => a.failed.length - b.failed.length)[0];
          for (const cond of best?.failed ?? []) {
            const mapped = conditionToCode(cond);
            if (mapped) addUnique(reasons, mapped);
          }
        }
      }
    }

    if (reasons.length === 0) {
      reasons.push(hasPackageRules ? "new_answers" : "auto_send_off");
    }
    out.set(s.applicationId, {
      stage: "needs_approval",
      reasons,
      retryAt: null,
      pendingSince: s.requestedAt,
    });
  }
}

function conditionToCode(cond: PolicyCondition): AutoSubmitBlockerCode | null {
  switch (cond) {
    case "new_account":
      return "account_step";
    case "adapter":
      return "new_site";
    case "form_seen_before":
      return "new_form";
    case "answers_reused":
      return "new_answers";
    case "fit":
      return "low_fit";
    case "free_text_length":
      return "answer_too_long";
    case "daily_limit":
      return "auto_daily_limit";
    case "profile_only":
      return "new_answers";
    case "site_not_admitted":
      return "site_not_admitted";
    case "site_daily_limit":
      return "site_daily_limit";
  }
}
