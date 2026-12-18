import { createHash } from "node:crypto";
import {
  type CandidateId,
  type CompanySnapshot,
  checkSnapshot,
  type SitePage,
  type SnapshotJob,
  type SnapshotProblem,
} from "@northstar/domain";
import { and, desc, eq, not, sql } from "drizzle-orm";
import { readCompanyDomains } from "./company-domain-write.js";
import { companySnapshot, type StoredSnapshotLine } from "./company-snapshot-schema.js";
import type { Db } from "./db.js";
import { readClosedJobIds } from "./liveness-write.js";
import { providerTextSql } from "./provider-text.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { company, job } from "./schema.js";

// Company snapshots (NS-283 slice 2, CAL-005): the Research Service's stored snapshot per company.
// The write path reads the company's jobs itself and holds the snapshot to `checkSnapshot` against
// them (and against the site page the caller read, whose host must be one of the company's own
// domains Paul entered), so a stored job line always quotes a stored job. A site line quotes the
// page the caller passed: its text isn't stored (only its hash), so the caller must pass
// readCompanySite's result unchanged (slice 3 binds that and tests it). Events and spans carry ids,
// the version and counts only: never a quote, title, company name, domain or URL.

// The most jobs a snapshot reads for a company, freshest first.
export const SNAPSHOT_JOB_LIMIT = 200;

type Reader = Pick<Db, "select">;

export type SnapshotJobsRead = { company: string; jobs: SnapshotJob[] };

// The company's name and its ready jobs as the snapshot builder takes them, freshest first (posting
// time, else first seen), closed by posting liveness' two-closed rule (NS-173). Drafts are left out:
// they lack a title. Null when the company isn't the candidate's.
export async function readSnapshotJobs(
  db: Reader,
  candidateId: CandidateId,
  companyId: string,
): Promise<SnapshotJobsRead | null> {
  const [c] = await db
    .select({ name: company.name })
    .from(company)
    .where(and(eq(company.candidateId, candidateId), eq(company.id, companyId)));
  if (!c) return null;
  const postedOrSeen = sql<Date>`coalesce(${job.postedAt}, ${job.firstSeenAt})`;
  const rows = await db
    .select({
      id: job.id,
      title: job.title,
      description: job.description,
      requirements: job.requirements,
      postedAt: postedOrSeen,
    })
    .from(job)
    .where(
      and(
        eq(job.candidateId, candidateId),
        eq(job.companyId, companyId),
        eq(job.status, "ready"),
        // A job whose text a job-data provider supplied is never quoted or cited (NS-537): its
        // text must stay erasable, and a snapshot row never changes.
        not(providerTextSql(job.id)),
      ),
    )
    .orderBy(desc(postedOrSeen), job.id)
    .limit(SNAPSHOT_JOB_LIMIT);
  const closed = await readClosedJobIds(db, candidateId);
  return {
    company: c.name,
    jobs: rows.map((r) => ({
      id: r.id,
      // A ready job has a title (a CHECK); the fallback only satisfies the type.
      title: r.title ?? "",
      description: r.description,
      requirements: r.requirements,
      // A raw SQL expression comes back as text on some drivers.
      postedAt: r.postedAt === null ? null : new Date(r.postedAt),
      closed: closed.has(r.id),
    })),
  };
}

export type StoredCompanySnapshot = {
  id: string;
  version: number;
  about: StoredSnapshotLine[];
  roles: StoredSnapshotLine[];
  stack: StoredSnapshotLine[];
  siteUrl: string | null;
  siteTextSha256: string | null;
  createdAt: Date;
};

// The company's newest stored snapshot, or null when none is stored.
export async function readCompanySnapshot(
  db: Reader,
  candidateId: CandidateId,
  companyId: string,
): Promise<StoredCompanySnapshot | null> {
  const [row] = await db
    .select({
      id: companySnapshot.id,
      version: companySnapshot.version,
      about: companySnapshot.about,
      roles: companySnapshot.roles,
      stack: companySnapshot.stack,
      siteUrl: companySnapshot.siteUrl,
      siteTextSha256: companySnapshot.siteTextSha256,
      createdAt: companySnapshot.createdAt,
    })
    .from(companySnapshot)
    .where(
      and(eq(companySnapshot.candidateId, candidateId), eq(companySnapshot.companyId, companyId)),
    )
    .orderBy(desc(companySnapshot.version))
    .limit(1);
  return row ?? null;
}

export type SaveSnapshotError =
  | { kind: "UnknownCompany" }
  // The snapshot names another company than the stored one.
  | { kind: "CompanyMismatch" }
  // The site page isn't an https page on one of the company's domains (or its `www.` name).
  | { kind: "SiteNotAllowed" }
  // A line cites a source other than a job or the site page.
  | { kind: "InvalidCitation" }
  | { kind: "CheckFailed"; problems: SnapshotProblem[] };

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

// Lines in a fixed key order, so equal snapshots hash the same.
const canonicalLines = (lines: readonly StoredSnapshotLine[]) =>
  lines.map((l) => ({ text: l.text, cites: l.cites.map((c) => ({ source: c.source, id: c.id })) }));

// The stored form of a section, or null when a line cites an atom or story (never a snapshot's).
function storedLines(lines: CompanySnapshot["about"]): StoredSnapshotLine[] | null {
  const out: StoredSnapshotLine[] = [];
  for (const l of lines) {
    const cites: StoredSnapshotLine["cites"] = [];
    for (const c of l.cites) {
      if (c.source !== "job" && c.source !== "site") return null;
      cites.push({ source: c.source, id: c.id });
    }
    out.push({ text: l.text, cites });
  }
  return out;
}

