import { byHandSite } from "./by-hand-site.js";
import { genericHost } from "./generic-package.js";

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
// never a by-hand site's.
export type PreparableKind = "greenhouse" | "by_hand" | "generic";

// The Greenhouse source the package goes through: the first with a posting id, oldest first.
export function greenhouseSourceOf<S extends PreparableSource>(sources: readonly S[]): S | null {
  return sources.find((s) => s.ats === "greenhouse" && Boolean(s.postingId)) ?? null;
}

// The by-hand site's posting Paul applies through (NS-393): only for a job none of whose sources
// has an ATS, the first source on a site `byHandSite` names. Null for any other job.
export function byHandUrlOf(sources: readonly PreparableSource[]): string | null {
  if (sources.length === 0 || sources.some((s) => s.ats !== null)) return null;
  return sources.find((s) => byHandSite(s.url) !== null)?.url ?? null;
}

// The page the general filler would open: only for a job none of whose sources has an ATS and
// none on a by-hand site (Northstar never opens one, NS-393), the first source URL it may ever
// open. Null for any other job.
export function genericApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  if (sources.length === 0 || sources.some((s) => s.ats !== null)) return null;
  if (byHandUrlOf(sources) !== null) return null;
  return sources.find((s) => genericHost(s.url) !== null)?.url ?? null;
}

// Null for a job no package can be built for: an ATS without a package step (Lever, Ashby,
// SmartRecruiters, Workable, Workday), a Greenhouse source without its posting id, or a page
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
  const page = genericApplyUrlOf(sources);
  if (page !== null && (options.mayOpen?.(page) ?? true)) return "generic";
  return null;
}
