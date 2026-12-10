import type { CandidateId } from "@northstar/domain";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { companyDomain } from "./company-domain-schema.js";
import { companyDomainSuggestion } from "./company-domain-suggestion-schema.js";
import {
  isSharedDomain,
  normalizeDomain,
  PUBLIC_SUFFIXES,
  readCompanyDomains,
  setCompanyDomain,
} from "./company-domain-write.js";
import type { Db } from "./db.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { application, company, job, jobSource } from "./schema.js";

// Suggested company mail domains (NS-404, #313's decision). Northstar only offers a domain; Paul's
// Yes is what adds it, through setCompanyDomain as his own entry, and his No closes it for good.
// A domain is never learned on its own. The only writer and reader of company_domain_suggestion;
// events and spans carry ids and codes, never a domain.

export type SuggestionSource = "mail" | "site";

export type DomainSuggestion = {
  companyId: string;
  // The company's stored name; the caller cleans it for display.
  company: string;
  domain: string;
  source: SuggestionSource;
  // For a site suggestion, the stored title of the job whose page it is, so Paul can tell a page
  // that only claims the company's name (NS-404 review); the caller cleans it. Null for a mail
  // suggestion, whose evidence is the sender Gmail vouched for.
  jobTitle: string | null;
};

// Why a mail suggestion wasn't filed: a fixed code for the caller's span.
export type SuggestSkip =
  | "invalid"
  | "shared"
  | "unknown_application"
  | "held"
  | "closed"
  | "claimed"
  // The domain's registrable name isn't the company's (a vendor that writes for it, NS-404 review).
  | "not_named"
  | "already_suggested";

const under = (domain: string, root: string) => domain === root || domain.endsWith(`.${root}`);
const pairKey = (companyId: string, domain: string) => `${companyId} ${domain}`;

type Reader = Pick<Db, "select" | "selectDistinct">;

// Per company, the domains it ever held (an add or a remove row) and the ones Paul said no to:
// either is closed for good.
async function closedPairs(db: Reader, candidateId: CandidateId): Promise<Set<string>> {
  const [held, dismissed] = await Promise.all([
    db
      .selectDistinct({ companyId: companyDomain.companyId, domain: companyDomain.domain })
      .from(companyDomain)
      .where(eq(companyDomain.candidateId, candidateId)),
    db
      .select({
        companyId: companyDomainSuggestion.companyId,
        domain: companyDomainSuggestion.domain,
      })
      .from(companyDomainSuggestion)
      .where(
        and(
          eq(companyDomainSuggestion.candidateId, candidateId),
          eq(companyDomainSuggestion.kind, "dismissed"),
        ),
      ),
  ]);
  return new Set([...held, ...dismissed].map((r) => pairKey(r.companyId, r.domain)));
}

// Why this company may not be offered this domain now, or null when it may.
function refusal(
  domain: string,
  company: { id: string; name: string },
  current: readonly { companyId: string; domains: readonly string[] }[],
  closed: ReadonlySet<string>,
): Exclude<SuggestSkip, "invalid" | "unknown_application" | "already_suggested"> | null {
  const companyId = company.id;
  if (isSharedDomain(domain)) return "shared";
  if (!isNamedFor(domain, company.name)) return "not_named";
  const own = current.find((c) => c.companyId === companyId)?.domains ?? [];
  if (own.some((d) => under(domain, d))) return "held";
  if (closed.has(pairKey(companyId, domain))) return "closed";
  // Another company holding it, or a name above or below it: one sender never picks two companies.
  const other = current.some(
    (c) => c.companyId !== companyId && c.domains.some((d) => under(domain, d) || under(d, domain)),
  );
  return other ? "claimed" : null;
}

