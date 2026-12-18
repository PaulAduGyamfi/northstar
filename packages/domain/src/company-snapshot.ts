// The Research Service's company snapshot (NS-283 slice 1, CAL-005), plain code with no I/O and
// no model. It reads only what the caller hands it from storage: the company's name and its saved
// jobs. Posting text is untrusted (NFR-SEC-004): it is only ever quoted, verbatim, with the job it
// came from, and never read as an instruction. Every line cites its source (ADR-0004), and
// `checkSnapshot` refuses a line that cites nothing, cites an unknown job or doesn't quote it.

// Where a line's words come from: a saved job, a page of the company's own site (its https URL,
// since NS-283's site slice), a resume atom or an approved story.
export type Citation = { source: "job" | "site" | "atom" | "story"; id: string };

// A page of the company's own site, read from a domain Paul entered: its URL and its visible text
// (the page as read, never a summary). Untrusted, like a posting: only ever quoted.
export type SitePage = { url: string; text: string };

export type SnapshotLine = { text: string; cites: Citation[] };

export type SnapshotJob = {
  id: string;
  title: string;
  description: string | null;
  requirements: readonly string[];
  // When the posting went up, else null (sorted after dated jobs).
  postedAt: Date | null;
  // True once posting liveness closed it (NS-173): it is no open role.
  closed: boolean;
};

export type CompanySnapshot = {
  company: string;
  // Sentences from a posting that name the company, verbatim.
  about: SnapshotLine[];
  // The open jobs' titles, freshest first.
  roles: SnapshotLine[];
  // Technologies from STACK_TERMS the postings name, most-named first.
  stack: SnapshotLine[];
};

export const MAX_ABOUT_LINES = 2;
export const MAX_ROLE_LINES = 10;
export const MAX_STACK_LINES = 15;
// Cites per stack line: enough to show where it comes from, bounded for the page.
export const MAX_STACK_CITES = 5;
export const MAX_QUOTE_LENGTH = 300;

// Technologies a stack line may name. A fixed list in code, so a posting can never put its own
// words in a stack line: the posting only decides which of these appear.
export const STACK_TERMS: readonly string[] = [
  "TypeScript",
  "JavaScript",
  "Node.js",
  "React",
  "Next.js",
  "Vue",
  "Angular",
  "Python",
  "Django",
  "Flask",
  "FastAPI",
  "Go",
  "Rust",
  "Java",
  "Kotlin",
  "Scala",
  "Swift",
  "Ruby",
  "Rails",
  "PHP",
  "C#",
  ".NET",
  "C++",
  "Elixir",
  "PostgreSQL",
  "Postgres",
  "MySQL",
  "SQLite",
  "MongoDB",
  "Redis",
  "Elasticsearch",
  "Kafka",
  "RabbitMQ",
  "Snowflake",
  "BigQuery",
  "Spark",
  "Airflow",
  "dbt",
  "GraphQL",
  "gRPC",
  "AWS",
  "GCP",
  "Azure",
  "Kubernetes",
  "Docker",
  "Terraform",
  "Temporal",
  "Linux",
  "PyTorch",
  "TensorFlow",
];

// Characters a quote may never carry: controls, invisible formatting (direction marks,
// zero-width spaces), private-use and unassigned code points, line and paragraph separators,
// blank-looking characters (Hangul fillers, the braille blank), the combining grapheme joiner and
// variation selectors (the list NS-231 refuses in Paul's own work), and unusual spaces (the
// reply check's rule; a plain or no-break space is fine). A sentence holding one is
// skipped: it could hide or reorder words on the page.
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u115F\u1160\u3164\uFFA0\u2800\u2000-\u200A\u202F\u205F\u3000]/u;
// The grapheme joiner and variation selectors are combining marks, so they live in their own
// pattern (a character class can't hold them beside other characters without confusing a reader).
const JOINERS = /\u034F|[\uFE00-\uFE0F]|[\u{E0100}-\u{E01EF}]/u;
// Three or more combining marks in a row draw over neighbouring text ("Zalgo"); an accented
// letter never needs more than two.
const MARK_STACK = /\p{M}{3,}/u;

