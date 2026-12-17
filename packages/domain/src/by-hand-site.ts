// Sites Paul applies to himself (NS-393, #819): Northstar prepares the resume and answers, and
// never opens the site in a browser. Applying needs Paul's own sign-in (Google careers needs his
// Google account, Apple's job site his Apple Account, NS-464) or the site refuses automated
// browsers (Deloitte's answers a 406). Paul chose
// "Prepare, you click" on 2026-12-10 (ADR-0003: no sign-in on his behalf, no evasion). Plain code,
// no I/O.

// The package step's needs-you code for a job on one of these sites once its resume is ready:
// Paul applies there himself. Its words live in the web app (`STOP_SENTENCES`).
export const BY_HAND_REASON = "apply_by_hand";

// The package step's needs-you codes for a form question Northstar can't fix with what is stored now
// (robustness pass 2026-12-10, #794): an answer too long for its box, a choice the form doesn't
// list, a slot the answer can't fill, a company name it can't safely put in. A later setting, a
// newer saved answer or a changed form may still clear one, and the daily rerun would then prepare
// the application again: the page tells Paul to press "I applied" at once. Settings, typed answers
// and drafts clear the other question codes directly, so those stay Northstar's to finish. For
// these, he may apply himself and say so, as for a by-hand site. The web app's `NO_FIX_CODES` is
// the same list (`no-fix-parity.test.ts`).
export const NO_FIX_QUESTION_REASONS = [
  "too_long",
  "not_a_choice",
  "missing_slot",
  "unsafe_company",
  // A required list or radio group nothing stored answers (#794): no typed answer fills one.
  "no_choice_answer",
  "page_challenge",
  "not_a_form",
  "no_apply_page",
  "account_wall_not_ready",
  "required_disclosure",
] as const;

// Whether a package stop's reasons let Paul say he applied himself: a by-hand site's stop, or a
// question Northstar can't fix with what is stored now.
export function mayApplyByHand(reasons: Readonly<Record<string, unknown>>): boolean {
  if (Object.hasOwn(reasons, BY_HAND_REASON)) return true;
  return NO_FIX_QUESTION_REASONS.some((code) => Object.hasOwn(reasons, code));
}

export const BY_HAND_SITES = ["google", "deloitte", "apple"] as const;
export type ByHandSite = (typeof BY_HAND_SITES)[number];

// Apple's job site (NS-464): every page on it is Apple's careers, and applying needs Paul's own
// Apple Account.
const APPLE_JOBS_HOST = "jobs.apple.com";

// The posting paths on Google's own host. Anything else on www.google.com (search, accounts) is
// not a job page, so it is never one of these.
const GOOGLE_CAREERS_PATH = /^\/about\/careers\/applications(\/|$)/;

// Which by-hand site a URL is on, or null. Only https on the default port with no credentials,
// and hosts matched whole (a trailing dot read away), never by a part of the name, so
// `google.com.example.com` or `evilgoogle.com` are never one.
export function byHandSite(url: string): ByHandSite | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" || parsed.port !== "") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (host === "careers.google.com") return "google";
  if (
    (host === "www.google.com" || host === "google.com") &&
    GOOGLE_CAREERS_PATH.test(parsed.pathname)
  )
    return "google";
  if (host === "apply.deloitte.com") return "deloitte";
  if (host === APPLE_JOBS_HOST) return "apple";
  return null;
}

// Whether a host is one Northstar's browser must never load, whatever the path: the general
// filler's guard asks this of every host it is given. Google's own host serves far more than
// careers, but nothing else there is a job page Northstar would open either.
export function byHandHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.+$/, "");
  return (
    h === "careers.google.com" ||
    h === "www.google.com" ||
    h === "google.com" ||
    h === "apply.deloitte.com" ||
    h === APPLE_JOBS_HOST
  );
}
