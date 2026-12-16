import type { Ats } from "@northstar/db";
import {
  brandedGreenhouseJob,
  greenhouseSourceOf,
  isGreenhouseEmbedSource,
  type PreparableSource,
} from "@northstar/domain";

// Which ATS a posting URL belongs to, and the ids its public API needs. Plain URL parsing: no
// request is made to decide this.
export type AtsTarget =
  | { ats: "greenhouse"; board: string; postingId: string }
  | { ats: "lever"; company: string; postingId: string }
  | { ats: "ashby"; org: string; postingId: string }
  | { ats: "workday"; host: string; tenant: string; site: string; path: string; postingId: string }
  // Read from the page, not an API (NS-115): detected so a pasted link and its board posting
  // share one ATS id (SRC-006).
  | { ats: "smartrecruiters"; company: string; postingId: string }
  | { ats: "workable"; account: string; postingId: string };

const SLUG = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

export function detectAts(raw: string): AtsTarget | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  const job = brandedGreenhouseJob(raw);
  if (job) return { ats: "greenhouse", ...job };
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split("/").filter(Boolean);

  // boards.greenhouse.io/<board>/jobs/<id> and job-boards.greenhouse.io/<board>/jobs/<id>
  if (host === "boards.greenhouse.io" || host === "job-boards.greenhouse.io") {
    const [board, jobs, id] = parts;
    if (board && jobs === "jobs" && id && SLUG.test(board) && /^\d+$/.test(id)) {
      return { ats: "greenhouse", board, postingId: id };
    }
    return null;
  }
  // jobs.lever.co/<company>/<uuid>[/apply]
  if (host === "jobs.lever.co" || host === "jobs.eu.lever.co") {
    const [company, id] = parts;
    if (company && id && SLUG.test(company) && /^[0-9a-f-]{36}$/i.test(id)) {
      return { ats: "lever", company, postingId: id.toLowerCase() };
    }
    return null;
  }
  // jobs.ashbyhq.com/<org>/<uuid>[/application]
  if (host === "jobs.ashbyhq.com") {
    const [org, id] = parts;
    if (org && id && SLUG.test(org) && /^[0-9a-f-]{36}$/i.test(id)) {
      return { ats: "ashby", org, postingId: id.toLowerCase() };
    }
    return null;
  }
  // jobs.smartrecruiters.com/<Company>/<numericId>[-title-slug]
  if (host === "jobs.smartrecruiters.com" || host === "careers.smartrecruiters.com") {
    const [company, idSlug] = parts;
    const id = /^(\d{1,20})(-|$)/.exec(idSlug ?? "")?.[1];
    if (company && id && SLUG.test(company) && parts.length === 2) {
      return { ats: "smartrecruiters", company, postingId: id };
    }
    return null;
  }
  // apply.workable.com/<account>/j/<SHORTCODE>[/apply]
  if (host === "apply.workable.com") {
    const [account, j, code] = parts;
    if (account && j === "j" && code && SLUG.test(account) && /^[A-Za-z0-9]{1,40}$/.test(code)) {
      // Scoped by account in lower case, exactly as the board listing does (boards/list.ts).
      return { ats: "workable", account, postingId: `${account.toLowerCase()}/${code}` };
    }
    return null;
  }
  // <tenant>.wd<N>.myworkdayjobs.com/[<locale>/]<site>/job/<location>/<title>_<reqId>
  const wd = /^([a-z0-9-]+)\.wd\d+\.myworkdayjobs\.com$/.exec(host);
  if (wd?.[1]) {
    // An external Apply link can append /apply to the actual posting.
    // Keep the requisition as the identity instead of merging every
    // application at one tenant under a common "apply" ID.
    if (parts.at(-1)?.toLowerCase() === "apply") parts.pop();
    const start = /^[a-z]{2}-[A-Z]{2}$/.test(parts[0] ?? "") ? 1 : 0;
    const site = parts[start];
    const jobAt = parts.indexOf("job", start + 1);
    const last = parts.at(-1) ?? "";
    if (site && SLUG.test(site) && jobAt === start + 1 && parts.length > jobAt + 1) {
      return {
        ats: "workday",
        host,
        tenant: wd[1],
        site,
        path: parts.slice(jobAt).join("/"),
        // Requisition ids are only unique within one company: scope them by tenant, or two
        // companies' R-00123 would be taken for the same posting (SRC-006).
        postingId: `${wd[1]}/${last.split("_").at(-1) ?? last}`,
      };
    }
  }
  return null;
}

export const atsOf = (t: AtsTarget): Ats => t.ats;

// The worker and `jobs form` must read questions for the same posting as the package.
// Ordinary untyped links can still supply a form. A conflicting corporate posting
// must never fall back to another board on the merged job.
export function greenhouseFormTarget(
  sources: readonly PreparableSource[],
): { board: string; postingId: string } | null {
  const chosen = greenhouseSourceOf(sources);
  if (!chosen && sources.some(isGreenhouseEmbedSource)) return null;
  for (const source of chosen ? [chosen] : sources) {
    const target = detectAts(source.url);
    if (target?.ats === "greenhouse" && (!chosen || target.postingId === chosen.postingId))
      return { board: target.board, postingId: target.postingId };
  }
  return null;
}
