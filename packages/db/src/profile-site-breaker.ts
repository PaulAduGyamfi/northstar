import {
  type CandidateId,
  isProfileSite,
  PROFILE_RULE_NAME,
  profileSiteSwitch,
  type SiteAttempt,
  shouldTripSite,
} from "@northstar/domain";
import { sql } from "drizzle-orm";
import type { Db } from "./db.js";
import { currentState, setKillSwitch } from "./kill-switch-write.js";

// The per-site breaker for the built-in "Your profile only" rule (NS-572, ADR-0093 item 5). Run
// after a submission's needs_human ending is recorded (`recordNeedsHuman`): when the ending was a
// send the rule approved, it reads that job site's newest rule-approved attempts and, after
// `PROFILE_SITE_TRIP_AFTER` unverified sends in a row, switches the site off for the rule, as
// `system`. Paul turns it back on himself; nothing here ever turns a site on.

export type SiteBreakerAnswer = "not_rule" | "ok" | "tripped" | "already_off";

// How many of the site's newest attempts are read: enough to skip stops before a press.
const ATTEMPTS_READ = 20;

export async function checkProfileSiteBreaker(
  db: Db,
  candidateId: CandidateId,
  submissionId: string,
): Promise<SiteBreakerAnswer> {
  // The submission's own decision, and its site from the Gate's stored facts (NS-552), never a
  // caller's word. Paul's approvals and his saved rules' are never the breaker's.
  const decided = (await db.execute(sql`
    select r.facts ->> 'site' as site
    from apply_submission s
    join approval_decision d on d.id = s.decision_id and d.candidate_id = s.candidate_id
    join approval_request r on r.id = d.request_id and r.candidate_id = d.candidate_id
    where s.id = ${submissionId}
      and s.candidate_id = ${candidateId}
      and d.decided_by = 'policy'
      and d.rule_name = ${PROFILE_RULE_NAME}
  `)) as unknown as { rows: { site: string | null }[] };
  const site = decided.rows[0]?.site ?? null;
  if (site === null || !isProfileSite(site)) return "not_rule";

  const subsystem = profileSiteSwitch(site);
  // The site's newest rule-approved attempts since Paul last turned the site on, newest first:
  // status, reason, whether submit was pressed (or may have been), and the handoff's outcome. Codes
  // and booleans only. Sends from before his newest "on" never count again: turning a site back on
  // starts its run over (both times are the database's now() outside tests).
  const attempts = (await db.execute(sql`
    select s.status, s.reason,
      exists (select 1 from apply_submission_press p where p.submission_id = s.id) as pressed,
      (select hd.outcome from apply_handoff h
         join apply_handoff_done hd on hd.handoff_id = h.id
         where h.submission_id = s.id) as "handoffOutcome"
    from apply_submission s
    join approval_decision d on d.id = s.decision_id and d.candidate_id = s.candidate_id
    join approval_request r on r.id = d.request_id and r.candidate_id = d.candidate_id
    where s.candidate_id = ${candidateId}
      and d.decided_by = 'policy'
      and d.rule_name = ${PROFILE_RULE_NAME}
      and r.facts ->> 'site' = ${site}
      and s.started_at > coalesce(
        (select max(ks.set_at) from kill_switch ks
          where ks.candidate_id = ${candidateId} and ks.subsystem = ${subsystem} and ks.enabled),
        '-infinity'::timestamptz)
    order by s.started_at desc, s.id desc
    limit ${ATTEMPTS_READ}
  `)) as unknown as { rows: SiteAttempt[] };
  if (!shouldTripSite(attempts.rows)) return "ok";

  if (!(await currentState(db, candidateId, subsystem))) return "already_off";
  const set = await setKillSwitch(db, {
    candidateId,
    subsystem,
    enabled: false,
    actor: "system",
    reason: "Paused after 2 unverified sends in a row",
  });
  if (!set.ok) throw new Error(`site breaker: ${set.error.kind}`);
  return set.changed ? "tripped" : "already_off";
}