// Offers `domain` to the application's company: one `suggested` row per company and domain, ever,
// with a `company.domain_suggested` event by `system`. The caller's evidence is a message linked to
// that application whose sender Gmail authenticated as this domain. Nothing is added to
// company_domain here.
export async function suggestCompanyDomain(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string; domain: string },
): Promise<{ filed: true } | { filed: false; reason: SuggestSkip }> {
  const domain = normalizeDomain(input.domain);
  try {
    return await inSpan("company.domain_suggest", {}, (span) => {
      const done = (r: { filed: true } | { filed: false; reason: SuggestSkip }) => {
        span.setAttribute("northstar.domain_suggest.outcome", r.filed ? "filed" : r.reason);
        return r;
      };
      // Every outcome is on the span, these two included.
      if (domain === null) return Promise.resolve(done({ filed: false, reason: "invalid" }));
      if (isSharedDomain(domain)) return Promise.resolve(done({ filed: false, reason: "shared" }));
      return db.transaction(async (tx) => {
        // The same lock as setCompanyDomain: a suggestion never races Paul's own change.
        await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
        const [app] = await tx
          .select({ companyId: job.companyId, name: company.name })
          .from(application)
          .innerJoin(
            job,
            and(eq(job.id, application.jobId), eq(job.candidateId, application.candidateId)),
          )
          .innerJoin(
            company,
            and(eq(company.id, job.companyId), eq(company.candidateId, job.candidateId)),
          )
          .where(
            and(
              eq(application.id, input.applicationId),
              eq(application.candidateId, input.candidateId),
            ),
          );
        // A draft job has no company yet: nothing to offer a domain to.
        if (!app || app.companyId === null) {
          return done({ filed: false, reason: "unknown_application" });
        }
        const companyId = app.companyId;
        const [current, closed] = await Promise.all([
          readCompanyDomains(tx, input.candidateId),
          closedPairs(tx, input.candidateId),
        ]);
        const why = refusal(domain, { id: companyId, name: app.name }, current, closed);
        if (why !== null) return done({ filed: false, reason: why });
        const [row] = await tx
          .insert(companyDomainSuggestion)
          .values({
            candidateId: input.candidateId,
            companyId,
            domain,
            kind: "suggested",
          })
          .onConflictDoNothing()
          .returning({
            id: companyDomainSuggestion.id,
            createdAt: companyDomainSuggestion.createdAt,
          });
        if (!row) return done({ filed: false, reason: "already_suggested" });
        await appendEvent(tx, span, {
          candidateId: input.candidateId,
          aggregate: `company:${companyId}`,
          type: "company.domain_suggested",
          actor: "system",
          // Fixed words only: the feed shows this sentence.
          reason: "Northstar found a web address that may be a company's: check it",
          // Ids only: the domain stays in its own table.
          payload: {
            companyId,
            suggestionId: row.id,
            applicationId: input.applicationId,
          },
          idempotencyKey: `company_domain_suggestion:${row.id}`,
          at: row.createdAt,
        });
        return done({ filed: true });
      });
    });
  } catch {
    // A fresh error with no cause: the driver's message lists the query's parameters.
    throw new Error("company.domain_suggest failed");
  }
}

// The words of a company's name its own site would use: letters and digits only, with a trailing
// corporate word dropped too ("Globex Inc" → "globexinc" and "globex"). At least 3 characters.
const CORPORATE = new Set([
  "inc",
  "corp",
  "corporation",
  "llc",
  "ltd",
  "limited",
  "co",
  "company",
  "group",
  "labs",
  "technologies",
]);
export function siteNameKeys(name: string): string[] {
  const words = name
    .normalize("NFKC")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w !== "");
  const keys = new Set<string>();
  if (words.length > 0) keys.add(words.join(""));
  const last = words.at(-1);
  if (words.length > 1 && last !== undefined && CORPORATE.has(last)) {
    keys.add(words.slice(0, -1).join(""));
  }
  return [...keys].filter((k) => k.length >= 3);
}

// A domain's registrable name: its last two labels, or three under a two-label public suffix
// ("mail.globex.com" → "globex.com", "jobs.acme.co.uk" → "acme.co.uk"). Null for a bare suffix.
export function registrableDomain(domain: string): string | null {
  const labels = domain.split(".");
  const take = PUBLIC_SUFFIXES.has(labels.slice(-2).join(".")) ? 3 : 2;
  return labels.length >= take ? labels.slice(-take).join(".") : null;
}

// Whether a domain's registrable label is the company's name as its own site would spell it
// (siteNameKeys). Both kinds of suggestion need it: a tagged address also gets mail from the
// vendors a company uses (assessments, scheduling, HR suites), and a job's page may be on one.
export function isNamedFor(domain: string, companyName: string): boolean {
  const label = registrableDomain(domain)?.split(".")[0];
  return label !== undefined && siteNameKeys(companyName).includes(label);
}

// The registrable domain of an https URL's host ("careers.globex.com" → "globex.com"), or null for
// anything else (another scheme, a port, an IP address, a lookalike).
export function siteDomainOf(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.port !== "") return null;
  const host = normalizeDomain(parsed.hostname);
  if (host === null || /^[0-9.]+$/.test(host)) return null;
  return registrableDomain(host);
}

// Applications that aren't closed: a closed one's job has no more mail to link.
const OPEN = [
  "discovered",
  "queued",
  "package_ready",
  "awaiting_approval",
  "submitting",
  "needs_human",
  "submitted",
  "confirmed",
  "in_process",
  "offer",
] as const;

// Each open application's job's own site whose label is the company's name, only from a page
// Northstar read itself and found the posting's schema.org data on (method `jsonld`). Never a feed
// item, an HN comment or pasted text, whose URL anyone can write (NS-404 security review), and
// never an ATS board, whose host is the job site's own.
async function siteCandidates(
  db: Reader,
  candidateId: CandidateId,
  nameOf: ReadonlyMap<string, string>,
): Promise<{ companyId: string; domain: string; jobTitle: string | null }[]> {
  const rows = await db
    .select({ companyId: job.companyId, url: jobSource.url, jobTitle: job.title })
    .from(application)
    .innerJoin(
      job,
      and(eq(job.id, application.jobId), eq(job.candidateId, application.candidateId)),
    )
    .innerJoin(
      jobSource,
      and(eq(jobSource.jobId, job.id), eq(jobSource.candidateId, job.candidateId)),
    )
    .where(
      and(
        eq(application.candidateId, candidateId),
        inArray(application.status, [...OPEN]),
        eq(jobSource.method, "jsonld"),
      ),
    )
    .orderBy(desc(application.createdAt));
  const out: { companyId: string; domain: string; jobTitle: string | null }[] = [];
  for (const r of rows) {
    const name = r.companyId === null ? undefined : nameOf.get(r.companyId);
    const domain = siteDomainOf(r.url);
    if (r.companyId !== null && name !== undefined && domain !== null && isNamedFor(domain, name)) {
      out.push({ companyId: r.companyId, domain, jobTitle: r.jobTitle });
    }
  }
  return out;
}