// Characters that continue a name: "Go" isn't in "Google", "C" isn't in "C#".
const NAME_CHAR = "A-Za-z0-9+#";
const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// True when `term` appears in `text` as a whole name, ignoring case unless `exactCase`. A copy of
// the Fit Score's `namesTerm` (packages/sources, fit/match.ts), which domain can't import, with
// exact case for words a sentence uses in other senses.
export function namesWhole(text: string, term: string, exactCase = false): boolean {
  const t = term.trim();
  if (t === "") return false;
  const pattern = `(?<![${NAME_CHAR}])${escapeRegex(t)}(?![${NAME_CHAR}])`;
  return new RegExp(pattern, exactCase ? "" : "i").test(text);
}

// Stack terms that are also everyday words ("go live", "rust", "a temporal gap"): a posting names
// the technology only when it writes the capital.
const EXACT_CASE_TERMS = new Set([
  "Go",
  "Rust",
  "Swift",
  "Ruby",
  "Rails",
  "Spark",
  "Temporal",
  "React",
  "Flask",
  "Kafka",
  "Airflow",
  "Snowflake",
]);

// A quote fit to show: no hidden characters, not empty, not too long.
export function quotable(text: string): boolean {
  const t = text.trim();
  return (
    t.length > 0 &&
    t.length <= MAX_QUOTE_LENGTH &&
    !HIDDEN.test(t) &&
    !JOINERS.test(t) &&
    !MARK_STACK.test(t)
  );
}

// A description's sentences, each exactly as written (so a quote is a verbatim substring). A
// sentence ends at ".", "!" or "?" followed by a space or the end, or at a line break, so
// "Node.js", "e.g." inside a word run and "v2.0" stay whole.
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

