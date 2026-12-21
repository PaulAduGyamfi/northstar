// Moved from packages/profile (NS-407, ADR-0050) so the Gate can read a form label against Paul's
// settings itself before a package goes out with no tap. packages/profile re-exports it.

import {
  agreedAuthorization,
  agreedSponsorship,
  countryKey,
  countryQuestion,
  countrySetting,
  generalSponsorship,
  ownPlaceAuthorization,
  ownPlaceSponsorship,
} from "./country-eligibility.js";
import { profileLabel } from "./profile-label.js";
import {
  CANONICAL_QUESTIONS,
  type CanonicalQuestion,
  type FactualField,
  fitsEligibility,
  KNOWN_WORDING_FIELDS,
  YES_EXACT_FIELDS,
} from "./question-canon.js";
import { classifyQuestion } from "./question-match.js";
import { isExactWording, isKnownWording } from "./question-reuse.js";
import { reusableFact } from "./reusable-fact.js";

// Factual questions answered from Paul's profile settings (NS-141, ANS-001). Plain code, no
// model: a setting is a typed value Paul stored; the answer is that value in the question's own
// form, or a reason it can't be answered. Nothing is ever defaulted or guessed.

// Fields answered "Yes" or "No".
const YES_NO_FIELDS: ReadonlySet<FactualField> = new Set([
  "work_authorization",
  "needs_sponsorship",
  "needs_sponsorship_now",
  "needs_sponsorship_future",
  "willing_to_relocate",
  "previously_employed",
  // The eligibility questions (NS-397).
  "age_18_or_older",
  "proof_of_age",
  "recent_government_employment",
  "prominent_public_position",
  "government_contract",
  "outside_work",
  "restrictive_covenant",
]);
// Fields keyed by what the question names (a country, a skill, a company): one value for all
// would be invented for most of them. Matches QUALIFIED_SETTING_FIELDS in packages/db.
export const QUALIFIED_FIELDS: ReadonlySet<FactualField> = new Set([
  "work_authorization",
  "needs_sponsorship_now",
  "needs_sponsorship_future",
  "years_of_experience",
  "previously_employed",
]);
const URL_FIELDS: ReadonlySet<FactualField> = new Set(["linkedin_url", "portfolio_url"]);
const ARRANGEMENTS = ["remote", "hybrid", "onsite"] as const;
const MAX_YEARS = 60;
const MAX_TEXT = 200;
const MAX_QUALIFIER = 100;

export type SettingValueError =
  | "not_yes_no"
  | "not_whole_years"
  | "not_iso_date"
  | "not_arrangement"
  | "not_https_url"
  | "bad_text";

// Checks and normalizes a value Paul types for a field: "Y" becomes "yes", "on-site" "onsite".
export function parseSettingValue(
  field: FactualField,
  raw: string,
): { ok: true; value: string } | { ok: false; error: SettingValueError } {
  const text = raw.trim();
  const lower = text.toLowerCase();
  if (YES_NO_FIELDS.has(field)) {
    if (["yes", "y", "true"].includes(lower)) return { ok: true, value: "yes" };
    if (["no", "n", "false"].includes(lower)) return { ok: true, value: "no" };
    return { ok: false, error: "not_yes_no" };
  }
  if (field === "years_of_experience") {
    // Whole years only: "5", never "5+" or "about 5", so the answer is exactly what Paul said.
    if (!/^\d{1,2}$/.test(text) || Number(text) > MAX_YEARS)
      return { ok: false, error: "not_whole_years" };
    return { ok: true, value: String(Number(text)) };
  }
  if (field === "earliest_start_date") {
    if (!validIsoDate(text)) return { ok: false, error: "not_iso_date" };
    return { ok: true, value: text };
  }
  if (field === "work_arrangement") {
    const value = lower.replace(/[\s-]/g, "");
    if (!(ARRANGEMENTS as readonly string[]).includes(value))
      return { ok: false, error: "not_arrangement" };
    return { ok: true, value };
  }
  if (URL_FIELDS.has(field)) {
    if (!httpsUrl(text)) return { ok: false, error: "not_https_url" };
    return { ok: true, value: text };
  }
  // No control characters (CR, LF, escapes): the value goes on forms and screens as it is.
  if (text.length < 1 || text.length > MAX_TEXT || /\p{Cc}/u.test(text))
    return { ok: false, error: "bad_text" };
  return { ok: true, value: text };
}

