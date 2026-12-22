import { z } from "zod";
import type { ApplicationView } from "./pipeline";
import { siteAnswerLines } from "./site-answer";

// "Finish it yourself" ("Needs your hands" before NS-328 slice 4l) on Activity (NS-121, APPLY-006,
// ACC-007): the applications a CAPTCHA, sign-in or verification step stopped, and since NS-383 any
// other stop only Paul can finish, from the API's GET /handoffs, and the plain decisions about how
// each shows. Northstar never solves a challenge (ADR-0003); Paul opens the page himself.

const Item = z.object({
  handoffId: z.string(),
  applicationId: z.string(),
  ats: z.string(),
  reason: z.string(),
  applyUrl: z.string(),
  // `account`: an account step stopped before the form was opened (NS-322); absent reads as form.
  stage: z.string().optional(),
  // Whether submit was pressed or may have been (the wording sweep, 2026-12-10); absent reads as
  // pressed, so an older server never loses the warning.
  pressed: z.boolean().optional(),
  createdAt: z.string(),
  // Optional job title and company so Finish it yourself cards name which job stopped.
  jobTitle: z.string().nullable().optional(),
  company: z.string().nullable().optional(),
  // Fixed diagnostic step/outcome codes so the card can tell a timeout from a page read failure.
  diagnosticSteps: z.array(z.object({ step: z.string(), outcome: z.string() })).optional(),
  // What the job site answered (NS-562), a code the page words itself; on a stop that may have gone
  // out (NS-602 slice 2). Read as text: an unknown code reads as unreadable, never shown raw.
  siteAnswer: z.string().optional(),
  // Only on a stop for required fields (NS-361): the labels the form still needs, and how many more.
  missing: z.object({ labels: z.array(z.string()), others: z.number().int().min(0) }).optional(),
});
export type HandoffItem = z.infer<typeof Item>;
// `extensionReady` (NS-432): whether Pre-fill can work at all. Optional so an older API still reads
// (then no Pre-fill is offered).
export const HandoffsBody = z.object({
  extensionReady: z.boolean().optional(),
  // NS-602: whether one-click filling is on. An older API that doesn't say reads as off.
  oneClickOn: z.boolean().optional(),
  items: z.array(Item),
});

// Activity can show several cards at once. Finishing one request must leave
// every other pending card disabled and its retry indicator visible.
export type PendingAction = "retry" | "other";
export function handoffPending(
  pending: ReadonlyMap<string, PendingAction>,
  { id, action }: { id: string; action: PendingAction | null },
) {
  const next = new Map(pending);
  if (action === null) next.delete(id);
  else next.set(id, action);
  return next;
}

// `prefill`: whether the card offers a pre-fill code. Since NS-411 (ADR-0051) a job site the
// general filler opened has one too: the extension fills its approved answers by their labels.
export type HandoffCard = {
  handoffId: string;
  title: string;
  // The job and company when provided, so Activity cards say which job stopped.
  jobLabel?: string;
  job?: {
    jobTitle: string;
    company: string;
    href: string;
    fit?: { score: number | null; band: ApplicationView["fitBand"] };
  };
  // Raw stop reason and diagnostic step codes, so the card can show where the browser stopped.
  reason?: string;
  diagnosticSteps?: { step: string; outcome: string }[];
  href: string | null;
  // The application's own page, at what the browser saw when it stopped (NS-358).
  sawHref: string;
  prefill: boolean;
  // Which kind of stop it is (NS-411), and the one sentence saying what Paul does next (null
  // where the card's own lines say it: the questions list, the account step, the check-first line).
  kind: HandoffKind;
  lead: string | null;
  // An account step stopped it before the form opened (NS-322 slice 3d-2d): nothing was sent,
  // and "My account is ready" sends it back to be prepared once Paul has made the account.
  account?: boolean;
  checkSubmission?: boolean;
  // NS-602 slice 2: on a card that may have gone out, what the job site answered, in fixed words,
  // always ending with "This isn't proof" (`siteAnswerLines`). Absent when the site gave none.
  siteAnswer?: string[];
  // The buttons and links that move it forward (NS-420), the first one the card's own next step.
  // "I gave up" and "See what the browser saw" are on every card besides.
  actions: CardAction[];
  // The form's questions Northstar had no answer for (NS-361), in the employer's words.
  missing?: { labels: string[]; more: string | null };
};

