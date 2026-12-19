import type { FootprintRow } from "./footprint";
import { SITE_WORDS } from "./footprint";
import { safeHref } from "./handoffs";

// sameAs structured data for the candidate's own website (NS-560, VIS-004): a schema.org Person
// whose `sameAs` lists the profile links the candidate saved on the checklist, so search engines
// can tell those profiles are one person. Built when the page renders on Northstar's own server,
// from what the page already read; only the finished snippet reaches the browser (never the
// contact's email or phone). Nothing is guessed, stored, fetched or written to the website: the
// candidate pastes it.

export const SAME_AS_TITLE = "Link your profiles together";
export const SAME_AS_INTRO =
  "Paste this into your own website, inside its head section. It tells search engines these profiles are all you.";

// Why there is no snippet yet, in words.
export const NOT_READY: Record<"no_site" | "no_profiles", string> = {
  no_site: "Save the link to your own website in the list below first.",
  no_profiles: "Save at least one other profile in the list below first.",
};

// The longest first or last name it uses; a longer one, or one with a control character, is left
// out rather than cut.
const MAX_NAME = 100;
const CONTROL = /\p{Cc}/u;

const plainName = (part: string): string | null => {
  const trimmed = part.trim();
  return trimmed === "" || trimmed.length > MAX_NAME || CONTROL.test(trimmed) ? null : trimmed;
};

// A set-up row's link, only when it is https (safeHref) and its site is one the page knows.
const savedLink = (row: FootprintRow): string | null =>
  row.status === "missing" || row.link === null || !Object.hasOwn(SITE_WORDS, row.site)
    ? null
    : safeHref(row.link);

// JSON that can sit inside a <script> tag on any page: nothing in it can end the tag or open a new
// one, whatever a saved link holds.
function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value, null, 2)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export type SameAsResult =
  | { ok: true; snippet: string }
  | { ok: false; reason: "no_site" | "no_profiles" };

export function sameAsSnippet(
  rows: readonly FootprintRow[],
  name: { firstName: string; lastName: string } | null,
): SameAsResult {
  const site = rows.find((r) => r.site === "personal_site");
  const url = site === undefined ? null : savedLink(site);
  if (url === null) return { ok: false, reason: "no_site" };
  const sameAs = rows
    .filter((r) => r.site !== "personal_site")
    .flatMap((r) => {
      const link = savedLink(r);
      return link === null ? [] : [link];
    });
  if (sameAs.length === 0) return { ok: false, reason: "no_profiles" };
  const first = name === null ? null : plainName(name.firstName);
  const last = name === null ? null : plainName(name.lastName);
  const person = {
    "@context": "https://schema.org",
    "@type": "Person",
    // Both parts or none: half a name could match someone else.
    ...(first !== null && last !== null ? { name: `${first} ${last}` } : {}),
    url,
    sameAs,
  };
  return {
    ok: true,
    snippet: `<script type="application/ld+json">\n${scriptSafeJson(person)}\n</script>`,
  };
}
