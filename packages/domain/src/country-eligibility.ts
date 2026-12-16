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
  return /^(?:do|will) you (?:now or (?:will you )?in the future )?(?:need|require) (?:visa )?sponsorship[?.]?\s*\*?$/i.test(
    label.trim().replace(/\s+/g, " "),
  );
}

type Period = "now" | "future" | "either" | "unspecified";
type CountryQuestion =
  | { field: "work_authorization"; country: string }
  | { field: "needs_sponsorship"; country: string; period: Period };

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

export function countryQuestion(label: string): CountryQuestion | null {
  if (label.length > 400 || isDisguisedLabel(label) || isNegatedQuestion(label)) return null;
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