// The list shows one next step. The full form and stop reason stay under Other options.
export function handoffPrompt(card: HandoffCard): string {
  if (card.account) {
    if (card.kind === "code") return "Nothing was sent. Verify your account by email.";
    if (card.kind === "person_check")
      return "Nothing was sent. Complete the account check on the site.";
    return ACCOUNT_WORDS.lead;
  }
  if (card.lead === CHECK_AFTER_SEND) {
    return card.kind === "code"
      ? "The site asked for an email check after Northstar pressed send."
      : "The site asked for a human check after Northstar pressed send.";
  }
  if (card.kind === "answers") return "The form needs an answer.";
  if (card.kind === "account") return "Sign in on the job site to finish.";
  if (card.kind === "code") return "Use the code or link in your email.";
  if (card.kind === "person_check") return "Show the job site you’re a person.";
  if (card.checkSubmission && card.kind === "maybe_sent") return "No receipt yet";
  return card.reason ? stopReasonSummary(card.reason, card.diagnosticSteps) : card.title;
}

// Where Paul saves answers so the same question goes faster next time.
export const ANSWERS_HREF = "/settings/answers";
export const MISSING_WORDS = {
  lead: "Questions to answer",
  save: "Save answers for next time",
} as const;

// The count line under the labels, or the whole line when the form named none.
export function moreLine(named: number, others: number): string | null {
  if (others === 0) return null;
  if (named === 0) {
    return others === 1
      ? "The form still needs one answer."
      : `The form still needs ${others} answers.`;
  }
  return others === 1 ? "And one more." : `And ${others} more.`;
}

// The endings where the form may already have gone out, so Paul checks before he sends it again.
// "What the browser saw" (NS-358) reads the same list.
export const MAY_HAVE_GONE: readonly string[] = [
  "no_confirmation",
  "driver_error",
  "outcome_unknown",
];

// The kinds of stop a card names (NS-411): an answer Paul hasn't given, a code or link sent by
// email, a sign-in or account, a check that he's a person, a page that changed or couldn't be
// read, and a send that may have gone. Each stop reason belongs to one.
export type HandoffKind =
  | "answers"
  | "code"
  | "account"
  | "person_check"
  | "page"
  | "maybe_sent"
  | "other";

export const KIND_OF: Record<string, HandoffKind> = {
  unmapped_required: "answers",
  mfa: "code",
  login: "account",
  account: "account",
  captcha: "person_check",
  form_changed: "page",
  driver_error: "page",
  no_confirmation: "maybe_sent",
  outcome_unknown: "maybe_sent",
};

// The stop reasons (NEEDS_HUMAN_REASONS) in plain words, grouped by their kind.
export const REASONS: Record<string, string> = {
  unmapped_required: "questions Northstar has no answer for",
  mfa: "a code or link sent to your email",
  login: "a sign-in",
  account: "a sign-in or a new account",
  captcha: "a check that you're a person",
  form_changed: "the page changed",
  driver_error: "Northstar couldn't read the page",
  no_confirmation: "the site gave no clear receipt",
  outcome_unknown: "Northstar could not tell if it was sent",
  status_conflict: "the status changed before sending",
};

// What Paul does next, one sentence per kind. The kinds with their own lines on the card (the
// questions, the account step, the check-first line) have none here.
export const KIND_LEADS: Record<HandoffKind, string | null> = {
  answers: null,
  code: "Find the email from the site, then enter its code or open its link there.",
  account: "Sign in on the site yourself, then finish the form.",
  person_check:
    "Northstar never answers these. Pass it on the site yourself, then finish the form.",
  page: "See what the browser saw, then finish the form on the site.",
  maybe_sent: null,
  other: null,
};

// One step forward on a card (NS-420). `retry` is "Prepare it again": the handoff closes and
// Northstar prepares the application once more, which waits for Paul's OK again. `notSent` is his
// word that a run that pressed submit didn't go through: the server refuses a retry after a press
// without it, and the card warns him first.
export type CardAction =
  | { kind: "link"; label: string; href: string }
  | { kind: "retry"; label: string; notSent: boolean }
  | { kind: "submitted"; label: string }
  | { kind: "account_done"; label: string }
  // NS-602: arm the extension from the click, then open the job's page (ADR-0080: only a click).
  | { kind: "fill_open"; label: string; href: string };

