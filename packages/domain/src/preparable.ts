import { workdayApplication } from "./account-tenant.js";
import { byHandSite } from "./by-hand-site.js";
import { genericHost, hostedAdapter } from "./generic-package.js";
import {
  brandedGreenhouseJob,
  embeddedGreenhouseJob,
  greenhouseBoardUrl,
  isBrandedGreenhouseSource,
  isGreenhouseBoardSource,
} from "./greenhouse-careers.js";
import { hostedApplyUrlOf, hostedFormHost, hostedPostingPath } from "./hosted-form.js";
import { isOracleCareersHost, oraclePostingUrl } from "./oracle-tenant.js";

// Whether Northstar can build an application package from a job's sources, and how (NS-380,
// #794 item 3). Plain code, no I/O. The queueing rule asks it before a job uses up a day's slot,
// and the package step decides through it too, so the two can never disagree.

// A job source as the readers give it: its ATS (null when none), its URL and the ATS's own posting
// id (null when none).
export type PreparableSource = { ats: string | null; url: string; postingId: string | null };

// `greenhouse`: a Greenhouse source with a posting id, the one ATS whose form Northstar reads.
// `by_hand` (NS-393): no source has an ATS, and one source is on a site Paul applies to himself
// (`byHandSite`): Northstar prepares the resume and answers and never opens the site.
// Since NS-477 also a Copilot job (`copilotUrlOf`): one whose page isn't a headless send site.
// `generic`: no source has an ATS (a deterministic adapter's host is never the general filler's,
// ADR-0034), and one source's URL is a page the general filler may ever open (`genericHost`),
// never a by-hand site's; or (NS-401) every ATS source is Ashby, whose posting's own application
// page the filler reads with Ashby's reader. Typed Lever and Workable sources must agree on one
// hosted application. Workday also has its own account-aware path.
// `oracle` (NS-391 slice 4b): no source has an ATS, and one source is an Oracle Recruiting Cloud
// posting (`oracleTenantOf`). Its package is built from Paul's stored data alone, since nothing on
// the site is read before he approves (its email step's Next sends a real email).
export type PreparableKind = "greenhouse" | "by_hand" | "oracle" | "generic";

export function isGreenhouseEmbedSource(source: PreparableSource): boolean {
  return isBrandedGreenhouseSource(source.url) || embeddedGreenhouseJob(source.url) !== null;
}

// The worker and package producer must use the same board and posting.
export function greenhouseSourceOf(sources: readonly PreparableSource[]): PreparableSource | null {
  // Previously saved corporate links can predate ATS detection.
  let canonical: PreparableSource | null = null;
  let otherBoard = false;
  for (const s of sources) {
    const job = brandedGreenhouseJob(s.url) ?? embeddedGreenhouseJob(s.url);
    if (!job) {
      if (isBrandedGreenhouseSource(s.url)) return null;
      if (s.ats !== null || isGreenhouseBoardSource(s.url) || isOracleSource(s)) otherBoard = true;
      continue;
    }
    if (
      (s.ats !== null && s.ats !== "greenhouse") ||
      (s.postingId !== null && s.postingId !== job.postingId)
    )
      return null;
    const url = greenhouseBoardUrl(job);
    if (canonical && canonical.url !== url) return null;
    canonical = { ats: "greenhouse", postingId: job.postingId, url };
  }
  // Never pair an embedded job with another board's questions after a merge.
  if (canonical) return otherBoard ? null : canonical;
  return sources.find((s) => s.ats === "greenhouse" && Boolean(s.postingId)) ?? null;
}

export const ASHBY_HOST = "jobs.ashbyhq.com";
// An Ashby posting id is a UUID, lowercased as detectAts keeps it.
const ASHBY_POSTING = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// An Ashby organisation's name in its board's path: plain characters only.
const ASHBY_ORG = /^[A-Za-z0-9._-]{1,100}$/;