// A qualifier (a skill, a country, a company): one line, short, never empty.
export function parseQualifier(raw: string): string | null {
  const text = raw.trim();
  return text.length >= 1 && text.length <= MAX_QUALIFIER && !/\p{Cc}/u.test(text) ? text : null;
}

// YYYY-MM-DD that names a real day (no 2027-02-30).
function validIsoDate(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// An https URL with a host and no user name or password in it.
function httpsUrl(text: string): boolean {
  if (/\s/.test(text)) return false;
  try {
    const url = new URL(text);
    return url.protocol === "https:" && url.hostname.length > 0 && !url.username && !url.password;
  } catch {
    return false;
  }
}

export type Setting = { field: string; qualifier: string; value: string };

export type FactualAnswer =
  | {
      status: "answered";
      answer: string;
      canonical: { id: string; text: string };
      setting: Setting;
      confidence: number;
      // Always true until a labelled set shows the matcher is reliable: Paul checks each one.
      needsReview: true;
    }
  | {
      status: "unanswered";
      reason: "not_factual" | "no_setting" | "no_qualifier" | "form_mismatch";
      canonical: { id: string; text: string } | null;
    };

// Words a yes/no question starts with ("Are you…", "Do you…", "Have you…").
const YES_NO_START =
  /^(are|is|do|does|did|will|would|have|has|had|can|could|should|shall|may|were|was)\b/i;
// A leading "If hired," or "If you are hired," clause before the question itself.
const IF_HIRED = /^if (?:you are )?hired,\s*/i;
// The arrangements a choice question names ("remote, hybrid or on-site").
const ARRANGEMENT_WORDS = [/\bremote\b/i, /\bhybrid\b/i, /\bon[\s-]?site\b|\bin[\s-]office\b/i];
// A question listing things ("Canada and the United States", "Go, Rust", "Go/Rust").
const LIST = /\band\b|\bor\b|[,/&+;]/i;

// Whole-word, case-insensitive: "Go" is in "with Go?" but not in "Google", "C" not in "C++".
const nameRegex = (qualifier: string, flags: string) => {
  const escaped = qualifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}+#])`, flags);
};
function names(question: string, qualifier: string): boolean {
  return nameRegex(qualifier, "iu").test(question);
}
// The question with the qualifier's text taken out ("Smith & Jones" is one company, not a list).
const removeName = (question: string, qualifier: string) =>
  question.replace(nameRegex(qualifier, "giu"), " ");

const ARRANGEMENT_LABEL: Record<string, string> = {
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
};

// The value in the question's own form, or null when the form doesn't fit the field.
function render(field: FactualField, question: string, value: string): string | null {
  const text = question.trim();
  // "If hired, can you furnish proof of your age?" is still a yes/no question (NS-397).
  const startsYesNo = YES_NO_START.test(text.replace(IF_HIRED, ""));
  if (YES_NO_FIELDS.has(field)) {
    // "Will you now or in the future require sponsorship?" is still yes/no for a yes/no field.
    if (!startsYesNo) return null;
    return value === "yes" ? "Yes" : "No";
  }
  // "Do you have 5+ years of Go?" or "Are you comfortable on-site?" asks yes/no of a value Paul
  // stored as a number or a word: answering would mean deciding for him.
  // Only a choice naming two or more arrangements is not yes/no; "5 or more years?" still is.
  const choice =
    field === "work_arrangement" && ARRANGEMENT_WORDS.filter((w) => w.test(text)).length >= 2;
  if (startsYesNo && !choice) return null;
  if (field === "work_arrangement") return ARRANGEMENT_LABEL[value] ?? null;
  return value;
}