// Freshest first; undated jobs after dated ones; then by id so the order never varies.
function byFreshness(a: SnapshotJob, b: SnapshotJob): number {
  const at = a.postedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  const bt = b.postedAt?.getTime() ?? Number.NEGATIVE_INFINITY;
  if (at !== bt) return bt - at;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

const jobCite = (id: string): Citation => ({ source: "job", id });
const siteCite = (url: string): Citation => ({ source: "site", id: url });

// What a snapshot line may cite: the saved jobs by id and the site pages read, by URL.
export type SnapshotSources = {
  jobs: ReadonlyMap<string, SnapshotJob>;
  sites: ReadonlyMap<string, string>;
};

export function snapshotSources(
  jobs: readonly SnapshotJob[],
  sites: readonly SitePage[] = [],
): SnapshotSources {
  return {
    jobs: new Map(jobs.map((j) => [j.id, j])),
    sites: new Map(sites.map((p) => [p.url, p.text])),
  };
}

export function buildCompanySnapshot(input: {
  company: string;
  jobs: readonly SnapshotJob[];
  // Pages of the company's own site, if read; their sentences come before the postings'.
  sites?: readonly SitePage[];
}): CompanySnapshot {
  // Closed jobs still say what the company does and what it builds with, so they feed the about
  // and stack lines; only the roles list is open jobs alone.
  const jobs = [...input.jobs].sort(byFreshness);
  const open = jobs.filter((j) => !j.closed);

  // About: sentences that name the company, once each: the company's own site first (it says
  // what the company does in its own words), then the freshest postings.
  const about: SnapshotLine[] = [];
  const seen = new Set<string>();
  const company = input.company.trim();
  const texts: { text: string; cite: Citation }[] = [
    ...(input.sites ?? []).map((p) => ({ text: p.text, cite: siteCite(p.url) })),
    ...jobs.map((j) => ({ text: j.description ?? "", cite: jobCite(j.id) })),
  ];
  for (const source of texts) {
    if (company === "" || about.length >= MAX_ABOUT_LINES) break;
    for (const s of sentences(source.text)) {
      if (about.length >= MAX_ABOUT_LINES) break;
      if (!namesWhole(s, company) || !quotable(s) || seen.has(s)) continue;
      seen.add(s);
      about.push({ text: s, cites: [source.cite] });
    }
  }

  // Open roles: each open job's title as written.
  const roles: SnapshotLine[] = open
    .filter((j) => quotable(j.title))
    .slice(0, MAX_ROLE_LINES)
    .map((j) => ({ text: j.title.trim(), cites: [jobCite(j.id)] }));

  // Stack: the fixed terms the postings name, by how many jobs name each (then list order).
  const stack = STACK_TERMS.map((term, order) => ({
    term,
    order,
    jobs: jobs.filter((j) => jobNames(j, term)),
  }))
    .filter((s) => s.jobs.length > 0)
    .sort((a, b) => b.jobs.length - a.jobs.length || a.order - b.order)
    .slice(0, MAX_STACK_LINES)
    .map((s) => ({
      text: s.term,
      cites: s.jobs.slice(0, MAX_STACK_CITES).map((j) => jobCite(j.id)),
    }));

  return { company, about, roles, stack };
}

// True when the job's requirements or description name the term.
// True when `text` names a STACK_TERMS technology as a whole name, with its capital when the term
// is also an everyday word. Shared with the profile keyword check (NS-530 slice 4).
export function namesStackTerm(text: string, term: string): boolean {
  return namesWhole(text, term, EXACT_CASE_TERMS.has(term));
}

function jobNames(job: Pick<SnapshotJob, "description" | "requirements">, term: string): boolean {
  return (
    job.requirements.some((r) => namesStackTerm(r, term)) ||
    namesStackTerm(job.description ?? "", term)
  );
}

export type SnapshotProblem = {
  section: "about" | "roles" | "stack";
  index: number;
  reason:
    | "uncited"
    | "unknown_source"
    | "not_verbatim"
    | "not_quotable"
    // An about line that doesn't name the company, or a role whose job is closed.
    | "off_company"
    | "closed_job"
    // A line past its section's maximum.
    | "over_limit";
};

// Each section's maximum, which the check holds a snapshot to as well as the builder.
export const SNAPSHOT_LIMITS = {
  about: MAX_ABOUT_LINES,
  roles: MAX_ROLE_LINES,
  stack: MAX_STACK_LINES,
} as const;

// Every snapshot line must cite a given job and say only what that job says: an about line is a
// verbatim sentence of a cited job's description or site page that names the company, a role line an open
// cited job's title, a stack line a STACK_TERMS term every cited job names; no section holds more
// than its maximum. The same rules as the builder, so a line built any other way (a later model
// summary) is held to them too. Plain code, no model (ADR-0004).
export function checkSnapshot(
  snapshot: CompanySnapshot,
  jobs: readonly SnapshotJob[],
  sites: readonly SitePage[] = [],
): SnapshotProblem[] {
  const known = snapshotSources(jobs, sites);
  const problems: SnapshotProblem[] = [];
  const sections = ["about", "roles", "stack"] as const;
  for (const section of sections) {
    snapshot[section].forEach((line, index) => {
      const reason = snapshotLineProblem(section, index, line, known, snapshot.company);
      if (reason) problems.push({ section, index, reason });
    });
  }
  return problems;
}

// What is wrong with one snapshot line, or null. Shared with the brief's check.
export function snapshotLineProblem(
  section: "about" | "roles" | "stack",
  // The line's position in its section, for the section's maximum.
  index: number,
  line: SnapshotLine,
  known: SnapshotSources,
  company: string,
): SnapshotProblem["reason"] | null {
  if (index >= SNAPSHOT_LIMITS[section]) return "over_limit";
  if (line.cites.length === 0) return "uncited";
  const cited: SnapshotJob[] = [];
  const pages: string[] = [];
  for (const c of line.cites) {
    // Only an about line may quote the company's site; roles and stack come from postings.
    const page = c.source === "site" && section === "about" ? known.sites.get(c.id) : undefined;
    const job = c.source === "job" ? known.jobs.get(c.id) : undefined;
    if (page !== undefined) pages.push(page);
    else if (job) cited.push(job);
    else return "unknown_source";
  }
  if (section !== "stack" && !quotable(line.text)) return "not_quotable";
  if (section === "about" && (company.trim() === "" || !namesWhole(line.text, company.trim()))) {
    return "off_company";
  }
  const backed = (job: SnapshotJob): boolean => {
    if (section === "about") return sentences(job.description ?? "").includes(line.text);
    if (section === "roles") return !job.closed && job.title.trim() === line.text;
    return STACK_TERMS.includes(line.text) && jobNames(job, line.text);
  };
  // An about or role line needs one cited source that says it; a stack line, every cited job.
  const ok =
    section === "stack"
      ? cited.every(backed)
      : cited.some(backed) || pages.some((p) => sentences(p).includes(line.text));
  if (ok) return null;
  // A role line that is a closed job's title says something true but no longer open.
  if (section === "roles" && cited.some((j) => j.closed && j.title.trim() === line.text)) {
    return "closed_job";
  }
  return "not_verbatim";
}
