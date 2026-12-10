import { z } from "zod";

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
  // Only on a stop for required fields (NS-361): the labels the form still needs, and how many more.
  missing: z.object({ labels: z.array(z.string()), others: z.number().int().min(0) }).optional(),
});
export type HandoffItem = z.infer<typeof Item>;
export const HandoffsBody = z.object({ items: z.array(Item) });

// `prefill`: whether the card offers a pre-fill code. A job site the general filler opened has
// none (NS-316): the extension fills only the job sites it knows, and its package isn't one the
// pre-fill reader serves.
export type HandoffCard = {
  handoffId: string;
  title: string;
  href: string | null;
  // The application's own page, at what the browser saw when it stopped (NS-358).
  sawHref: string;
  prefill: boolean;
  // An account step stopped it before the form opened (NS-322 slice 3d-2d): nothing was sent,
  // and "My account is ready" sends it back to be prepared once Paul has made the account.
  account?: boolean;
  checkSubmission?: boolean;
  // The form's questions Northstar had no answer for (NS-361), in the employer's words.
  missing?: { labels: string[]; more: string | null };
};

// Where Paul saves answers so the same question goes faster next time.
export const ANSWERS_HREF = "/settings/answers";
export const MISSING_WORDS = {
  lead: "The form still needs answers to these:",
  none: "Northstar has no saved answer for these. Answer them on the job site.",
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

// The challenge codes (NEEDS_HUMAN_REASONS) in plain words.
const REASONS: Record<string, string> = {
  captcha: "a check that you're a person",
  login: "a sign-in",
  mfa: "a verification code",
  account: "an account sign-up",
  unmapped_required: "required fields still need answers",
  form_changed: "the form changed",
  no_confirmation: "the site gave no clear receipt",
  driver_error: "the browser stopped",
  outcome_unknown: "Northstar could not tell if it was sent",
  status_conflict: "the status changed before sending",
};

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

export function handoffCards(items: HandoffItem[]): HandoffCard[] {
  return items.map((h) => {
    // A job site the general filler opened (NS-316 slice 6) has no product name to show.
    const form =
      h.ats === "generic"
        ? "Job site"
        : ATS_NAME.test(h.ats)
          ? `${h.ats[0]?.toUpperCase()}${h.ats.slice(1)}`
          : "Application";
    const why = Object.hasOwn(REASONS, h.reason) ? REASONS[h.reason] : "a check only you can pass";
    // Only when submit was pressed, or may have been: a claim the sweep closed before any press
    // can't have sent the form, so it gets Pre-fill like any stop before the press.
    const checkSubmission = MAY_HAVE_GONE.includes(h.reason) && h.pressed !== false;
    return {
      handoffId: h.handoffId,
      title: `${form} form: ${why}`,
      href: safeHref(h.applyUrl),
      sawHref: browserSawHref(h.applicationId),
      prefill: h.ats !== "generic" && !checkSubmission,
      ...(h.stage === "account" ? { account: true } : {}),
      ...(checkSubmission ? { checkSubmission } : {}),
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
  lead: "Nothing was sent yet. Make the account or sign in on the site, then press My account is ready.",
  // Northstar sealed a password before the sign-up: Paul sees it under Job site accounts, behind
  // his passkey (NS-246), so he makes the account with the one Northstar signs in with next.
  password: "Use the password Northstar saved for it",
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

export function accountDoneMessage(status: number, error: string | null): string {
  if (status === 401) return "You've been signed out. Sign in again.";
  return (
    (error !== null && Object.hasOwn(ACCOUNT_REFUSALS, error) && ACCOUNT_REFUSALS[error]) ||
    "That didn't save. Try again."
  );
}
