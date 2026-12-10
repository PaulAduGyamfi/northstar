import { z } from "zod";
import { DOMAINS_HREF } from "./company-domains";

// The interview brief on /interviews (NS-283 slice 3b, CAL-005): the API's GET /interviews/brief
// answer and its words. The API builds the brief only from stored jobs, Paul's resume lines and
// his approved stories, and shows it only when checkInterviewBrief passes, so every line here
// already cites its source. Posting text is shown as text, never as HTML.

const SECTIONS = ["role", "about", "roles", "stack", "match", "gap"] as const;

const Source = z.object({
  kind: z.enum(["posting", "site", "resume", "story"]),
  label: z.string(),
});
export type BriefSource = z.infer<typeof Source>;

export const BriefBody = z.object({
  company: z.string(),
  // Whether "Summarize it" works (NS-283 slice 6): the summary setting is on.
  canSummarize: z.boolean(),
  leftOut: z.number(),
  // Whether a resume is imported (#794). An older API leaves it out: then nothing changes.
  hasResume: z.boolean().default(true),
  lines: z.array(
    z.object({ section: z.enum(SECTIONS), text: z.string(), sources: z.array(Source) }),
  ),
});
export type BriefBody = z.infer<typeof BriefBody>;

// Where a line comes from, in words. A posting is named by its job's title.
export function sourceWords(source: BriefSource): string {
  if (source.kind === "posting") {
    return source.label === "" ? "From the job posting" : `From the job posting: ${source.label}`;
  }
  if (source.kind === "site") return "From the company's own website";
  if (source.kind === "resume") {
    return source.label === "" ? "A line on your resume" : `Your resume: ${source.label}`;
  }
  return source.label === "" ? "One of your stories" : `Your story: ${source.label}`;
}

export type BriefItem = { text: string; sources: string[] };
// `chips`: a short list of names (other jobs, tools) shown side by side rather than one per row.
export type BriefSection = { heading: string; items: BriefItem[]; chips: boolean };

// Each part of the brief, in the order Paul reads it, with its heading.
const HEADINGS: Record<(typeof SECTIONS)[number], string> = {
  role: "The job",
  about: "About the company",
  match: "What you can point to",
  gap: "What to get ready for",
  roles: "Other open jobs there",
  stack: "Tools their postings name",
};
const ORDER = ["role", "about", "match", "gap", "roles", "stack"] as const;

// The brief as sections to show. A section with no lines is left out. Sources are shown only where
// they tell Paul something: the role, other jobs, tools and gaps all come from the job's postings.
export function briefSections(brief: BriefBody): BriefSection[] {
  const sections: BriefSection[] = [];
  for (const section of ORDER) {
    const lines = brief.lines.filter((l) => l.section === section);
    if (lines.length === 0) continue;
    const showSources = section === "about" || section === "match";
    sections.push({
      heading: HEADINGS[section],
      chips: section === "roles" || section === "stack",
      items: lines.map((l) => ({
        text: l.text,
        // The same words twice (two postings with one title, a story cited twice) show once.
        sources: showSources ? [...new Set(l.sources.map(sourceWords))] : [],
      })),
    });
  }
  return sections;
}

// The API's POST /interviews/brief/refresh answer (slice 3c): whether the company's own website
// was read, whether a new snapshot was kept, and the brief built with it.
export const SITE_RESULTS = [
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
] as const;
export type SiteResult = (typeof SITE_RESULTS)[number];

export const RefreshedBody = z.object({
  site: z.enum(SITE_RESULTS),
  saved: z.boolean(),
  brief: BriefBody,
});

// A site read can take three 20-second fetches for each of two web addresses: wait long enough.
export const SITE_REFRESH_TIMEOUT_MS = 130_000;

export const REFRESH_LABEL = "Read the company's website";

// Why the company's website wasn't read, in words. The brief still shows, from postings only.
export function siteWords(result: Exclude<SiteResult, "read">): string {
  if (result === "robots_disallow") {
    return "The company's website asks tools like Northstar not to read it, so it wasn't read.";
  }
  if (result === "terms" || result === "shared_domain" || result === "invalid_domain") {
    return "That web address isn't one Northstar reads, so the website wasn't read.";
  }
  if (result === "off_domain") {
    return "The company's website sent Northstar to another site, so nothing from it is shown.";
  }
  if (result === "not_html" || result === "empty") {
    return "The company's home page had no text Northstar could quote.";
  }
  return "The company's website didn't answer. Try again later.";
}

// What the brief says before its sections: whose brief it is, and anything left out. `site` is
// what the last "Read the company's website" press found, if Paul pressed it. Whether the site is
// named comes from the brief's own lines: a page read with nothing to quote isn't claimed.
export function briefIntro(brief: BriefBody, site: SiteResult | null = null): string[] {
  const quotesSite = brief.lines.some((l) => l.sources.some((s) => s.kind === "site"));
  const lines: string[] = [];
  if (quotesSite) {
    lines.push(
      `Built from job postings at ${brief.company}, its own website and your own resume and stories.`,
    );
  } else if (site === null) {
    lines.push(
      `Built from job postings at ${brief.company} and your own resume and stories. Nothing was looked up online.`,
    );
  } else {
    lines.push(`Built from job postings at ${brief.company} and your own resume and stories.`);
    lines.push(
      site === "read"
        ? "Northstar read the company's website, but it said nothing to quote here."
        : siteWords(site),
    );
  }
  if (!brief.hasResume) {
    lines.push("Add your resume, and Northstar matches it to this job's must-haves.");
  } else if (!brief.lines.some((l) => l.section === "match")) {
    lines.push("Nothing on your resume matches this job's must-haves yet.");
  }
  if (brief.leftOut === 1) {
    lines.push("One must-have was left out because its text couldn't be shown safely.");
  } else if (brief.leftOut > 1) {
    lines.push(
      `${brief.leftOut} must-haves were left out because their text couldn't be shown safely.`,
    );
  }
  return lines;
}