export const CHECK_AFTER_SEND =
  "The site showed a check after send. Check the site or your email before you send it again.";

export const FORWARD_WORDS = {
  answer: "Answer it",
  verified: "I've verified it, try again",
  openSite: "Open the site",
  // NS-602: one press arms the extension and opens the job's page.
  fillOpen: "Fill it and open the site",
  retry: "Try again now",
  wentThrough: "Mark as sent",
  notSent: "Prepare again",
  submitted: "I submitted it",
  confirm: "Yes, prepare it again",
  cancel: "Not yet",
  // Keep the duplicate risk visible even before the user opens the confirmation.
  notSentWarning: "Check the site or your email to avoid applying twice.",
  retryAfter:
    "Northstar will try now or at the next pass if busy. You’ll review it before it goes out.",
} as const;

// The page where Paul answers this application's questions himself (NS-341).
export function answersHref(applicationId: string): string {
  return `/pipeline/${encodeURIComponent(applicationId)}/answers`;
}

// "Prepare it again", or after a press Paul's own "It didn't go through".
function retryAction(pressed: boolean): CardAction {
  return pressed
    ? { kind: "retry", label: FORWARD_WORDS.notSent, notSent: true }
    : { kind: "retry", label: FORWARD_WORDS.retry, notSent: false };
}

// A card's steps forward, by its kind and whether submit was pressed (or may have been).
export function cardActions(input: {
  kind: HandoffKind;
  applicationId: string;
  href: string | null;
  pressed: boolean;
  account: boolean;
  checkSubmission: boolean;
  // NS-602: the card may be filled (its `prefill`), so a person check leads with one press that
  // arms the extension and opens the page. Never where `prefill` is false.
  fill?: boolean;
}): CardAction[] {
  const { kind, href, pressed } = input;
  const submitted: CardAction = { kind: "submitted", label: FORWARD_WORDS.submitted };
  // An account step sent nothing: "My account is ready" sends it back to be prepared.
  if (input.account) return [{ kind: "account_done", label: ACCOUNT_WORDS.button }];
  // It may have gone: Paul says which.
  if (input.checkSubmission) {
    return [{ kind: "submitted", label: FORWARD_WORDS.wentThrough }, retryAction(true)];
  }
  const openSite: CardAction[] =
    href === null ? [] : [{ kind: "link", label: FORWARD_WORDS.openSite, href }];
  // NS-602 slice 2: finishing on the site by hand. "Fill it and open the site" only where filling
  // is allowed (`fill`, which is never true where the form may have gone), else "Open the site".
  const bySite: CardAction[] =
    input.fill === true && href !== null
      ? [{ kind: "fill_open", label: FORWARD_WORDS.fillOpen, href }, ...openSite]
      : openSite;
  // A clear stop: nothing was pressed, so nothing went out, and finishing by hand is safe.
  const clear = !pressed;
  switch (kind) {
    case "answers":
      // Answering in Northstar stays first; a clear stop may also be finished on the site.
      return [
        { kind: "link", label: FORWARD_WORDS.answer, href: answersHref(input.applicationId) },
        ...(clear ? bySite : []),
        retryAction(pressed),
        submitted,
      ];
    case "code":
      // Before a press, verifying the email lets the next run go on; after one, only his word.
      return pressed
        ? [...openSite, retryAction(true), submitted]
        : [
            { kind: "retry", label: FORWARD_WORDS.verified, notSent: false },
            ...openSite,
            submitted,
          ];
    case "person_check":
      // Fill and open first where filling is allowed (NS-602), only before the press, as slice 1's
      // spec said: after one the form may have gone, so a pressed check offers "Open the site"
      // alone (the security review of slice 2). "Open the site" stays as an option either way.
      return [...(clear ? bySite : openSite), retryAction(pressed), submitted];
    case "account":
      return [...openSite, retryAction(pressed), submitted];
    default:
      // A changed page, an early browser failure, or a claim closed before any press (NS-602
      // slice 2): a clear stop leads with finishing on the site. One that may have gone out never
      // reaches here (`checkSubmission` above), and any other keeps its steps.
      return [...(clear ? bySite : []), retryAction(pressed), submitted];
  }
}

