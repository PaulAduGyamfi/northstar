import type { PreferenceValues } from "@northstar/db";

// The job-data provider's request for one pass (NS-527), built from Paul's stored preferences.
// Freshness first (SRC-012): only postings the provider found in the last day. Titles and places
// go as the provider's quoted phrases (`"Data Engineer" OR "Platform Engineer"`), cleaned to what
// the client's allowlist takes (`PHRASES` in endpoints.ts), so his own words never carry an
// operator, a quote or anything else the provider would read as search syntax.

// The provider's documented limits on one request's phrases, and ours on a phrase's length.
export const MAX_PHRASES = 10;
export const MAX_PHRASE = 80;
// One page a pass: within the provider's 1,000, and a request costs the same however many come.
export const PASS_LIMIT = "100";

// Places that mean "no place". A remote preference is left to scoring (below), never searched.
const NO_PLACE = /^(remote|anywhere|worldwide|any|everywhere)$/i;

// One phrase as the allowlist takes it: anything outside letters, digits, spaces and `.,'&+#/()-`
// becomes a space, then spaces are collapsed and it is cut to 80 characters, counted as the
// allowlist counts them (code points: a cut by UTF-16 units could split a letter in two and leave
// a half the allowlist refuses).
export function phrase(raw: string): string {
  const clean = raw
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N} .,'&+#/()-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(clean).slice(0, MAX_PHRASE).join("").trim();
}

// Up to 10 different phrases (case aside), each quoted, joined by " OR "; null when none is left.
function phrases(values: string[], skip?: RegExp): string | null {
  const kept: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const p = phrase(value);
    if (p === "" || skip?.test(p) || seen.has(p.toLowerCase())) continue;
    seen.add(p.toLowerCase());
    kept.push(`"${p}"`);
    if (kept.length === MAX_PHRASES) break;
  }
  return kept.length === 0 ? null : kept.join(" OR ");
}

// The `active-ats` query for these preferences, or null when there is no title to ask for: never
// the provider's whole feed. A place is asked only when Paul wants no remote work, since the
// provider's only remote filter is an `ai_*` guess its terms call possibly wrong (§1.4).
export function providerQuery(
  prefs: Pick<PreferenceValues, "titles" | "locations" | "remote"> | null,
): Record<string, string> | null {
  if (prefs === null) return null;
  const title = phrases(prefs.titles);
  if (title === null) return null;
  const query: Record<string, string> = {
    time_frame: "24h",
    limit: PASS_LIMIT,
    description_format: "text",
    title,
  };
  if (!prefs.remote.includes("remote")) {
    const location = phrases(prefs.locations, NO_PLACE);
    if (location !== null) query.location = location;
  }
  return query;
}
