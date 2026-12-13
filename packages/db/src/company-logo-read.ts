import type { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { isSharedDomain, normalizeDomain, PUBLIC_SUFFIXES } from "./company-domain-write.js";
import type { Db } from "./db.js";
import { inSpan } from "./resilience-event.js";

// Read-only lookup of candidate web domains for a company's logo, in priority order:
// 1. Verified domains in `company_domain` (Paul's own entries)
// 2. Authenticated suggestions in `company_domain_suggestion`
// 3. The company's own host from its saved job URLs (excluding shared ATS/job-board hosts)
// 4. Clean fallback domain(s) derived from the company's name when no stored domain exists.
// Used only for fetching public company logos; never treated as a verified email domain.

const JOB_BOARD_HOSTS = new Set([
  "linkedin.com",
  "indeed.com",
  "glassdoor.com",
  "wellfound.com",
  "angel.co",
  "ycombinator.com",
  "workatastartup.com",
  "ziprecruiter.com",
  "monster.com",
  "dice.com",
  "builtin.com",
  "simplyhired.com",
  "weworkremotely.com",
  "remoteok.com",
  "otta.com",
  "welcome.tt",
  "welcometothejungle.com",
  "jobright.ai",
  "simplify.jobs",
  "levels.fyi",
  "hired.com",
  "dice.com",
  "careerbuilder.com",
  "snagajob.com",
  "flexjobs.com",
  "remotive.com",
  "himalayas.app",
  "workingnomads.com",
  "authenticjobs.com",
  "nodesk.co",
  "github.com",
  "notion.site",
  "airtable.com",
  "typeform.com",
  "docs.google.com",
  "forms.gle",
  "example.com",
  "example.org",
  "example.net",
]);

const CAREER_SUBDOMAINS = new Set([
  "www",
  "careers",
  "career",
  "jobs",
  "job",
  "apply",
  "work",
  "join",
  "talent",
  "recruiting",
  "recruit",
  "hire",
  "hiring",
  "boards",
  "app",
  "us",
  "eu",
  "uk",
  "global",
]);

const LEGAL_SUFFIXES =
  /\b(incorporated|inc|llc|l\.l\.c|corp|corporation|ltd|limited|co|company|plc|gmbh|sarl|s\.a|bv|b\.v|ag|pty|group|holdings|technologies|technology|software|systems|solutions|labs|studio|studios)\b\.?/gi;

const MAX_DOMAINS = 4;

function isJobBoardHost(host: string): boolean {
  for (const board of JOB_BOARD_HOSTS) {
    if (host === board || host.endsWith(`.${board}`)) return true;
  }
  return false;
}

// Strips leading career/www subdomains to reach the company's own registrable domain while keeping
// multi-label public suffixes like `co.uk` intact.
export function registrableDomain(host: string): string | null {
  const clean = normalizeDomain(host);
  if (!clean) return null;
  if (isSharedDomain(clean) || isJobBoardHost(clean)) return null;
  const parts = clean.split(".");
  if (parts.length <= 2) return clean;
  const lastTwo = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
  const minParts = PUBLIC_SUFFIXES.has(lastTwo) ? 3 : 2;
  if (parts.length <= minParts) return clean;
  let start = 0;
  while (parts.length - start > minParts && CAREER_SUBDOMAINS.has(parts[start] ?? "")) {
    start += 1;
  }
  // If deep subdomain remains (e.g. `foo.bar.acme.com`), take the root registrable domain.
  const root = parts.slice(Math.max(start, parts.length - minParts)).join(".");
  if (isSharedDomain(root) || isJobBoardHost(root)) return null;
  return normalizeDomain(root);
}

export function extractOwnDomainFromUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return registrableDomain(parsed.hostname);
  } catch {
    return null;
  }
}