// The application page of one Ashby posting (NS-401): `https://jobs.ashbyhq.com/<org>/<id>/
// application`, built only from an Ashby source whose own URL is that posting on Ashby's host
// (`<org>/<id>`, with or without `/application`) and whose posting id is the one in it. Null for any
// other source. Ashby's host is shared by every company, so the page is only ever this posting's.
export function ashbyApplyUrlOf(source: PreparableSource): string | null {
  if (source.ats !== "ashby" || source.postingId === null) return null;
  if (!ASHBY_POSTING.test(source.postingId)) return null;
  let parsed: URL;
  try {
    parsed = new URL(source.url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.hostname !== ASHBY_HOST) {
    return null;
  }
  if (parsed.username !== "" || parsed.password !== "") return null;
  const parts = parsed.pathname.split("/").filter((p) => p !== "");
  const [org, id, rest, ...more] = parts;
  if (org === undefined || id === undefined || more.length > 0) return null;
  if (rest !== undefined && rest !== "application") return null;
  if (!ASHBY_ORG.test(org) || id.toLowerCase() !== source.postingId) return null;
  return `https://${ASHBY_HOST}/${org}/${source.postingId}/application`;
}

// The Ashby page the general filler would open (NS-401): only for a job whose every ATS source is
// Ashby and names the same one application page. Null for any other job: dedupe can merge a copy
// of a posting from another company's Ashby board, and To approve shows only Ashby's shared host,
// so two pages (or one source Northstar can't read as a posting) mean Paul applies by his own pick.
export function ashbyPageOf(sources: readonly PreparableSource[]): string | null {
  const withAts = sources.filter((s) => s.ats !== null);
  if (withAts.length === 0 || withAts.some((s) => s.ats !== "ashby")) return null;
  const pages = new Set(withAts.map((s) => ashbyApplyUrlOf(s)));
  if (pages.size !== 1) return null;
  const [page] = pages;
  return page ?? null;
}

// The by-hand site's posting Paul applies through (NS-393): only for a job none of whose sources
// has an ATS, the first source on a site `byHandSite` names. Null for any other job.
export function byHandUrlOf(sources: readonly PreparableSource[]): string | null {
  if (sources.length === 0 || sources.some((s) => s.ats !== null)) return null;
  return sources.find((s) => byHandSite(s.url) !== null)?.url ?? null;
}

export function isOracleSource(source: PreparableSource): boolean {
  try {
    return isOracleCareersHost(new URL(source.url).hostname);
  } catch {
    return false;
  }
}

// Merged sources can include a careers page. Every Oracle source must name
// the very same employer, site and job before it can be signed for.
export function oracleApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  let target: string | null = null;
  for (const source of sources) {
    if (isGreenhouseEmbedSource(source)) return null;
    if (source.ats !== null) return null;
    if (!isOracleSource(source)) continue;
    const posting = oraclePostingUrl(source.url);
    if (!posting || (target && target !== posting)) return null;
    if (source.postingId !== null && posting.split("/").at(-1) !== source.postingId) return null;
    target = posting;
  }
  return target;
}

// Choose a verified hosted or Workday application when available. Otherwise allow a page only
// for a job none of whose sources has an ATS and
// none on a by-hand site (Northstar never opens one, NS-393), the first source URL it may ever
// open. Null for any other job.
export function genericApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  // Ashby has no package step of its own: its application page goes to the general filler, which
  // reads it with Ashby's own reader (NS-373, NS-401).
  if (sources.some(isGreenhouseEmbedSource)) return null;
  const ashby = ashbyPageOf(sources);
  if (ashby !== null) return ashby;
  const hosted = hostedApplyUrlOf(sources);
  if (hosted !== null) return hosted;
  const workday = sources.filter((s) => s.ats === "workday");
  if (workday.length && sources.every((s) => s.ats === null || s.ats === "workday")) {
    const pages = new Set(workday.map((s) => workdayApplication(s.url)));
    return pages.size === 1 ? ([...pages][0] ?? null) : null;
  }
  if (sources.length === 0 || sources.some((s) => s.ats !== null)) return null;
  if (byHandUrlOf(sources) !== null) return null;
  // Even an ambiguous Oracle target may never fall back to a generic package.
  if (sources.some(isOracleSource)) return null;
  // A plain link on Ashby's shared host (a feed or HN item stores no ATS) is no page of its own:
  // only an Ashby source's posting is (above), so To approve's host always names the posting.
  return (
    sources.find((s) => {
      const host = genericHost(s.url);
      return host !== null && host !== ASHBY_HOST && !hostedFormHost(host);
    })?.url ?? null
  );
}

