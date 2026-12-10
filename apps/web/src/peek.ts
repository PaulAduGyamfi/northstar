import { chipOf } from "./applications";
import { safeHref } from "./handoffs";
import { jobPage } from "./jobs";
import { type ApplicationView, BAND_WORDS, type FitBand } from "./pipeline";
import { needsLinks } from "./progress";

// The peek drawer (NS-366, issue 746), as plain code: the actions it offers for one application.
// Only actions the app already has: links to its own pages, the job posting, To approve, and the
// typed-answer form (drawn by the drawer itself). Nothing here approves or sends.

export type PeekAction =
  | { kind: "page"; href: string; label: string }
  // A page outside Northstar: https only (safeHref), opened in a new tab.
  | { kind: "outside"; href: string; label: string };

export function peekActions(app: ApplicationView, postingUrl: string | null): PeekAction[] {
  const base = `/pipeline/${encodeURIComponent(app.applicationId)}`;
  const chip = chipOf(app);
  const actions: PeekAction[] = [];
  if (chip === "sent" || chip === "interview") {
    actions.push({ kind: "page", href: `${base}#what-was-sent`, label: "See what was sent" });
  }
  if (app.status === "awaiting_approval") {
    actions.push({ kind: "page", href: "/approvals", label: "Approve it in To approve" });
  }
  if (app.progress?.step === "your_hands") {
    actions.push({ kind: "page", href: "/#needs-your-hands", label: "Finish it yourself" });
  }
  // What else it needs, each linked to the page that fixes it; its questions are answered in the
  // drawer itself, so their page isn't offered twice.
  for (const link of needsLinks(app.progress?.needs ?? null, app.applicationId)) {
    if (!link.href.endsWith("/answers")) actions.push({ kind: "page", ...link });
  }
  // The job's own page (the job queue, slice 1): its description, pay and fit.
  if (app.jobId !== undefined) {
    actions.push({
      kind: "page",
      href: jobPage(app.jobId),
      label: "See the job",
    });
  }
  const posting = postingUrl ? safeHref(postingUrl) : null;
  if (posting) actions.push({ kind: "outside", href: posting, label: "Open the job posting" });
  actions.push({ kind: "page", href: base, label: "Open the full page" });
  return actions;
}

// What comes next once an application has gone out (#574's walkthrough: a sent drawer ended at
// "Sent" and never said what follows). Null while it is still on its way or closed.
export function nextAfterSent(app: ApplicationView): string | null {
  // An offer is the company's move to answer, not an interview to get ready for.
  if (app.status === "offer") return null;
  const chip = chipOf(app);
  if (chip === "sent") return "Next: when the company writes back, you'll see it in your Inbox.";
  if (chip === "interview") return "Next: get ready for the interview. Interviews are under More.";
  return null;
}

// Whether the drawer should ask for the questions Paul can answer in it.
export function asksQuestions(app: ApplicationView): boolean {
  return app.progress?.needs != null && Object.hasOwn(app.progress.needs, "no_bank_answer");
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