// One main step on a card (NS-432): the first of `cardActions`, which moves it forward. The rest
// go under "Other options". A card that may have gone out (a "didn't go through" retry) keeps every
// step and its checks in view: hiding "Mark as sent" or the page to check would leave the
// step that can send a second application as the only one shown.
export const OTHER_OPTIONS = "Other options";
export function splitActions(actions: readonly CardAction[]): {
  main: CardAction[];
  others: CardAction[];
  checkFirst: boolean;
} {
  if (actions.some((a) => a.kind === "retry" && a.notSent)) {
    return { main: [...actions], others: [], checkFirst: true };
  }
  const [main, ...others] = actions;
  return { main: main ? [main] : [], others, checkFirst: false };
}

// A card's steps as the page lays them out. A page that changed keeps its checks in view too: its
// lead sends Paul to "See what the browser saw" first.
export function cardSteps(card: HandoffCard): ReturnType<typeof splitActions> {
  const split = splitActions(card.actions);
  // Missing answers are usually supplied in Northstar first. Keep the next step visible when
  // Paul comes back, instead of hiding Try again now under Other options.
  // Finishing on the site (NS-602 slice 2) sits under Other options there, beside the rest.
  if (card.kind === "answers" && !split.checkFirst) {
    const main = (action: CardAction) =>
      (action.kind === "link" && action.label === FORWARD_WORDS.answer) || action.kind === "retry";
    return {
      main: card.actions.filter(main),
      others: card.actions.filter((action) => !main(action)),
      checkFirst: false,
    };
  }
  return { ...split, checkFirst: split.checkFirst || card.kind === "page" };
}

// Only an https link is ever put in an href: the API and the database refuse anything else, and
// this is the last check before the page, so a `javascript:` link can never run here.
export function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" ? parsed.href : null;
  } catch {
    return null;
  }
}

const ATS_NAME = /^[a-z][a-z0-9]*$/;

// The application's page, opened at "What the browser saw" (NS-358). The id is encoded, so an odd
// one can only ever name a path under /pipeline/.
export const BROWSER_SAW_ID = "browser-saw";
export function browserSawHref(applicationId: string): string {
  return `/pipeline/${encodeURIComponent(applicationId)}#${BROWSER_SAW_ID}`;
}

// Specific reason words when diagnostic step codes explain a driver_error (e.g. timeout vs
// browser failure, and which step stopped). Keeps REASONS equal to HANDOFF_STOP_WORDS (NS-432).
export function stopReasonDetail(
  reason: string,
  steps?: readonly { step: string; outcome: string }[],
): { why: string; lead: string | null; timedOut: boolean } {
  if (reason === "driver_error" && steps && steps.length > 0) {
    const failed = [...steps].reverse().find((s) => s.outcome !== "done");
    if (failed?.outcome === "timed_out") {
      if (failed.step === "open") {
        return {
          why: "the job site timed out while opening the form",
          lead: "The site took too long to open. Try again or finish on the site.",
          timedOut: true,
        };
      }
      if (failed.step === "fill") {
        return {
          why: "the job site timed out while matching answers",
          lead: "The site took too long while filling the form. Try again or finish on the site.",
          timedOut: true,
        };
      }
      if (failed.step === "submit") {
        return {
          why: "the job site timed out while sending",
          lead: null,
          timedOut: true,
        };
      }
      return {
        why: "the job site timed out",
        lead: "The site took too long to answer. Try again or finish on the site.",
        timedOut: true,
      };
    }
    if (failed?.outcome === "failed") {
      if (failed.step === "open") {
        return {
          why: "the browser stopped while opening the form",
          lead: "Northstar could not open the form. Try again or finish on the site.",
          timedOut: false,
        };
      }
      if (failed.step === "fill") {
        return {
          why: "the browser stopped while matching answers",
          lead: "Northstar stopped while filling the form. See what the browser saw, then finish on the site.",
          timedOut: false,
        };
      }
      if (failed.step === "submit") {
        return {
          why: "the browser stopped while sending",
          lead: null,
          timedOut: false,
        };
      }
    }
  }
  const why = Object.hasOwn(REASONS, reason)
    ? (REASONS[reason] ?? "a step only you can finish")
    : "a step only you can finish";
  return { why, lead: null, timedOut: false };
}

// One capitalized short reason sentence for rows, drawers, and fallback stop lines.
export function stopReasonSummary(
  reason: string,
  steps?: readonly { step: string; outcome: string }[],
): string {
  const { why } = stopReasonDetail(reason, steps);
  return why === "" ? why : `${why[0]?.toUpperCase()}${why.slice(1)}`;
}

