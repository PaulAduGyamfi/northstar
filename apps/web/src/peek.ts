import { chipOf } from "./applications";
import { blockerLinks } from "./auto-submit-blockers";
import { BROWSER_SAW_ID, safeHref } from "./handoffs";
import { jobPage } from "./jobs";
import { type ApplicationView, BAND_WORDS, type FitBand } from "./pipeline";
import { ALL_QUESTION_CODES, needsLinks } from "./progress";

// The peek drawer (NS-366, issue 746), as plain code: the actions it offers for one application.
// Only actions the app already has: links to its own pages, the job posting, Review, and the
// typed-answer form (drawn by the drawer itself). Nothing here approves or sends.

export type PeekAction =
  | { kind: "page"; href: string; label: string }
  // A page outside Northstar: https only (safeHref), opened in a new tab.
  | { kind: "outside"; href: string; label: string };

export function peekActions(app: ApplicationView, postingUrl: string | null): PeekAction[] {
  const base = `/pipeline/${encodeURIComponent(app.applicationId)}`;
  const chip = chipOf(app);
  const actions: PeekAction[] = [];
  const seenPages = new Set<string>();
  const addPage = (href: string, label: string) => {
    if (seenPages.has(href)) return;
    seenPages.add(href);
    actions.push({ kind: "page", href, label });
  };
  if (chip === "sent" || chip === "interview") {
    addPage(`${base}#what-was-sent`, "See what was sent");
  }
  if (app.status === "in_process") addPage("/interviews", "View interviews");
  if (app.status === "awaiting_approval") {
    if (app.blocker?.stage !== "approved_waiting") {
      addPage("/approvals", "Approve it in Review");
    }
    if (app.blocker) {
      for (const link of blockerLinks(app.blocker)) addPage(link.href, link.label);
    }
  }
  if (app.progress?.step === "not_started") {
    addPage("/settings/features", "Turn on preparing applications");
  }
  if (app.progress?.step === "not_running") {
    addPage("/health", "Check Status");
  }
  if (app.progress?.step === "your_hands") {
    addPage("/#needs-your-hands", "Finish it yourself");
  }
  if (
    app.status === "needs_human" ||
    (app.status === "withdrawn" && app.skipReason === "captcha")
  ) {
    addPage(`${base}#${BROWSER_SAW_ID}`, "See what the browser saw");
  }
  // What else it needs, each linked to the page that fixes it; its questions are answered in the
  // drawer itself, so their page isn't offered twice.
  for (const link of needsLinks(app.progress?.needs ?? null, app.applicationId)) {
    if (!link.href.endsWith("/answers")) addPage(link.href, link.label);
  }
  // The job's own page (the job queue, slice 1): its description, pay and fit.
  if (app.jobId !== undefined) {
    addPage(jobPage(app.jobId), "See the job");
  }
  const posting = postingUrl ? safeHref(postingUrl) : null;
  if (posting) actions.push({ kind: "outside", href: posting, label: "Open the job posting" });
  addPage(base, "Open the full page");
  return actions;
}

// What comes next once an application has gone out (#574's walkthrough: a sent drawer ended at
// "Sent" and never said what follows). Null while it is still on its way or closed.
export function nextAfterSent(app: ApplicationView): string | null {
  // An offer is the company's move to answer, not an interview to get ready for.
  if (app.status === "offer") return null;
  const chip = chipOf(app);
  if (chip === "sent") return "Next: when the company writes back, you'll see it in your Inbox.";
  if (chip === "interview") return "Next: get ready for the interview. Open Interviews in Inbox.";
  return null;
}

// Whether the drawer should ask for the questions, settings or blocked fields it stopped on.
export function asksQuestions(app: ApplicationView): boolean {
  const needs = app.progress?.needs;
  return needs != null && ALL_QUESTION_CODES.some((code) => Object.hasOwn(needs, code));
}

// The match pill: the API's own band in words, never made up. A bare "Fit 82" meant nothing to
// the walkthrough's 13-year-old (#574 item 14); the job's own page keeps the number.
export function fitWords(band: FitBand | null): string | null {
  return band === null ? null : BAND_WORDS[band];
}

// A row's link opens the drawer on a plain click; a click with a modifier key or another button
// keeps the link's own behaviour (a new tab, a new window), and without script it is a link.
export type ClickLike = {
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  preventDefault: () => void;
};

export function opensPeek(event: ClickLike): boolean {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  event.preventDefault();
  return true;
}