// Headless sending is frozen to the job sites where a receipt can be proven (NS-477, #1198,
// ADR-0078): Greenhouse (its own deterministic path), Ashby, Lever and SmartRecruiters (no headless
// path yet). Every other site's job goes to the extension Copilot: Northstar prepares the resume
// and answers, the extension fills the form by label, and Paul presses Submit. The other sites'
// code stays, gated by this rule, never deleted.
let headlessFrozen = true;

// Whether the freeze holds: always, but inside a test of the frozen sites' kept code.
export function headlessSendFrozen(): boolean {
  return headlessFrozen;
}

// Tests of the frozen sites' kept code only (the general filler's and Oracle's end-to-end tests):
// lifts the freeze until the returned function puts it back. No product code calls it
// (`preparable-boundary.test.ts`).
export function liftHeadlessFreezeForTests(): () => void {
  headlessFrozen = false;
  return () => {
    headlessFrozen = true;
  };
}

// Whether the general filler may send an application on this page with no one at the screen: Ashby's
// own host, or a hosted Lever posting. Any other page is the Copilot's while the freeze holds.
export function headlessSendSite(applyUrl: string): boolean {
  if (!headlessSendFrozen()) return true;
  const host = genericHost(applyUrl)?.replace(/\.+$/, "") ?? null;
  if (host === null) return false;
  return host === ASHBY_HOST || hostedAdapter(host) === "lever";
}

// SmartRecruiters' posting pages, as detectAts reads them (packages/sources).
const SMARTRECRUITERS_HOSTS = new Set(["jobs.smartrecruiters.com", "careers.smartrecruiters.com"]);
// A company's name in a SmartRecruiters posting's path: plain characters only.
const SMARTRECRUITERS_COMPANY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

