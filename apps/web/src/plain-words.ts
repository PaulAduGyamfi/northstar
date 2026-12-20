// Plain words (NS-292 slice 4, #493): the everyday names the pages use for Northstar's own codes,
// so no one has to know what "source:greenhouse" or "worker:pipeline" means.

// A browser call that got no answer: what happened and what to do, never a component's name.
export const REACH_FAILED = "Couldn't reach Northstar. Try again in a minute.";

// The tables and functions below are an exact copy of packages/domain/src/part-names.ts
// (NS-308): the API's feed lines use that one, and this app doesn't depend on that package.
// part-names-parity.test.ts holds the two together, so change both.

// The fallback for a code this table doesn't know: never the code itself.
export const UNKNOWN_PART = "A part of Northstar";
// The fallback for a job site this table doesn't know.
export const UNKNOWN_SITE = "a job site";

// Fixed parts of Northstar, by their code: kill switches (RES-008), breakers (RES-002) and the
// worker's pools (NS-225).
export const PARTS: Record<string, string> = {
  auto_apply: "Sending applications",
  outreach_send: "Putting outreach notes in Gmail drafts",
  inbox_auto_label: "Labelling your email",
  push: "Notifications",
  vault: "Saved passwords",
  gmail: "Your Gmail",
  gmail_drafts: "Gmail drafts",
  gmail_labels: "Gmail labels",
  calendar: "Your Google Calendar",
  calendar_writes: "Adding prep time to your calendar",
  google_reads: "Reading your Gmail and Calendar on its own",
  google_writes: "Putting approved drafts and prep time in Gmail and Calendar",
  account_create: "Creating accounts on job sites",
  publish: "Sharing your Career DNA card",
  google: "Your Google sign-in",
  anthropic: "AI help (Claude)",
  "anthropic-preview": "AI help for the public preview (Claude)",
  openai: "Spotting duplicate jobs",
  "worker:pipeline": "Background work",
  "worker:apply-browser": "Filling in applications",
  "google:grant": "Gmail and Calendar",
  "scoring:resume": "Your resume",
  "scoring:preferences": "What jobs you want",
};

// A job site by its code (ATS_KINDS and WATCH_KINDS in packages/db), as people know it.
export const SITES: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  smartrecruiters: "SmartRecruiters",
  workable: "Workable",
  workday: "Workday",
  hn_hiring: "a monthly hiring list",
  feed: "job lists and alert emails",
};

// What each model route does for Paul (its `agent:<route>` switch), by the route's name: one per
// folder in packages/prompts/prompts, plus the embedding route and the email status step.
export const ROUTES: Record<string, string> = {
  "answer-draft": "Drafting answers to application questions",
  "career-dna-preview": "Reading visitors' resumes for the free preview",
  "cover-letter": "Drafting cover letters",
  "form-map": "Matching form fields to your saved answers",
  "interview-brief-summary": "Summing up your interview briefs",
  "job-extract": "Reading job postings",
  "job-match": "Matching jobs to your experience",
  "mail-classify": "Sorting your email",
  "outreach-draft": "Drafting notes to people at companies",
  "positioning-thesis": "Writing your one-line pitch",
  "profile-copy-draft": "Drafting your profile copy",
  "profile-extract": "Reading your resume",
  "question-confirm": "Matching application questions",
  "recruiter-extract": "Reading recruiter emails",
  "reply-draft": "Drafting email replies",
  "resume-tailor": "Tailoring your resume",
  "story-draft": "Drafting your stories",
  "course-section-skills": "Finding skills in course topics",
  "coursework-skills": "Finding skills in class topics",
  "udemy-section-skills": "Reading your course sections for skills",
  "verification-extract": "Reading email codes",
  "job-embed": "Spotting duplicate jobs",
  // Not model routes: the built-in rules that say yes for Paul to fixed-text items (NS-408,
  // ADR-0053), each paused by its own switch.
  "auto-prep-plan": "Saying yes to interview prep time for you",
  "auto-follow-up": "Saying yes to follow-up emails for you",
  "auto-recruiter-reply": "Saying yes to replies to recruiters for you",
  // Not a model route: the step that moves an application from its email (NS-335).
  "mail-status": "Moving applications from your email",
  // Not a model route: the built-in rule that sends an application made only from Paul's own
  // details without asking (NS-407, ADR-0050).
  "profile-send": "Sending applications made only from your details",
  // NS-552 (ADR-0093): that rule on one job site, off until Paul turns it on.
  "profile-send.greenhouse": "Sending applications made only from your details on Greenhouse",
  "profile-send.lever": "Sending applications made only from your details on Lever",
  "profile-send.ashby": "Sending applications made only from your details on Ashby",
  // NS-522 (ADR-0080): the extension filling an application you got ready for it.
  "one-click-fill": "Filling an application in one click from the extension",
};

// Own keys only, so "constructor" or "toString" never reach Object's prototype.
const own = (table: Record<string, string>, key: string): string | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

// A job site's name, or plain words when it isn't one this table knows.
export const siteName = (code: string): string => own(SITES, code) ?? UNKNOWN_SITE;

// The name a person sees for one part of Northstar, from its code.
export function partName(code: string): string {
  const fixed = own(PARTS, code);
  if (fixed) return fixed;
  const [kind, rest = ""] = code.split(/:(.*)/s);
  // Boards Northstar found itself have their own breaker per site (NS-330), "<site>:found".
  if (kind === "source" && rest.endsWith(":found")) {
    return `New jobs from companies Northstar found on ${siteName(rest.slice(0, -":found".length))}`;
  }
  // Saved jobs' descriptions read again have their own breaker per site (#794), "<site>:details".
  if (kind === "source" && rest.endsWith(":details")) {
    return `Reading job descriptions from ${siteName(rest.slice(0, -":details".length))}`;
  }
  if (kind === "source") return `New jobs from ${siteName(rest)}`;
  if (kind === "adapter") return `Applying on ${siteName(rest)}`;
  if (kind === "ats") return `${capitalize(siteName(rest))} application pages`;
  if (kind === "agent") return own(ROUTES, rest) ?? "AI help";
  // A board's code ends in its watch id, which means nothing to a person: name its site only.
  if (kind === "board") return `A job board on ${siteName(rest.split(":")[0] ?? "")}`;
  return UNKNOWN_PART;
}

const capitalize = (s: string) => (s === "" ? s : s[0]?.toUpperCase() + s.slice(1));

// An employer account by its key, "<site>:<employer>" (the vault's tenant key), as words:
// "acme on Workday". The key itself is never shown.
export function accountName(key: string): string {
  const [ats = "", employer = ""] = key.split(/:(.*)/s);
  return employer === ""
    ? siteName(ats)
    : `${employer.replaceAll(/[-_]/g, " ")} on ${siteName(ats)}`;
}
