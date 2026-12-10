import type {
  SaveSnapshotError,
  ScoringProfile,
  SnapshotJobsRead,
  StoredInterview,
  StoryView,
} from "@northstar/db";
import {
  type BriefLine,
  buildCompanySnapshot,
  buildInterviewBrief,
  type Citation,
  type CompanySnapshot,
  checkInterviewBrief,
  quotable,
  type SitePage,
} from "@northstar/domain";
import { HeldBack } from "@northstar/llm";
import { selectEvidence, storyEvidence } from "@northstar/profile";
import {
  type BriefSummaryInput,
  type BriefSummaryResult,
  matchRequirements,
  type SiteRead,
  type SiteRefusal,
} from "@northstar/sources";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// The interview brief (NS-283 slice 3a, CAL-005), behind Paul's session and read-only. For a
// current detection Paul confirmed, it builds the company snapshot in memory from the stored jobs
// (no site read and nothing saved on a GET), matches the job's requirements to his resume atoms
// with the Fit Score's own matcher, picks approved stories as extra proof, and runs
// checkInterviewBrief: a brief with any problem is never shown. Each line's sources are answered as
// words (a posting by its title, a resume line by its text, a story by its title), never an id.
// bin.ts wires packages/db, tests fake it.
//
// Slice 3c adds one write, only when Paul presses "Read the company's website": POST
// /interviews/brief/refresh reads the company's own home page through readCompanySite (a domain
// he entered, robots.txt first, safeFetch), saves the snapshot with that page passed unchanged
// (saveCompanySnapshot checks its host and every quote again), and answers the brief built with
// it. Nothing reads a site in the background.

// Approved stories picked as proof per matched requirement, beside the matched atom.
export const STORIES_PER_MATCH = 2;

export type BriefPorts = {
  interviews: () => Promise<StoredInterview[]>;
  // The application's job and company; null when either is missing.
  target: (applicationId: string) => Promise<{ jobId: string; companyId: string } | null>;
  // The company's name and its ready jobs; null for an unknown company.
  jobs: (companyId: string) => Promise<SnapshotJobsRead | null>;
  // The current resume import's atoms; null before any import.
  profile: () => Promise<ScoringProfile | null>;
  stories: () => Promise<StoryView[]>;
  // The site refresh (slice 3c); without it the refresh endpoint isn't served.
  site?: SitePorts;
  // The model summary (slice 6): summarizeBrief through the API's gateway, bound only while
  // INTERVIEW_BRIEF_SUMMARY is on. Without it the summary endpoint isn't served. Throws HeldBack
  // when the route's switch, the anthropic breaker or the spend cap holds the call.
  summarize?: (input: BriefSummaryInput) => Promise<BriefSummaryResult>;
};

export type SitePorts = {
  // The company's domains Paul entered, in their stored order.
  domains: (companyId: string) => Promise<string[]>;
  // readCompanySite for one domain: never throws for the site's own failures.
  read: (domain: string) => Promise<SiteRead>;
  save: (input: {
    companyId: string;
    snapshot: CompanySnapshot;
    site: SitePage;
  }) => Promise<{ ok: true; value: { stored: boolean } } | { ok: false; error: SaveSnapshotError }>;
};

// The most domains one refresh reads, in order, stopping at the first that reads. Each read can
// take three fetches of up to 20 seconds (5 s of DNS, then 15 s: robots.txt, the page, the www
// name's robots.txt), so two take at most about 120 s, under the web page's 130-second limit.
export const SITE_TRIES = 2;

// The reasons a refresh answers for the site, beside "read". The same words as SiteRefusal.
const SITE_RESULTS = [
  "read",
  "invalid_domain",
  "shared_domain",
  "terms",
  "robots_disallow",
  "robots_unreadable",
  "http_error",
  "not_html",
  "off_domain",
  "empty",
  "fetch_refused",
  "unreachable",
] as const satisfies readonly ("read" | SiteRefusal)[];
// Every SiteRefusal is listed: a new one fails the typecheck here, never a refresh at run time.
const _everyRefusal: Exclude<SiteRefusal, (typeof SITE_RESULTS)[number]> extends never
  ? true
  : false = true;