// `extensionReady` (NS-432): the API's yes or no, whether an extension key is set. Pre-fill shows
// only then. Required, so a page that forgets to pass it doesn't compile.
export function handoffCards(
  items: HandoffItem[],
  extensionReady: boolean,
  applications: readonly Pick<
    ApplicationView,
    "applicationId" | "company" | "jobTitle" | "fitBand" | "fitScore"
  >[] = [],
  // NS-602 item 4: the API's yes or no, whether one-click filling is on. Off (the default) leaves
  // the card as it was, since the arm would only be refused.
  oneClickOn = false,
): HandoffCard[] {
  // Activity already reads these. Keep every stop visible even if that read failed.
  const byId = new Map(applications.map((app) => [app.applicationId, app]));
  return items.map((h) => {
    // A job site the general filler opened (NS-316 slice 6) has no product name to show.
    const form =
      h.ats === "generic"
        ? "Job site"
        : ATS_NAME.test(h.ats)
          ? `${h.ats[0]?.toUpperCase()}${h.ats.slice(1)}`
          : "Application";
    const detail = stopReasonDetail(h.reason, h.diagnosticSteps);
    const kind: HandoffKind = Object.hasOwn(KIND_OF, h.reason)
      ? (KIND_OF[h.reason] ?? "other")
      : "other";
    // Only when submit was pressed, or may have been: a claim the sweep closed before any press
    // can't have sent the form, so it gets Pre-fill like any stop before the press.
    const checkSubmission = MAY_HAVE_GONE.includes(h.reason) && h.pressed !== false;
    const checkedAfterPress =
      h.stage === "form" && h.pressed === true && (h.reason === "captcha" || h.reason === "mfa");
    const account = h.stage === "account";
    const href = safeHref(h.applyUrl);
    // An older server that doesn't say reads as pressed, so the warning is never lost.
    const pressed = h.pressed !== false;
    const application = byId.get(h.applicationId);
    // Never at an account step (nothing to fill before the form opens), and never where the
    // form may have gone (filling it again could send it twice).
    // A general filler run may have sent page 1 before any stop, so a recorded press (or an
    // older server that doesn't say) offers none: the server refuses it too.
    const prefill =
      extensionReady &&
      !account &&
      !checkSubmission &&
      !(h.ats === "generic" && h.pressed !== false);
    const jobTitle = h.jobTitle?.trim() || application?.jobTitle?.trim();
    const company = h.company?.trim() || application?.company?.trim();
    const job =
      jobTitle || company
        ? {
            jobTitle: jobTitle || "Untitled job",
            company: company || "Unknown company",
            href: `/pipeline/${encodeURIComponent(h.applicationId)}`,
            ...(application
              ? { fit: { score: application.fitScore, band: application.fitBand } }
              : {}),
          }
        : null;
    return {
      handoffId: h.handoffId,
      title: `${form} form: ${detail.why}`,
      ...(job ? { job, jobLabel: `${job.jobTitle} at ${job.company}` } : {}),
      ...(h.diagnosticSteps && h.diagnosticSteps.length > 0
        ? { reason: h.reason, diagnosticSteps: h.diagnosticSteps }
        : {}),
      href,
      sawHref: browserSawHref(h.applicationId),
      prefill,
      kind,
      // An account step's card says its own lead (ACCOUNT_WORDS), and a stop that may have gone
      // its check-first line.
      lead: checkedAfterPress
        ? CHECK_AFTER_SEND
        : account || checkSubmission
          ? null
          : (detail.lead ?? KIND_LEADS[kind]),
      ...(account ? { account: true } : {}),
      ...(checkSubmission ? { checkSubmission } : {}),
      // Only where it may have gone out: a clear stop sent nothing, so there is no answer to weigh.
      ...(checkSubmission && h.siteAnswer !== undefined
        ? { siteAnswer: siteAnswerLines(h.siteAnswer) }
        : {}),
      actions: cardActions({
        kind,
        applicationId: h.applicationId,
        href,
        pressed,
        account,
        checkSubmission,
        // Only while one-click filling is on (NS-602): with it off the card is unchanged.
        fill: prefill && oneClickOn,
      }),
      ...(h.reason === "unmapped_required" && h.missing
        ? {
            missing: {
              labels: h.missing.labels,
              more: moreLine(h.missing.labels.length, h.missing.others),
            },
          }
        : {}),
    };
  });
}

