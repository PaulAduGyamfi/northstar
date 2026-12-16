import { workdayApplication } from "./account-tenant.js";
import { byHandSite } from "./by-hand-site.js";
import { genericHost } from "./generic-package.js";
import { hostedApplyUrlOf, hostedFormHost } from "./hosted-form.js";
import { oracleTenantOf } from "./oracle-tenant.js";

// Whether Northstar can build an application package from a job's sources, and how (NS-380,
// #794 item 3). Plain code, no I/O. The queueing rule asks it before a job uses up a day's slot,
// and the package step decides through it too, so the two can never disagree.

// A job source as the readers give it: its ATS (null when none), its URL and the ATS's own posting
// id (null when none).
export type PreparableSource = { ats: string | null; url: string; postingId: string | null };

// `greenhouse`: a Greenhouse source with a posting id, the one ATS whose form Northstar reads.
// `by_hand` (NS-393): no source has an ATS, and one source is on a site Paul applies to himself
// (`byHandSite`): Northstar prepares the resume and answers and never opens the site.
// `generic`: no source has an ATS (a deterministic adapter's host is never the general filler's,
// ADR-0034), and one source's URL is a page the general filler may ever open (`genericHost`),
// never a by-hand site's; or (NS-401) every ATS source is Ashby, whose posting's own application
// page the filler reads with Ashby's reader. Typed Lever and Workable sources must agree on one
// hosted application. Workday also has its own account-aware path.
// `oracle` (NS-391 slice 4b): no source has an ATS, and one source is an Oracle Recruiting Cloud
// posting (`oracleTenantOf`). Its package is built from Paul's stored data alone, since nothing on
// the site is read before he approves (its email step's Next sends a real email).
export type PreparableKind = "greenhouse" | "by_hand" | "oracle" | "generic";

// The Greenhouse source the package goes through: the first with a posting id, oldest first.
export function greenhouseSourceOf<S extends PreparableSource>(sources: readonly S[]): S | null {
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

// The Oracle posting Northstar applies through (NS-391 slice 4): only for a job none of whose
// sources has an ATS (a job site's own host is never this path's), the first source
// `oracleTenantOf` reads, as it was saved. Null for any other job.
export function oracleApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  if (sources.length === 0 || sources.some((s) => s.ats !== null)) return null;
  return sources.find((s) => oracleTenantOf(s.url) !== null)?.url ?? null;
}

// Choose a verified hosted or Workday application when available. Otherwise allow a page only
// for a job none of whose sources has an ATS and
// none on a by-hand site (Northstar never opens one, NS-393), the first source URL it may ever
// open. Null for any other job.
export function genericApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  // Ashby has no package step of its own: its application page goes to the general filler, which
  // reads it with Ashby's own reader (NS-373, NS-401).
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
  // An Oracle posting has its own producer and is never opened before approval (NS-391 slice 4b).
  if (oracleApplyUrlOf(sources) !== null) return null;
  // A plain link on Ashby's shared host (a feed or HN item stores no ATS) is no page of its own:
  // only an Ashby source's posting is (above), so To approve's host always names the posting.
  return (
    sources.find((s) => {
      const host = genericHost(s.url);
      return host !== null && host !== ASHBY_HOST && !hostedFormHost(host);
    })?.url ?? null
  );
}

// Null for a job no package can be built for: an ATS without a usable posting page, a Greenhouse source without its posting id, or a page
// the filler may not open. Greenhouse wins over another ATS on the same job, as the package step
// picks its Greenhouse source.
// `mayOpen` (the queue's, from `termsFor`, which lives in packages/sources) leaves out a generic page
// on a site whose terms forbid automated use: the general filler would refuse it, so the job would
// use a day's slot and then stop. Without it, only `genericHost` decides, as the package step does.
export function preparableKind(
  sources: readonly PreparableSource[],
  options: { mayOpen?: (url: string) => boolean } = {},
): PreparableKind | null {
  if (greenhouseSourceOf(sources) !== null) return "greenhouse";
  // Never opened, so `mayOpen` doesn't apply: Paul opens it himself.
  if (byHandUrlOf(sources) !== null) return "by_hand";
  // Nothing is opened before approval, but the submission opens the site afterwards: a page whose
  // terms forbid automated use would use a day's slot and then stop, as for the general filler.
  const oracle = oracleApplyUrlOf(sources);
  if (oracle !== null) return (options.mayOpen?.(oracle) ?? true) ? "oracle" : null;
  const page = genericApplyUrlOf(sources);
  if (page !== null && (options.mayOpen?.(page) ?? true)) return "generic";
  return null;
}