void _everyRefusal;

const SECTIONS = ["role", "about", "roles", "stack", "match", "gap"] as const;

const Source = z.object({
  kind: z.enum(["posting", "site", "resume", "story"]),
  // The posting's job title, the site page's URL, the resume line or the story's title.
  label: z.string(),
});

const Brief = z.object({
  company: z.string(),
  // Whether "Summarize it" works here (slice 6): the summary setting is on.
  canSummarize: z.boolean(),
  // Requirements left out because they hold hidden characters or run over 300 characters: they
  // can't be quoted safely, and one of them must not keep the rest of the brief from Paul.
  leftOut: z.number(),
  // Whether a resume is imported (#794): with none, nothing can match, and the page says to add one.
  hasResume: z.boolean(),
  lines: z.array(
    z.object({ section: z.enum(SECTIONS), text: z.string(), sources: z.array(Source) }),
  ),
});

const Refreshed = z.object({
  // "read" when a page of the company's own site was read and quoted, else why not.
  site: z.enum(SITE_RESULTS),
  // Whether a new snapshot version was stored (false when nothing changed or nothing was read).
  saved: z.boolean(),
  brief: Brief,
});

// The model summary (slice 6): the sentences the check kept, each with the text of the brief
// lines it cites, exactly as they were sent to the model, so the page shows those lines under it
// without matching numbers to a brief it may have read differently (a site refresh adds lines);
// or why there is none.
const Summary = z.object({
  outcome: z.enum([
    "summarized",
    "no_lines",
    "unchecked_lines",
    "refused",
    "truncated",
    "invalid_output",
  ]),
  sentences: z.array(z.object({ text: z.string(), from: z.array(z.string()) })),
  // Sentences the check refused: dropped, never shown.
  dropped: z.number().int().min(0),
});

type Line = z.infer<typeof Brief>["lines"][number];
type Failure = { ok: false; status: 404 | 409; error: string };
type Target = { read: SnapshotJobsRead; jobId: string; companyId: string };

// The interview's company and job, after the checks both endpoints share.
async function briefTarget(ports: BriefPorts, detectionId: string): Promise<Target | Failure> {
  const interview = (await ports.interviews()).find((i) => i.detectionId === detectionId);
  if (!interview) return { ok: false, status: 404, error: "not_found" };
  // A detection comes from an unauthenticated invite: only one Paul confirmed gets a brief.
  if (interview.decision !== "confirmed") return { ok: false, status: 409, error: "not_confirmed" };
  const target = await ports.target(interview.applicationId);
  const read = target ? await ports.jobs(target.companyId) : null;
  const job = read?.jobs.find((j) => j.id === target?.jobId);
  // A job no longer ready (or without a company) has nothing to brief from.
  if (!target || !read || !job) return { ok: false, status: 404, error: "no_job" };
  return { read, jobId: job.id, companyId: target.companyId };
}

