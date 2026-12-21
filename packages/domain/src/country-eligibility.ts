import type { Setting } from "./factual-answer.js";
import { isNegatedQuestion } from "./question-match.js";
import { isDisguisedLabel } from "./question-reuse.js";

// ANS-001. Only whole names/aliases are equivalent. In particular, CA could mean California,
// and Great Britain does not include all of the United Kingdom.
export function countryKey(country: string): string {
  const value = country.trim().replace(/\s+/g, " ").toLowerCase();
  if (/^(?:u\.?s\.?(?:a\.?)?|(?:the )?united states(?: of america)?)$/.test(value))
    return "united states";
  if (/^(?:u\.?k\.?|(?:the )?united kingdom)$/.test(value)) return "united kingdom";
  return value;
}

// Only recognize an entire country name in an employer's label. Do not promote
// "the country where this role is based" or the name of a city to a profile key.
// ISO 3166-1 alpha-2 entries supply the English names, not loose two-letter matches.
const regions = new Intl.DisplayNames("en", { type: "region", fallback: "none" });
const codes = (
  "AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL " +
  "BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV " +
  "CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD " +
  "GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM " +
  "IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK " +
  "LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW " +
  "MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR " +
  "PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS " +
  "ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY " +
  "UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW"
).split(" ");
const countries = new Set(["turkey", "czech republic", "hong kong", "macau", "kosovo"]);
for (const code of codes) {
  const name = regions.of(code);
  if (!name) continue;
  countries.add(countryKey(name));
  if (name.includes("&")) countries.add(countryKey(name.replace("&", "and")));
}

// The profile control is a country input, so a user-entered "us" here is an
// abbreviation. A form label has the extra pronoun check in countryQuestion below.
export function isWorkCountry(country: string): boolean {
  return countries.has(countryKey(country));
}

// Keep the old general setting only for a plain general question. It has neither
// a work country nor evidence for one period alone. The Gate uses the same boundary.
export function generalSponsorship(label: string): boolean {
  return /^(?:do|will) you (?:now or (?:will you )?in the future )?(?:need|require) (?:visa )?sponsorship(?: now or in the future)?[?.]?\s*\*?$/i.test(
    label.trim().replace(/\s+/g, " "),
  );
}

// A sponsorship question about where the person lives or the job is, naming no country ("in the
// country that you are residing in", "in the country where this position is located"). Never the older general setting's: only an
// answer every stored country agrees on (agreedSponsorship) covers "wherever that is".
export function ownPlaceSponsorship(label: string): boolean {
  return /^(?:do|will) you (?:now,? or (?:will you )?in the future,? )?(?:need|require) (?:visa |employment |employer )?sponsorship(?: by an employer)?(?: for employment visa status)? (?:to work|for your right to work) in (?:the country (?:where|in which) (?:this|the) (?:position|role|job) is (?:located|based)|the country (?:where|in which) you are applying|the country (?:that |where )?you (?:are )?(?:currently )?(?:residing|living|reside|live)(?: in)?|your current (?:location|country)|your country of residence)[?.]?\s*\*?$/i.test(
    label.trim().replace(/\s+/g, " "),
  );
}

// A work-authorization question about the job's or the person's own country, naming none ("in the
// country where this position is located"). Answered only from agreedAuthorization.
export function ownPlaceAuthorization(label: string): boolean {
  return /^(?:are you (?:currently )?(?:legally )?(?:authori[sz]ed|eligible) to work(?: legally)?|do you have the (?:legal )?right to work) in (?:the country (?:where|in which) (?:this|the) (?:position|role|job) is (?:located|based)|the country (?:where|in which) you are applying|the country (?:that |where )?you (?:are )?(?:currently )?(?:residing|living|reside|live)(?: in)?|your current (?:location|country)|your country of residence)[?.]?\s*\*?$/i.test(
    label.trim().replace(/\s+/g, " "),
  );
}

// The stored work-authorization answer only when every stored country's is the same yes or no.
export function agreedAuthorization(settings: readonly Setting[]): Setting | undefined {
  const rows = settings.filter((s) => s.field === "work_authorization");
  const [first] = rows;
  if (!first || !["yes", "no"].includes(first.value)) return undefined;
  return rows.every((s) => s.value === first.value) ? first : undefined;
}

type Period = "now" | "future" | "either" | "unspecified";
type CountryQuestion =
  | { field: "work_authorization"; country: string }
  | { field: "needs_sponsorship"; country: string; period: Period; widened?: true };

// Match a complete positive question, not arbitrary words around a country. These forms say
// nothing about citizenship, permanent status, or additional conditions on the right to work.
const AUTHORIZATION =
  /^(?:are you (?:currently )?(?:legally )?(?:work )?(?:authori[sz]ed|eligible) to (?:legally )?work(?: legally)?|do you have the (?:legal )?right to work)$/;
const SPONSOR =
  /^(do|will) you (?:require|need) (?:(?:work|employment|immigration|visa|employment visa) )?sponsorship(?: (?:in order )?to (?:legally )?(?:work|continue working|maintain authorization to work)(?: full-time)?)?$/;
function periodFor(prefix: string): Period | null {
  // The alternatives with "or" are a single yes/no question about either time. "And" can
  // mean both times, so it is deliberately not interchangeable.
  const either = prefix.replace(
    / (?:(?:either )?(?:now|currently),? \(?or (?:will you )?(?:in the future|later)\)?,?)(?= |$)/,
    "",
  );
  if (either !== prefix) return SPONSOR.test(either) ? "either" : null;
  const future = prefix.replace(/ (?:at any point )?in the future(?= |$)/, "");
  if (future !== prefix) return SPONSOR.test(future) ? "future" : null;
  const now = prefix.replace(/ (?:currently|now)(?= |$)/, "");
  if (!SPONSOR.test(now)) return null;
  return now !== prefix || prefix.startsWith("do ") ? "now" : "unspecified";
}