// True when the page is https on one of the domains or its `www.` name, on the default port, with
// no credentials: the only pages readCompanySite keeps.
function siteAllowed(url: string, domains: readonly string[]): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.port !== "" || u.username !== "" || u.password !== "") {
    return false;
  }
  return domains.some((d) => u.hostname === d || u.hostname === `www.${d}`);
}

// Stores the snapshot as the company's next version unless its lines and site URL equal the
// newest one's. Under the company's row lock it reads the company's jobs and domains, refuses a
// snapshot of another company, a site page off the company's domains and any line checkSnapshot
// refuses, then writes the row and `company.snapshot_saved` in one transaction. The site page's
// text is hashed, never stored; a page whose text changed but whose quoted lines didn't stores
// nothing (a page with a clock on it would otherwise store a version every read).
export async function saveCompanySnapshot(
  db: Db,
  input: {
    candidateId: CandidateId;
    companyId: string;
    snapshot: CompanySnapshot;
    // The site page the snapshot was built from, as readCompanySite read it, if any.
    site?: SitePage | null;
  },
): Promise<
  | { ok: true; value: { stored: boolean; version: number; snapshotId: string } }
  | { ok: false; error: SaveSnapshotError }
> {
  const about = storedLines(input.snapshot.about);
  const roles = storedLines(input.snapshot.roles);
  const stack = storedLines(input.snapshot.stack);
  if (!about || !roles || !stack) return { ok: false, error: { kind: "InvalidCitation" } };
  // The site fields are stored only when a line quotes the page: a row never names a page it
  // doesn't quote. The page is still checked (host and quotes) whenever it is given.
  const cited = [...about, ...roles, ...stack].some((l) =>
    l.cites.some((c) => c.source === "site"),
  );
  const given = input.site ?? null;
  const site = cited ? given : null;
  const contentSha256 = sha256(
    JSON.stringify({
      about: canonicalLines(about),
      roles: canonicalLines(roles),
      stack: canonicalLines(stack),
      siteUrl: site?.url ?? null,
    }),
  );
  return inSpan("db.company_snapshot.save", {}, (span) =>
    db.transaction(async (tx) => {
      // The company's row lock: two saves can't take the same version or both store one snapshot.
      const locked = await tx
        .select({ id: company.id })
        .from(company)
        .where(and(eq(company.id, input.companyId), eq(company.candidateId, input.candidateId)))
        .for("update");
      if (locked.length === 0) {
        return { ok: false as const, error: { kind: "UnknownCompany" as const } };
      }
      const read = await readSnapshotJobs(tx, input.candidateId, input.companyId);
      if (!read) return { ok: false as const, error: { kind: "UnknownCompany" as const } };
      if (read.company.trim() !== input.snapshot.company.trim()) {
        return { ok: false as const, error: { kind: "CompanyMismatch" as const } };
      }
      if (given) {
        const domains =
          (await readCompanyDomains(tx, input.candidateId)).find(
            (c) => c.companyId === input.companyId,
          )?.domains ?? [];
        if (!siteAllowed(given.url, domains)) {
          return { ok: false as const, error: { kind: "SiteNotAllowed" as const } };
        }
      }
      const problems = checkSnapshot(input.snapshot, read.jobs, given ? [given] : []);
      span.setAttribute("northstar.snapshot.problems", problems.length);
      if (problems.length > 0) {
        return { ok: false as const, error: { kind: "CheckFailed" as const, problems } };
      }
      const [newest] = await tx
        .select({
          id: companySnapshot.id,
          version: companySnapshot.version,
          sha: companySnapshot.contentSha256,
        })
        .from(companySnapshot)
        .where(
          and(
            eq(companySnapshot.candidateId, input.candidateId),
            eq(companySnapshot.companyId, input.companyId),
          ),
        )
        .orderBy(desc(companySnapshot.version))
        .limit(1);
      if (newest?.sha === contentSha256) {
        return {
          ok: true as const,
          value: { stored: false, version: newest.version, snapshotId: newest.id },
        };
      }
      const version = (newest?.version ?? 0) + 1;
      const [row] = await tx
        .insert(companySnapshot)
        .values({
          candidateId: input.candidateId,
          companyId: input.companyId,
          version,
          about,
          roles,
          stack,
          siteUrl: site?.url ?? null,
          siteTextSha256: site ? sha256(site.text) : null,
          contentSha256,
        })
        .returning({ id: companySnapshot.id, createdAt: companySnapshot.createdAt });
      if (!row) throw new Error("company_snapshot insert returned no row");
      span.setAttribute("northstar.snapshot.version", version);
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `company:${input.companyId}`,
        type: "company.snapshot_saved",
        actor: "system",
        // Fixed words only: the feed shows this sentence.
        reason: "Updated a company snapshot",
        // Ids, the version and counts only: never a quote, name or URL.
        payload: {
          snapshotId: row.id,
          version,
          about: about.length,
          roles: roles.length,
          stack: stack.length,
          site: site !== null,
        },
        idempotencyKey: `company_snapshot:${row.id}`,
        at: row.createdAt,
      });
      return { ok: true as const, value: { stored: true, version, snapshotId: row.id } };
    }),
  );
}