export function interviewBriefEndpoints(ports: BriefPorts): AnyEndpoint[] {
  const canSummarize = ports.summarize !== undefined;
  const brief = endpoint({
    method: "GET",
    path: "/interviews/brief",
    auth: "session",
    input: z.object({ detectionId: z.uuid() }),
    output: Brief,
    handler: async ({ detectionId }) => {
      try {
        const t = await briefTarget(ports, detectionId);
        if ("ok" in t) return t;
        const built = buildBrief(t.read, t.jobId, await ports.profile(), await ports.stories());
        if (built === null) return { ok: false, status: 503, error: "brief_unchecked" };
        return {
          ok: true,
          body: { company: postingText(t.read.company), canSummarize, ...built },
        };
      } catch {
        // An unreadable store says so; it never reads as an empty brief.
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  const own = [brief, ...summaryEndpoint(ports)];
  const site = ports.site;
  if (!site) return own;
  // One refresh at a time in this process: a double press reads the site once.
  let running = false;
  const refresh = endpoint({
    method: "POST",
    path: "/interviews/brief/refresh",
    auth: "session",
    input: z.object({ detectionId: z.uuid() }),
    output: Refreshed,
    handler: async ({ detectionId }) => {
      if (running) return { ok: false, status: 409, error: "busy" };
      running = true;
      try {
        const t = await briefTarget(ports, detectionId);
        if ("ok" in t) return t;
        // Only a domain Paul entered for this company is ever read.
        const domains = (await site.domains(t.companyId)).slice(0, SITE_TRIES);
        if (domains.length === 0) return { ok: false, status: 409, error: "no_domain" };
        let result: SiteRead = { ok: false, reason: "invalid_domain" };
        for (const domain of domains) {
          result = await site.read(domain);
          if (result.ok) break;
        }
        const page = result.ok ? result.page : null;
        // Build and check the brief with the page first: a brief the check refuses stores nothing.
        const profile = await ports.profile();
        const stories = await ports.stories();
        const built = buildBrief(t.read, t.jobId, profile, stories, page ? [page] : []);
        if (built === null) return { ok: false, status: 503, error: "brief_unchecked" };
        let saved = false;
        if (page) {
          const snapshot = buildCompanySnapshot({
            company: t.read.company,
            jobs: t.read.jobs,
            sites: [page],
          });
          // The page exactly as readCompanySite read it: the save checks its host and quotes.
          const kept = await site.save({ companyId: t.companyId, snapshot, site: page });
          if (!kept.ok) return { ok: false, status: 503, error: "snapshot_refused" };
          saved = kept.value.stored;
        }
        return {
          ok: true,
          body: {
            site: result.ok ? "read" : result.reason,
            saved,
            brief: { company: postingText(t.read.company), canSummarize, ...built },
          },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      } finally {
        running = false;
      }
    },
  });
  return [...own, refresh];
}

// "Summarize it" (slice 6): only when Paul presses it, and only while the setting is on. The same
// checked brief as the GET (stored postings, no site read, nothing saved), summarized through the
// gateway; summarizeBrief keeps only sentences whose names and numbers its cited lines hold.
// Nothing is stored and no event is written: the gateway's call record is the trace.
function summaryEndpoint(ports: BriefPorts): AnyEndpoint[] {
  const summarize = ports.summarize;
  if (!summarize) return [];
  // One summary at a time in this process: a double press makes one model call.
  let running = false;
  return [
    endpoint({
      method: "POST",
      path: "/interviews/brief/summary",
      auth: "session",
      input: z.object({ detectionId: z.uuid() }),
      output: Summary,
      handler: async ({ detectionId }) => {
        if (running) return { ok: false, status: 409, error: "busy" };
        running = true;
        try {
          const t = await briefTarget(ports, detectionId);
          if ("ok" in t) return t;
          const built = buildBrief(t.read, t.jobId, await ports.profile(), await ports.stories());
          if (built === null) return { ok: false, status: 503, error: "brief_unchecked" };
          // The company's stored name, never a posting's; the lines exactly as the page shows them.
          const lines = built.lines.map((l) => ({ section: l.section, text: l.text }));
          const result = await summarize({ company: t.read.company, lines });
          return { ok: true, body: summaryBody(result, lines) };
        } catch (error) {
          // Held back by the route's switch, the breaker or the spend cap: try again later.
          const paused = error instanceof HeldBack;
          return { ok: false, status: 503, error: paused ? "paused" : "unavailable" };
        } finally {
          running = false;
        }
      },
    }),
  ];
}

function summaryBody(
  result: BriefSummaryResult,
  lines: BriefSummaryInput["lines"],
): z.infer<typeof Summary> {
  if (result.kind === "summarized") {
    // Each cited line's text from the very lines the model saw (summaryProblems already refused a
    // sentence citing a line that doesn't exist), once each, in the order cited.
    const sentences = result.sentences.map((s) => ({
      text: s.text,
      from: [...new Set(s.lines)]
        .map((n) => lines[n - 1]?.text)
        .filter((t): t is string => t !== undefined),
    }));
    return { outcome: "summarized", sentences, dropped: result.dropped };
  }
  // "off" can't happen: the endpoint exists only while the setting is on, and bin.ts turns the
  // route on with it. Read as nothing to summarize rather than a code the page doesn't know.
  const outcome = result.reason === "off" ? "no_lines" : result.reason;
  return { outcome, sentences: [], dropped: 0 };
}

// The checked brief's lines in words and how many requirements were left out, or null when
// checkInterviewBrief finds any problem (the check stays the backstop: nothing unchecked is shown).
export function buildBrief(
  read: SnapshotJobsRead,
  jobId: string,
  profile: ScoringProfile | null,
  stories: readonly StoryView[],
  // Pages of the company's own site read for this brief (slice 3c), quoted in its about lines.
  sites: readonly SitePage[] = [],
): { lines: Line[]; leftOut: number; hasResume: boolean } | null {
  const job = read.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  // A requirement that can't be quoted (a soft hyphen from the ATS's HTML, a run-on paragraph)
  // is left out and counted, so it fails small instead of refusing the whole brief.
  const requirements = job.requirements.filter(quotable);
  const snapshot = buildCompanySnapshot({ company: read.company, jobs: read.jobs, sites });
  const atoms = profile?.atoms ?? [];
  const { matched, unmatched } = matchRequirements(
    requirements.map((text) => ({ text, kind: "must" as const })),
    profile ?? { sourceId: "", atoms: [], skills: [] },
  );
  // Stories are picked by their four parts only: a story's title is no evidence (NS-265).
  const storyItems = stories.map(storyEvidence).map((s) => ({ ...s, text: s.checkText ?? s.text }));
  const brief = buildInterviewBrief({
    job,
    snapshot,
    matched: matched.map((m) => ({
      requirement: m.requirement,
      proof: [
        { source: "atom", id: m.atomId } satisfies Citation,
        ...selectEvidence(m.requirement, storyItems, STORIES_PER_MATCH).map(
          (s): Citation => ({ source: "story", id: s.id }),
        ),
      ],
    })),
    gaps: unmatched.map((u) => u.requirement),
  });
  const problems = checkInterviewBrief(brief, {
    company: read.company,
    jobs: read.jobs,
    atomIds: new Set(atoms.map((a) => a.id)),
    storyIds: new Set(stories.map((s) => s.id)),
    sites,
  });
  if (problems.length > 0) return null;
  const titles = new Map(read.jobs.map((j) => [j.id, j.title]));
  const atomText = new Map(atoms.map((a) => [a.id, a.what]));
  const storyTitle = new Map(stories.map((s) => [s.id, s.title]));
  const label = (c: Citation): z.infer<typeof Source> => {
    if (c.source === "job") return { kind: "posting", label: postingText(titles.get(c.id) ?? "") };
    if (c.source === "site") return { kind: "site", label: postingText(c.id) };
    if (c.source === "atom") return { kind: "resume", label: atomText.get(c.id) ?? "" };
    return { kind: "story", label: storyTitle.get(c.id) ?? "" };
  };
  const lines = brief.lines.map((l: BriefLine) => ({
    section: l.section,
    // Posting or site text, shown back only. The check already held every line to `quotable` (no
    // hidden characters, at most 300 characters) or to a fixed stack term, so it is shown whole.
    text: l.text,
    sources: l.cites.map(label),
  }));
  return {
    lines,
    leftOut: job.requirements.length - requirements.length,
    // An import with no lines counts as none: nothing could match it either.
    hasResume: atoms.length > 0,
  };
}