// Why no brief came back, in words. Never the server's code.
export function briefProblem(status: number, error: unknown): string {
  if (status === 401) return "You've been signed out. Sign in again, then try again.";
  if (error === "not_confirmed") return "Confirm this interview first, then ask for its brief.";
  if (error === "no_job")
    return "The job for this interview isn't saved as ready, so there's no brief.";
  if (error === "not_found") return "This interview isn't there anymore. Reload the page.";
  if (error === "no_domain") {
    return "Northstar only reads a website you saved for this company, and none is saved yet.";
  }
  if (error === "busy") return "Northstar is already reading a website. Try again in a minute.";
  if (error === "snapshot_refused" || error === "brief_unchecked") {
    return "Northstar couldn't check every line of this brief, so it isn't shown.";
  }
  return "The brief couldn't be read right now. Try again in a minute.";
}

// With no resume imported, the brief links to adding one (#794).
export function resumeLink(brief: BriefBody): { href: string; text: string } | null {
  return brief.hasResume ? null : { href: "/settings/resume", text: "Add your resume" };
}

// Where Paul saves a company's web address, offered when a press finds none saved (NS-369).
export function refreshLink(error: unknown): { href: string; text: string } | null {
  return error === "no_domain"
    ? { href: DOMAINS_HREF, text: "Add the company's web address" }
    : null;
}

// Why a "Read the company's website" press changed nothing, in words. The brief already on screen
// stays, so a check that failed says the brief is unchanged, not that it isn't shown.
export function refreshProblem(status: number, error: unknown): string {
  if (error === "snapshot_refused" || error === "brief_unchecked") {
    return "Northstar couldn't check what the website says, so the brief is unchanged.";
  }
  return briefProblem(status, error);
}

// Only a confirmed interview gets a brief: an invite can come from anyone.
export const hasBrief = (decision: "confirmed" | "dismissed" | null): boolean =>
  decision === "confirmed";

// The brief's short summary (NS-283 slice 6): POST /interviews/brief/summary, only on Paul's
// press. The API kept only sentences whose names and numbers their cited lines hold, and answers
// each with those lines' text exactly as the model saw them, so the page shows what each
// sentence rests on without matching numbers to the brief on screen (which a website read can
// have changed).
export const SummaryBody = z.object({
  outcome: z.enum([
    "summarized",
    "no_lines",
    "unchecked_lines",
    "refused",
    "truncated",
    "invalid_output",
  ]),
  sentences: z.array(z.object({ text: z.string(), from: z.array(z.string()) })),
  dropped: z.number().int().min(0),
});
export type SummaryBody = z.infer<typeof SummaryBody>;

export const SUMMARIZE_LABEL = "Summarize it";
// The route's own limit is a minute; the press may wait for one retry.
export const SUMMARY_TIMEOUT_MS = 130_000;
// Said once above the sentences: who wrote them, and what the lines under them are.
// The summary is made from the job postings' lines only, never the website's (the API rebuilds the
// brief from stored postings; a website read isn't stored), so it says so.
export const SUMMARY_NOTE =
  "AI wrote this from the job postings in the brief. Under each sentence are the lines it rests on.";

export type SummarySentence = { text: string; from: string[] };
export type SummaryView = { note: string | null; sentences: SummarySentence[] };

// The summary in words: each sentence with the brief lines it cites, word for word. A sentence
// with no cited line isn't shown: nothing would back it on screen.
export function summaryView(summary: SummaryBody): SummaryView {
  const sentences = summary.sentences
    .map((s) => ({ text: s.text, from: [...new Set(s.from)] }))
    .filter((s) => s.from.length > 0);
  const left = summary.sentences.length - sentences.length + summary.dropped;
  if (summary.outcome === "summarized" && sentences.length > 0) {
    const skipped =
      left === 0
        ? null
        : left === 1
          ? "One sentence was left out because the brief doesn't back it."
          : `${left} sentences were left out because the brief doesn't back them.`;
    return { note: skipped ? `${SUMMARY_NOTE} ${skipped}` : SUMMARY_NOTE, sentences };
  }
  return { note: noSummaryWords(summary.outcome), sentences: [] };
}

function noSummaryWords(outcome: SummaryBody["outcome"]): string {
  if (outcome === "no_lines") return "This brief has nothing to sum up yet.";
  if (outcome === "unchecked_lines") {
    return "Northstar couldn't check every line of this brief, so it didn't ask for a summary.";
  }
  // Every sentence was left out, or the model gave nothing Northstar could check.
  return "Northstar couldn't get a summary it can check against the brief. Try again later.";
}

// Why a "Summarize it" press gave nothing, in words. Never the server's code.
export function summaryProblem(status: number, error: unknown): string {
  if (error === "paused") {
    return "Summaries are paused right now. The Status page says why.";
  }
  if (error === "busy") return "Northstar is already writing a summary. Try again in a minute.";
  if (error === "unavailable")
    return "The summary couldn't be made right now. Try again in a minute.";
  return briefProblem(status, error);
}