// Visa names an employer may list as examples at the end of a question (NS-517), each named whole.
// Any other word in the brackets ("H-1B transfers", "a green card", "for your spouse") may change
// the question, so the label then stays one code can't read. An employer asks for the first group
// itself, so it adds nothing to "sponsorship".
const SPONSORED_VISA = "(?:H-?1B1?|E-?3|L-?1[AB]?|O-?1[AB]?)";
// These often need no employer request, so a list with one in it may count as "sponsorship" what a
// person who saved "no" doesn't.
const OTHER_STATUS = "(?:F-?1|J-?1|TN|(?:STEM )?OPT|CPT)";
const VISA = `(?:${SPONSORED_VISA}|${OTHER_STATUS})(?: (?:visas?|status))?`;
// "Including" isn't an opener: it can widen a question instead of giving examples of it.
const VISA_EXAMPLES = new RegExp(
  `\\s*\\(((?:for example|e\\.g\\.|such as)[,:]? ?${VISA}` +
    `(?:(?:, ?|/| (?=and |or ))(?:(?:and|or) )?${VISA}){0,20}(?:,? etc\\.?)?)\\)\\s*\\*?$`,
  "i",
);
const NAMES_OTHER_STATUS = new RegExp(`\\b${OTHER_STATUS}\\b`, "i");

// One question, with or without visa examples in brackets at its end. The examples may name
// present and future needs alike, so they are ignored only where the question asks about both
// times and so both saved answers are read. `widened` marks a list that names another status:
// a saved "no" never answers it (`answerFactual`).
export function countryQuestion(label: string): CountryQuestion | null {
  if (label.length > 400 || isDisguisedLabel(label) || isNegatedQuestion(label)) return null;
  const text = label.trim().replace(/\s+/g, " ");
  const examples = VISA_EXAMPLES.exec(text);
  if (examples === null) return plainCountryQuestion(text);
  const read = plainCountryQuestion(text.slice(0, examples.index));
  if (read?.field !== "needs_sponsorship" || read.period !== "either") return null;
  // Every listed status is a US one. Beside another country the label contradicts itself, so which
  // country it asks about is a person's call.
  if (read.country !== countryKey("United States")) return null;
  return NAMES_OTHER_STATUS.test(examples[1] ?? "") ? { ...read, widened: true } : read;
}

function plainCountryQuestion(label: string): CountryQuestion | null {
  const text = label
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*\??\s*\*?$/, "");
  // Country is the entire trailing slot. A lowercase "us" on a form can refer to the employer.
  const suffix =
    / (?:now(?: or in the future)?|currently|(?:at any point )?in the future)$/i.exec(text)?.[0] ??
    "";
  const subject = text.slice(0, text.length - suffix.length);
  const split = /^(.*) in (?:the )?([\p{L}. &’'()-]{1,100})$/iu.exec(subject);
  const name = split?.[2];
  if (!name || (/^us\.?$/i.test(name) && !name.startsWith("US"))) return null;
  const country = countryKey(name.replace(/\.$/, ""));
  if (!isWorkCountry(country)) return null;
  const prefix = ((split[1] ?? "") + suffix).toLowerCase();
  if (AUTHORIZATION.test(prefix)) return { field: "work_authorization", country };
  const period = periodFor(prefix);
  return period === null ? null : { field: "needs_sponsorship", country, period };
}

// A sponsorship question that names no country, for someone who stored answers per country: the
// stored answer only when every one of them, now and later, in every country, is the same yes or
// no. One differing or missing answer and a person answers the question.
export function agreedSponsorship(settings: readonly Setting[]): Setting | undefined {
  const rows = settings.filter(
    (s) => s.field === "needs_sponsorship_now" || s.field === "needs_sponsorship_future",
  );
  const [first] = rows;
  if (!first || !["yes", "no"].includes(first.value)) return undefined;
  const both = ["needs_sponsorship_now", "needs_sponsorship_future"].every((field) =>
    rows.some((s) => s.field === field),
  );
  return both && rows.every((s) => s.value === first.value) ? first : undefined;
}

export function countrySetting(
  scope: CountryQuestion,
  settings: readonly Setting[],
): Setting | undefined {
  function confirmed(field: string) {
    const matches = settings.filter(
      (s) => s.field === field && countryKey(s.qualifier) === scope.country,
    );
    const [first] = matches;
    // A legacy profile may contain contradictory "US" and "United States" rows. Sort order
    // cannot tell us which the candidate intended. Do not return either one.
    if (
      !first ||
      !["yes", "no"].includes(first.value) ||
      matches.some((s) => s.value !== first.value)
    )
      return undefined;
    return first;
  }
  if (scope.field === "work_authorization") return confirmed(scope.field);
  const now = confirmed("needs_sponsorship_now");
  const future = confirmed("needs_sponsorship_future");
  if (scope.period === "now") return now;
  if (scope.period === "future") return future;
  if (!now || !future) return undefined;
  if (scope.period === "unspecified" && now.value !== future.value) return undefined;
  // Keep the original setting that supplied the rendered answer, including its exact key.
  return now.value === "yes" ? now : future;
}