// The pre-fill code (NS-192 slice 4, ADR-0030): what POST /handoffs/prefill-grant answers, and
// the one string Paul copies into the extension popup. The extension's parsePrefillCode reads
// exactly this shape (handoff UUID, a dot, the 43-character grant): change both together.
export const GrantBody = z.object({
  grant: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  expiresAt: z.string(),
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function prefillCode(handoffId: string, grant: string): string | null {
  if (!UUID.test(handoffId) || !/^[A-Za-z0-9_-]{43}$/.test(grant)) return null;
  return `${handoffId}.${grant}`;
}

// Whole seconds left until the grant expires, never below 0 (an unreadable time is 0).
export function secondsLeft(expiresAt: string, now: number): number {
  const end = Date.parse(expiresAt);
  if (Number.isNaN(end)) return 0;
  return Math.max(0, Math.ceil((end - now) / 1000));
}

// "1:05" for the countdown.
export function countdown(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

// The grant endpoint's refusals (apps/api/src/prefill.ts) in plain words.
const GRANT_REFUSALS: Record<string, string> = {
  not_found: "Northstar doesn't know that item.",
  closed: "That item is already done.",
  no_package: "There are no approved answers to fill in for this application.",
  not_approved:
    "The approval behind this application is no longer live, so it can't be pre-filled.",
  changed: "The application changed after you approved it, so it can't be filled in.",
  may_have_gone: "This one may already be sent. Check the site or your email first.",
  // NS-411: an account step's stop has nothing to fill yet.
  account_step: "Finish the account on the site first. There is nothing to fill yet.",
  // NS-402: the by-hand grant's refusal.
  not_by_hand: "This application isn't waiting for you to apply on the job site.",
};

export function grantMessage(status: number, error: string | null): string {
  if (status === 401) return "You've been signed out. Sign in again.";
  return (error !== null && GRANT_REFUSALS[error]) || "Couldn't get a pre-fill code. Try again.";
}

// "My account is ready" (NS-322 slice 3d-2d): what the card says, and the API's answers in words.
export const ACCOUNT_WORDS = {
  // An account stop is also a sign-in that failed on an account that exists: words for both.
  lead: "Nothing was sent. Sign in or create an account first.",
  // Northstar sealed a password before the sign-up: Paul sees it under Job site accounts, behind
  // his passkey (NS-246), so he makes the account with the one Northstar signs in with next.
  password: "View saved password",
  passwordHref: "/settings/accounts",
  button: "My account is ready",
  after: "Northstar will get it ready again and ask for your OK.",
} as const;

const ACCOUNT_REFUSALS: Record<string, string> = {
  not_found: "Northstar doesn't know that item.",
  not_account_stage: "This one may already be sent, so it can't go back. Check the site first.",
  already_resolved: "That item is already done.",
  not_needs_human: "That application isn't waiting on you any more.",
  no_account: "Northstar has no account for this site, so it can't sign in for you.",
  own_account: "You said this account is your own, so Northstar won't sign in there.",
  no_password: "Northstar has no password saved for this account, so it can't sign in.",
  account_changed: "The account changed just now. Try again.",
};

// "Prepare it again" (NS-420): the API's refusals in words.
const RETRY_REFUSALS: Record<string, string> = {
  not_found: "Northstar doesn't know that item.",
  account_stage: "Finish the account on the site first, then press My account is ready.",
  may_have_gone: "This one may already be sent. Check the site or your email first.",
  already_resolved: "That item is already done.",
  not_needs_human: "That application isn't waiting on you any more.",
};

export function retryMessage(status: number, error: string | null): string {
  if (status === 401) return "You've been signed out. Sign in again.";
  return (
    (error !== null && Object.hasOwn(RETRY_REFUSALS, error) && RETRY_REFUSALS[error]) ||
    "That didn't save. Try again."
  );
}

export function accountDoneMessage(status: number, error: string | null): string {
  if (status === 401) return "You've been signed out. Sign in again.";
  return (
    (error !== null && Object.hasOwn(ACCOUNT_REFUSALS, error) && ACCOUNT_REFUSALS[error]) ||
    "That didn't save. Try again."
  );
}