// The posting page of one SmartRecruiters source (NS-488): `https://jobs.smartrecruiters.com/
// <Company>/<id>`, built only from a SmartRecruiters source whose own URL is that posting
// (`<Company>/<id>[-slug]`) and whose posting id is the one in it. Null for any other source.
export function smartRecruitersPostingOf(source: PreparableSource): string | null {
  if (source.ats !== "smartrecruiters" || source.postingId === null) return null;
  let parsed: URL;
  try {
    parsed = new URL(source.url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.port !== "") return null;
  // An exact host: a trailing-dot spelling isn't one the board read stores, so it reads as no page.
  if (!SMARTRECRUITERS_HOSTS.has(parsed.hostname)) return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  const parts = parsed.pathname.split("/").filter((p) => p !== "");
  const [company, idSlug, ...more] = parts;
  if (company === undefined || idSlug === undefined || more.length > 0) return null;
  const id = /^(\d{1,20})(-|$)/.exec(idSlug)?.[1];
  if (!SMARTRECRUITERS_COMPANY.test(company) || id !== source.postingId) return null;
  return `https://jobs.smartrecruiters.com/${company}/${id}`;
}

// The SmartRecruiters posting Paul applies on himself (NS-488): only for a job whose every ATS
// source is SmartRecruiters and names the same posting, as `ashbyPageOf` for Ashby. SmartRecruiters
// has no headless path (its one-click flow shows a bot check, ADR-0003, ADR-0078), so this page is
// only ever a Copilot one.
export function smartRecruitersPageOf(sources: readonly PreparableSource[]): string | null {
  const withAts = sources.filter((s) => s.ats !== null);
  if (withAts.length === 0 || withAts.some((s) => s.ats !== "smartrecruiters")) return null;
  const pages = new Set(withAts.map((s) => smartRecruitersPostingOf(s)));
  if (pages.size !== 1) return null;
  const [page] = pages;
  return page ?? null;
}

// The page a job would have been sent on headless (its Oracle posting, else the general filler's
// page) when that page isn't a headless send site: Paul opens it and presses Submit himself, and
// the extension fills it where `copilotFillAt` allows. Since NS-488 also a SmartRecruiters posting
// while the freeze holds. Null for any other job, and for a Greenhouse job, which keeps its path.
export function copilotUrlOf(sources: readonly PreparableSource[]): string | null {
  if (greenhouseSourceOf(sources) !== null) return null;
  const page = oracleApplyUrlOf(sources) ?? genericApplyUrlOf(sources);
  if (page !== null) return headlessSendSite(page) ? null : page;
  // With the freeze lifted (tests of the kept headless code), SmartRecruiters still has no path.
  return headlessSendFrozen() ? smartRecruitersPageOf(sources) : null;
}

// Where the extension may fill a Copilot page (NS-477, as ADR-0051's `fillAt`): the page's host
// and, on a host many employers share (Workable's), the posting's own path. Null when the page
// isn't one genericHost accepts, or a shared host's posting can't be read. Null on
// SmartRecruiters (NS-488, Paul's pick on 2026-12-17): its form is on a separate one-click page
// whose address was never recorded, so no path can hold the fill to one posting yet.
export function copilotFillAt(url: string): { host: string; pathPrefix: string } | null {
  const host = genericHost(url)?.replace(/\.+$/, "") ?? null;
  if (host === null) return null;
  if (host === "smartrecruiters.com" || host.endsWith(".smartrecruiters.com")) return null;
  if (hostedAdapter(host) === null) return { host, pathPrefix: "" };
  const path = hostedPostingPath(url);
  return path === null ? null : { host, pathPrefix: path };
}

// The page Paul applies on himself: a by-hand site's posting (NS-393), else a Copilot page.
export function handApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  return byHandUrlOf(sources) ?? copilotUrlOf(sources);
}

// Null for a job no package can be built for: an ATS without a usable posting page, a Greenhouse source without its posting id, or a page
// the filler may not open. Greenhouse wins over another ATS on the same job, as the package step
// picks its Greenhouse source.
// `mayOpen` (the queue's, from `termsFor`, which lives in packages/sources) leaves out a generic page
// on a site whose terms forbid automated use: the general filler would refuse it, so the job would
// use a day's slot and then stop. Without it, only `genericHost` decides, as the package step does.
// `allowsVisit` (the caller's terms check alone) decides a Copilot page (NS-477): Northstar's browser
// never opens it, so `mayOpen`'s account-wall and Google-reads checks don't apply, but a site whose
// terms forbid automated use never gets the extension's fill either. Without it, `mayOpen` decides.
export function preparableKind(
  sources: readonly PreparableSource[],
  options: { mayOpen?: (url: string) => boolean; allowsVisit?: (url: string) => boolean } = {},
): PreparableKind | null {
  if (greenhouseSourceOf(sources) !== null) return "greenhouse";
  // Never opened, so `mayOpen` doesn't apply: Paul opens it himself.
  if (byHandUrlOf(sources) !== null) return "by_hand";
  const copilot = copilotUrlOf(sources);
  if (copilot !== null) {
    const allowed = options.allowsVisit ?? options.mayOpen;
    return (allowed?.(copilot) ?? true) ? "by_hand" : null;
  }
  // Nothing is opened before approval, but the submission opens the site afterwards: a page whose
  // terms forbid automated use would use a day's slot and then stop, as for the general filler.
  const oracle = oracleApplyUrlOf(sources);
  if (oracle !== null) return (options.mayOpen?.(oracle) ?? true) ? "oracle" : null;
  const page = genericApplyUrlOf(sources);
  if (page !== null && (options.mayOpen?.(page) ?? true)) return "generic";
  return null;
}
