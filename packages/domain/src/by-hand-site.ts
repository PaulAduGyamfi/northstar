// Sites Paul applies to himself (NS-393, #819): Northstar prepares the resume and answers, and
// never opens the site in a browser. Applying needs Paul's own sign-in (Google careers needs his
// Google account) or the site refuses automated browsers (Deloitte's answers a 406). Paul chose
// "Prepare, you click" on 2026-12-10 (ADR-0003: no sign-in on his behalf, no evasion). Plain code,
// no I/O.

// The package step's needs-you code for a job on one of these sites once its resume is ready:
// Paul applies there himself. Its words live in the web app (`STOP_SENTENCES`).
export const BY_HAND_REASON = "apply_by_hand";

export const BY_HAND_SITES = ["google", "deloitte"] as const;
export type ByHandSite = (typeof BY_HAND_SITES)[number];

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
    h === "apply.deloitte.com"
  );
}
