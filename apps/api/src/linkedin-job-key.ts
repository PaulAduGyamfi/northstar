import { employerJobUrl } from "@northstar/domain";
import { avatureId, canonicalUrl, detectAts, nameKey } from "@northstar/sources";

// A saved company link may be a tracked version of an existing board job.
// Compare only validated destinations. Keep the route on client-rendered sites
// and the employer scope on ATSes with multiple domains or URL spellings.
export function employerPostingKey(raw: string): string | null {
  const url = employerJobUrl(raw);
  if (!url) return null;
  const parsed = new URL(url);
  if (parsed.hash) return canonicalUrl(url) + parsed.hash;
  const avature = avatureId(parsed);
  if (avature) return `avature:${parsed.origin}:${avature}`;
  const target = detectAts(url);
  if (!target) return canonicalUrl(url);
  let scope: string;
  switch (target.ats) {
    case "greenhouse":
      scope = target.board;
      break;
    case "ashby":
      scope = target.org;
      break;
    case "smartrecruiters":
    case "lever":
      scope = target.company;
      break;
    case "workable":
      scope = target.account;
      break;
    case "workday":
      scope = target.tenant;
      break;
  }
  return `${target.ats}:${scope.toLowerCase()}:${target.postingId}`;
}

type Role = { title: string | null; company: string | null };

// Keep language names like C++, C# and C distinct. Reuse the same employer
// name normalization as Gmail's board match, including legal suffixes.
const title = (s: string | null) =>
  nameKey(s?.replaceAll("+", " plus ").replaceAll("#", " sharp ") ?? null);
const company = (s: string | null) => nameKey(s).replaceAll(" ", "");

export function sameRole(a: Role, b: Role): boolean {
  const role = title(a.title);
  const employer = company(a.company);
  return !!role && !!employer && role === title(b.title) && employer === company(b.company);
}