const MAX_SUGGESTIONS = 20;

// Paul's open suggestions, at most 20: the mail ones (newest first), then the site ones read now
// from his open applications' jobs. Never a pair closed for that company, a domain any company
// holds now (or one above or below it), or a shared domain.
export async function readDomainSuggestions(
  db: Reader,
  candidateId: CandidateId,
): Promise<DomainSuggestion[]> {
  const [current, closed, filed, names] = await Promise.all([
    readCompanyDomains(db, candidateId),
    closedPairs(db, candidateId),
    db
      .select({
        companyId: companyDomainSuggestion.companyId,
        domain: companyDomainSuggestion.domain,
      })
      .from(companyDomainSuggestion)
      .where(
        and(
          eq(companyDomainSuggestion.candidateId, candidateId),
          eq(companyDomainSuggestion.kind, "suggested"),
        ),
      )
      .orderBy(desc(companyDomainSuggestion.position)),
    db
      .select({ id: company.id, name: company.name })
      .from(company)
      .where(eq(company.candidateId, candidateId)),
  ]);
  const nameOf = new Map(names.map((n) => [n.id, n.name]));
  const out: DomainSuggestion[] = [];
  const seen = new Set<string>();
  const offer = (
    companyId: string,
    domain: string,
    source: SuggestionSource,
    jobTitle: string | null,
  ) => {
    const key = pairKey(companyId, domain);
    const name = nameOf.get(companyId);
    if (name === undefined || seen.has(key) || out.length >= MAX_SUGGESTIONS) return;
    if (refusal(domain, { id: companyId, name }, current, closed) !== null) return;
    seen.add(key);
    out.push({ companyId, company: name, domain, source, jobTitle });
  };
  for (const f of filed) offer(f.companyId, f.domain, "mail", null);
  for (const s of await siteCandidates(db, candidateId, nameOf))
    offer(s.companyId, s.domain, "site", s.jobTitle);
  return out;
}

export type AnswerRefusal =
  | { kind: "NotSuggested" }
  // setCompanyDomain's own refusal, by its kind (another company took it meanwhile).
  | { kind: "NotAdded"; reason: string };

// Paul's answer to one open suggestion. Yes adds it through setCompanyDomain as his own entry
// (source `paul`), which checks shared and claimed domains again under the lock. No stores one
// `dismissed` row with a `company.domain_suggestion_dismissed` event by `user`. A domain that
// isn't an open suggestion now is refused, so this never adds an arbitrary domain.
export async function answerDomainSuggestion(
  db: Db,
  input: { candidateId: CandidateId; companyId: string; domain: string; answer: "yes" | "no" },
): Promise<{ ok: true } | { ok: false; error: AnswerRefusal }> {
  const domain = normalizeDomain(input.domain);
  if (domain === null) return { ok: false, error: { kind: "NotSuggested" } };
  const open = await readDomainSuggestions(db, input.candidateId);
  if (!open.some((s) => s.companyId === input.companyId && s.domain === domain)) {
    return { ok: false, error: { kind: "NotSuggested" } };
  }
  if (input.answer === "yes") {
    const r = await setCompanyDomain(db, {
      candidateId: input.candidateId,
      companyId: input.companyId,
      domain,
      action: "add",
    });
    return r.ok ? { ok: true } : { ok: false, error: { kind: "NotAdded", reason: r.error.kind } };
  }
  try {
    return await inSpan("company.domain_suggestion_dismiss", {}, (span) =>
      db.transaction(async (tx) => {
        await tx.execute(sql`select id from candidate where id = ${input.candidateId} for update`);
        const [row] = await tx
          .insert(companyDomainSuggestion)
          .values({
            candidateId: input.candidateId,
            companyId: input.companyId,
            domain,
            kind: "dismissed",
          })
          .onConflictDoNothing()
          .returning({
            id: companyDomainSuggestion.id,
            createdAt: companyDomainSuggestion.createdAt,
          });
        // A second No stores nothing.
        if (row) {
          await appendEvent(tx, span, {
            candidateId: input.candidateId,
            aggregate: `company:${input.companyId}`,
            type: "company.domain_suggestion_dismissed",
            actor: "user",
            reason: "You said a web address isn't a company's",
            payload: { companyId: input.companyId, suggestionId: row.id },
            idempotencyKey: `company_domain_suggestion:${row.id}`,
            at: row.createdAt,
          });
        }
        return { ok: true } as const;
      }),
    );
  } catch {
    throw new Error("company.domain_suggestion_dismiss failed");
  }
}
