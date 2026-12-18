import { isSingleChoiceKind } from "./generic-package.js";
import { isDisguisedLabel } from "./question-reuse.js";

// The school question (NS-497): "Which university are you currently attending or did you last
// attend?". It asks for a fact in Paul's profile, so code answers it: his newest school, into a
// text box or as the one option that names it. The producer and the Gate both call these, so a
// package can't put the school anywhere else. The school is personal: never in an event or log.

export type SchoolRow = { school: string; startMonth: string | null; endMonth: string | null };

const plain = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim();

// The school attended now, else the one left last. Null when the profile doesn't say which: two
// schools attended now, two left in the same month, or one of several with no dates at all.
export function latestSchool(rows: readonly SchoolRow[]): string | null {
  const names = (list: readonly SchoolRow[]) => [...new Set(list.map((r) => plain(r.school)))];
  const only = (list: readonly SchoolRow[]) => {
    const found = names(list);
    return found.length === 1 ? found[0] || null : null;
  };
  if (names(rows).length <= 1) return only(rows);
  // With no dates, a school could be the first or the last: no guess.
  if (rows.some((r) => r.startMonth === null && r.endMonth === null)) return null;
  const now = rows.filter((r) => r.endMonth === null);
  if (now.length > 0) return only(now);
  // Months are stored as YYYY-MM, so text order is date order.
  const last = rows
    .map((r) => r.endMonth ?? "")
    .sort()
    .at(-1);
  return only(rows.filter((r) => r.endMonth === last));
}

const NOUN =
  "(?:university|college|school|institution)(?:(?: ?/ ?| or )(?:university|college|school|institution))?";
const WHEN = "(?:currently |presently |last |most recently )?";
const ATTEND = `(?:(?:are you ${WHEN}attending)|(?:(?:do|did) you ${WHEN}attend))`;
const RECENCY = "(?:current|latest|last|most recent)";
const SCHOOL_QUESTIONS = [
  // "Which university are you currently attending or did you last attend?"
  new RegExp(`^(?:which|what) ${NOUN} ${ATTEND}(?: or ${ATTEND})?$`),
  // "What is the name of the school you currently attend or last attended?"
  new RegExp(
    `^(?:what is the )?name of (?:the )?${NOUN} you (?:(?:currently |last |most recently )?attend(?:ed)?)(?: or (?:last |most recently )?attended)?$`,
  ),
  // "Current or most recent university"
  new RegExp(
    `^(?:what is )?(?:your )?${RECENCY}(?:(?: or |/)${RECENCY})? ${NOUN}(?: attended)?(?: name)?$`,
  ),
];

// What to pick when the school isn't in the list: an instruction about the options, not part of
// the question. The only trailing text allowed, so no second question rides on the answer.
const NOT_LISTED =
  /[ ,]*(?:\(|- )?(?:please )?(?:select|choose|pick) ["']?other(?: ?\([^()]{0,60}\))?["']? if (?:your|the) (?:university|college|school|institution) is (?:not listed|not (?:on|in) (?:the|this) list|unlisted)\)?[.!]?$/;

// Whether the whole label is the school question. Read by its full wording, so a label with a
// "not" anywhere else, a hidden character or an extra ask is never one.
export function asksLatestSchool(label: string): boolean {
  if (label.length > 300 || isDisguisedLabel(label)) return false;
  const text = plain(label)
    .toLowerCase()
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/ ?\*$/, "");
  const question = text
    .replace(NOT_LISTED, "")
    .replace(/[ ?:.]+$/, "")
    .trim();
  return SCHOOL_QUESTIONS.some((q) => q.test(question));
}

// Spelling only: case, "&" for "and", punctuation and a leading "The". "Example University -
// Springfield" is "Example University, Springfield", never "Example University".
const schoolKey = (name: string) =>
  plain(name)
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['\u2019.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/^the /, "");

// The one option naming the school, or null: none, two, or one hiding characters goes to Paul.
// Northstar never picks "Other" for him.
export function schoolOption(
  school: string,
  kind: string | null,
  options: readonly string[],
): number | null {
  const want = schoolKey(school);
  if (want === "" || !isSingleChoiceKind(kind)) return null;
  const hits = options.flatMap((option, i) => (schoolKey(option) === want ? [i] : []));
  const index = hits.length === 1 ? hits[0] : undefined;
  if (index === undefined || isDisguisedLabel(options[index] ?? "")) return null;
  return index;
}