// Short form labels often carry a required marker or a portal's own punctuation.
// Resolve only these whole, non-sensitive phrases. Do not add words to the fuzzy
// catalog, where they could also change the interpretation of unrelated questions.
const PROFILE_PROMPTS: ReadonlyMap<string, FactualField> = new Map([
  ["how did you hear about this opportunity", "referral_source"],
  ["how did you hear about this position", "referral_source"],
]);

function profilePrompt(label: string): CanonicalQuestion | undefined {
  const field = reusableFact(label)?.field ?? PROFILE_PROMPTS.get(profileLabel(label));
  return field && CANONICAL_QUESTIONS.find((q) => q.factualField === field);
}

// The canonical portfolio question also covers GitHub. A portfolio website is
// only interchangeable when the question actually offers that alternative.
function matchesPortfolioPrompt(question: string, value: string): boolean {
  const label = profileLabel(question);
  if (!/\bgithub\b/.test(label)) return true;
  if (/^(?:link to )?(?:your )?github or (?:other )?portfolio(?: of past work)?$/.test(label))
    return true;
  if (!/^(?:link to )?(?:your )?github(?: profile)?(?: url| link)?$/.test(label)) return false;
  if (!httpsUrl(value)) return false;
  const url = new URL(value);
  return (
    url.hostname === "github.com" &&
    !url.port &&
    !url.search &&
    !url.hash &&
    /^\/[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?\/?$/i.test(url.pathname)
  );
}

// Answers a form question from Paul's settings, or says why it can't.
export function answerFactual(question: string, settings: readonly Setting[]): FactualAnswer {
  const scope = countryQuestion(question);
  const ownPlace = ownPlaceSponsorship(question);
  const ownPlaceWork = ownPlaceAuthorization(question);
  const requested = scope
    ? CANONICAL_QUESTIONS.find((q) => q.factualField === scope.field)
    : ownPlace
      ? CANONICAL_QUESTIONS.find((q) => q.factualField === "needs_sponsorship")
      : ownPlaceWork
        ? CANONICAL_QUESTIONS.find((q) => q.factualField === "work_authorization")
        : profilePrompt(question);
  const { kind, factualField, match } = classifyQuestion(requested?.text ?? question);
  if (kind !== "factual" || factualField === null || match.status !== "matched")
    return { status: "unanswered", reason: "not_factual", canonical: null };
  // An eligibility question asked in words none of its wordings use is another question (NS-397).
  if (
    KNOWN_WORDING_FIELDS.has(factualField) &&
    (!isKnownWording(question, match.canonical, "") || !fitsEligibility(factualField, question))
  )
    return { status: "unanswered", reason: "not_factual", canonical: null };
  // Only the phone's own country box, word for word: "Country" or "Country of residence" asks
  // where Paul lives or may work, which this answer never says.
  if (factualField === "phone_country" && !isExactWording(question, match.canonical, ""))
    return { status: "unanswered", reason: "not_factual", canonical: null };
  const canonical = canonicalOf(match.canonical);
  const forField = settings.filter((s) => s.field === factualField);
  // A general sponsorship answer has no country or period. As soon as a person starts
  // specifying those, never fall back to their older general answer, even for another country.
  const scoped =
    factualField === "needs_sponsorship" &&
    settings.some(
      (s) => s.field === "needs_sponsorship_now" || s.field === "needs_sponsorship_future",
    );
  if (!scoped && forField.length === 0)
    return { status: "unanswered", reason: "no_setting", canonical };
  // A general preference cannot commit someone to a particular city. Likewise, a
  // near-match such as "where are you currently located in Canada?" adds scope.
  if (
    (factualField === "willing_to_relocate" && !requested) ||
    (factualField === "current_location" &&
      !requested &&
      !isExactWording(question, match.canonical, "")) ||
    (factualField === "needs_sponsorship" && !scoped && !generalSponsorship(question))
  )
    return { status: "unanswered", reason: "form_mismatch", canonical };
  let setting: Setting | undefined;
  if (factualField === "work_authorization" || scoped) {
    setting = scope && scope.field === factualField ? countrySetting(scope, settings) : undefined;
    // No country named: only an answer every stored country and period agrees on.
    if (
      !scope &&
      factualField === "needs_sponsorship" &&
      (generalSponsorship(question) || ownPlace)
    )
      setting = agreedSponsorship(settings);
    if (!scope && factualField === "work_authorization" && ownPlaceWork)
      setting = agreedAuthorization(settings);
    if (!setting) return { status: "unanswered", reason: "no_qualifier", canonical };
    // The employer's examples count a status a saved "no" may not have meant (NS-517): a person
    // answers it. A "yes" stays true however wide the question is.
    if (scope?.field === "needs_sponsorship" && scope.widened && setting.value === "no")
      return { status: "unanswered", reason: "not_factual", canonical: null };
  } else if (QUALIFIED_FIELDS.has(factualField)) {
    // A whole skill such as Go-Gin cannot take a setting for just Go.
    const exact = reusableFact(question)?.qualifier;
    const named = forField.filter(
      (s) =>
        s.qualifier.length > 0 &&
        (exact ? exact.toLowerCase() === s.qualifier.toLowerCase() : names(question, s.qualifier)),
    );
    // No stored qualifier named, or two different ones ("Go and Rust"): never pick one.
    const distinct = new Set(named.map((s) => s.qualifier.toLowerCase()));
    if (distinct.size !== 1) return { status: "unanswered", reason: "no_qualifier", canonical };
    setting = named[named.length - 1];
    // "Canada and the United States", "Go and Kubernetes": the stored value covers only one of
    // them, so answering would claim the rest. The qualifier's own text is taken out first.
    if (setting && LIST.test(removeName(question, setting.qualifier)))
      return { status: "unanswered", reason: "no_qualifier", canonical };
  } else {
    setting = forField[forField.length - 1];
  }
  if (!setting) return { status: "unanswered", reason: "no_setting", canonical };
  // An "A or B" eligibility question answers a "Yes" only in its own exact wording (NS-397).
  if (
    YES_EXACT_FIELDS.has(factualField) &&
    setting.value === "yes" &&
    !isExactWording(question, match.canonical, "")
  )
    return { status: "unanswered", reason: "not_factual", canonical: null };
  if (factualField === "portfolio_url" && !matchesPortfolioPrompt(question, setting.value)) {
    return { status: "unanswered", reason: "form_mismatch", canonical };
  }
  const answer = render(factualField, question, setting.value);
  if (answer === null) return { status: "unanswered", reason: "form_mismatch", canonical };
  return {
    status: "answered",
    answer,
    canonical,
    setting,
    confidence: match.confidence,
    needsReview: true,
  };
}

const canonicalOf = (q: CanonicalQuestion) => ({ id: q.id, text: q.text });

// Whether every word of a label is the canonical question's own wording, a filler word, the
// company's whole name or the setting's own qualifier (NS-277, moved from packages/pipeline in
// NS-407): "Will your spouse require visa sponsorship?" never takes Paul's sponsorship setting.
// The producer maps by it, and the Gate holds a label to it before a package goes out unseen
// (ADR-0050).
export function knownWording(
  label: string,
  canonicalId: string,
  company: string,
  qualifier = "",
): boolean {
  // With a qualifier too: answerFactual gives a general question a per-country setting only when
  // every stored one agrees (agreedSponsorship).
  if (canonicalId === "sponsorship" && qualifier === "") return generalSponsorship(label);
  if (canonicalId === "sponsorship" && (generalSponsorship(label) || ownPlaceSponsorship(label)))
    return true;
  if (canonicalId === "work-authorization" && ownPlaceAuthorization(label)) return true;
  if (canonicalId === "work-authorization" || canonicalId === "sponsorship") {
    const scope = countryQuestion(label);
    return (
      scope !== null &&
      scope.field ===
        (canonicalId === "sponsorship" ? "needs_sponsorship" : "work_authorization") &&
      scope.country === countryKey(qualifier)
    );
  }
  const alias = profilePrompt(label);
  if (alias) return alias.id === canonicalId;
  const canonical = CANONICAL_QUESTIONS.find((q) => q.id === canonicalId);
  if (canonical === undefined) return false;
  const escaped = qualifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const rest =
    qualifier === ""
      ? label
      : label.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "giu"), " ");
  return isKnownWording(rest, canonical, company);
}