export function inferDomainsFromName(companyName: string): string[] {
  const trimmed = companyName.trim();
  if (!trimmed) return [];
  // If the name itself already looks like a domain (e.g. "vercel.com", "linear.app"), use it first.
  const direct = normalizeDomain(trimmed);
  if (direct && !isSharedDomain(direct) && !isJobBoardHost(direct)) return [direct];

  const out: string[] = [];
  const add = (candidate: string) => {
    const d = normalizeDomain(candidate);
    if (d && !isSharedDomain(d) && !isJobBoardHost(d) && !out.includes(d)) out.push(d);
  };

  // Strip parentheticals like "(US)" or "(formerly X)" and legal suffixes.
  const noParens = trimmed.replace(/\([^)]*\)/g, " ");
  const stripped = noParens
    .replace(LEGAL_SUFFIXES, " ")
    .replace(/[^a-zA-Z0-9\s-]/g, " ")
    .trim();
  const compact = stripped.replace(/[\s-]+/g, "").toLowerCase();
  const words = stripped
    .split(/\s+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);

  if (words.length >= 2 && (words.at(-1) === "ai" || words.at(-1) === "io")) {
    const tld = words.at(-1) as string;
    const base = words.slice(0, -1).join("");
    if (base.length >= 2) {
      add(`${base}.${tld}`);
      add(`${base}.com`);
    }
  }
  if (compact.length >= 2 && compact.length <= 40) {
    add(`${compact}.com`);
  }
  return out.slice(0, 2);
}

export async function readCompanyLogoDomains(
  db: Db,
  candidateId: CandidateId,
  companyName: string,
): Promise<string[]> {
  const trimmed = companyName.trim();
  if (!trimmed || trimmed.length > 200) return [];
  return inSpan("db.company.logo_domains", {}, async () => {
    const out: string[] = [];
    const add = (domain: string | null) => {
      if (!domain || out.length >= MAX_DOMAINS) return;
      const clean = normalizeDomain(domain);
      if (clean && !isSharedDomain(clean) && !isJobBoardHost(clean) && !out.includes(clean)) {
        out.push(clean);
      }
    };

    // 1. Verified company_domain rows (latest action = 'add') for matching company name.
    const verified = (await db.execute(sql`
      select distinct on (d.domain) d.domain, d.action
      from company_domain d
      join company c on c.id = d.company_id and c.candidate_id = d.candidate_id
      where d.candidate_id = ${candidateId}
        and lower(trim(c.name)) = lower(trim(${trimmed}))
      order by d.domain, d.position desc
    `)) as unknown as { rows: { domain: string; action: string }[] };
    for (const row of verified.rows) {
      if (row.action === "add") add(row.domain);
    }

    // 2. Suggested company domains (not dismissed) if we still have room.
    if (out.length === 0) {
      const suggested = (await db.execute(sql`
        select distinct s.domain
        from company_domain_suggestion s
        join company c on c.id = s.company_id and c.candidate_id = s.candidate_id
        where s.candidate_id = ${candidateId}
          and lower(trim(c.name)) = lower(trim(${trimmed}))
          and s.kind = 'suggested'
          and not exists (
            select 1 from company_domain_suggestion d
            where d.candidate_id = s.candidate_id
              and d.company_id = s.company_id
              and d.domain = s.domain
              and d.kind = 'dismissed'
          )
        limit 4
      `)) as unknown as { rows: { domain: string }[] };
      for (const row of suggested.rows) add(row.domain);
    }

    // 3. Company's own website host from stored job URLs / apply URLs.
    if (out.length < 2) {
      const urls = (await db.execute(sql`
        select j.url, j.apply_url as "applyUrl"
        from job j
        join company c on c.id = j.company_id and c.candidate_id = j.candidate_id
        where j.candidate_id = ${candidateId}
          and lower(trim(c.name)) = lower(trim(${trimmed}))
        order by j.created_at desc
        limit 10
      `)) as unknown as { rows: { url: string | null; applyUrl: string | null }[] };
      for (const row of urls.rows) {
        add(extractOwnDomainFromUrl(row.url));
        add(extractOwnDomainFromUrl(row.applyUrl));
      }
    }

    // 4. Fallback inference from company name.
    for (const inferred of inferDomainsFromName(trimmed)) add(inferred);
    return out;
  });
}
