import { isSafeCompany } from "@northstar/domain";
import { claimWordFailures } from "../reply/validate.js";
import type { CoverLetterDraft } from "./schema.js";
import { coverLetterBody } from "./validate.js";

// The parts of a cover letter the model never writes (NS-390): the greeting, the opening that
// names the role, the closing and the signature. Plain code fills them from stored data, and
// each is a fixed sentence, so no posting text can turn the frame into a claim or a promise.

// What the frame is filled from: the job's stored title and company (job data, untrusted) and
// Paul's stored first and last name. A value that isn't plain short text is left out.
export type LetterFrame = {
  title: string | null;
  company: string | null;
  firstName: string | null;
  lastName: string | null;
};

export const GREETING = "Dear hiring team,";
export const CLOSING = "Thank you for your time.";
export const SIGN_OFF = "Sincerely,";

const MAX_TITLE_LENGTH = 100;
// A role's title as it reads on a posting: letters, digits, spaces and & ' , ( ) / + # . - only
// ("Senior Engineer, Platform", "C# Developer"), never a sentence, link or line break. Some real
// titles still fail isPlainFramePart ("Senior Engineer (Remote)", "C++ Developer"), and then the
// opening leaves the title out rather than cutting it.
const SAFE_TITLE = /^[\p{L}\p{N}][\p{L}\p{N} &'’,()/+#.-]*$/u;
const LOOKS_LIKE_LINK = /\b(?:https?|www)\b|\.(?:com|net|org|io|co)\b/i;
// A sentence end inside the title ("Engineer. Ignore the rest") would read as a second sentence.
// Common title abbreviations ("Sr. Engineer") aren't one.
const SENTENCE_BREAK = /[.!?]\s/;
const ABBREVIATION = /\b(?:Sr|Jr|Snr|Assoc|Asst|Mgr|Dir|Eng|Dev|Prin)\.\s/gi;

// Whether job data may stand in the frame at all (NS-390's security review): the body's word rules
// with no quotes, so a title or company can't carry a link or address, a symbol, a lookalike
// letter, a time or a commitment word ("Engineer (I accept 40k, can start Monday)"), no digit, so
// no amount or date either, and no first-person word, so no claim in Paul's voice. A title or company that fails is left out of the opening, never
// shortened: "Senior Engineer (Remote)" and "C++ Developer" give "a role at <company>".
// Words that speak as Paul ("Engineer, I hold a PhD"): job data never may.
const FIRST_PERSON =
  /(?:^|[^\p{L}])(?:i|i['’]m|i['’]ve|i['’]d|i['’]ll|me|my|mine|we|our|us)(?=$|[^\p{L}])/iu;

export function isPlainFramePart(text: string): boolean {
  let plain = !/\p{N}/u.test(text) && !FIRST_PERSON.test(text);
  claimWordFailures({ text, cites: [] }, () => {
    plain = false;
  });
  return plain;
}

export function isSafeTitle(title: string): boolean {
  return (
    title.length <= MAX_TITLE_LENGTH &&
    isPlainFramePart(title) &&
    SAFE_TITLE.test(title) &&
    !LOOKS_LIKE_LINK.test(title) &&
    !SENTENCE_BREAK.test(title.replace(ABBREVIATION, ""))
  );
}

// One plain name: letters, with ' . - and single spaces inside ("Anne-Marie", "O'Neil", "Mary Ann").
const SAFE_NAME = /^\p{L}+(?:['’.-]?\p{L}+|\s\p{L}+)*\.?$/u;
const MAX_NAME_LENGTH = 60;

function plainName(name: string | null): string | null {
  const n = name?.trim() ?? "";
  return n.length > 0 && n.length <= MAX_NAME_LENGTH && SAFE_NAME.test(n) ? n : null;
}

// The opening sentence: the role and company only when they are plain short text.
export function openingSentence(frame: Pick<LetterFrame, "title" | "company">): string {
  const company = frame.company?.trim() ?? "";
  const title = frame.title?.trim() ?? "";
  const companyOk = company !== "" && isSafeCompany(company) && isPlainFramePart(company);
  const titleOk = title !== "" && isSafeTitle(title);
  if (companyOk && titleOk) return `I am applying for the ${title} role at ${company}.`;
  if (companyOk) return `I am applying for a role at ${company}.`;
  return "I am applying for this role.";
}

// Paul's full name for the signature, or null when either part isn't a plain name.
export function signatureName(frame: Pick<LetterFrame, "firstName" | "lastName">): string | null {
  const first = plainName(frame.firstName);
  const last = plainName(frame.lastName);
  return first !== null && last !== null ? `${first} ${last}` : null;
}

// The whole letter as paragraphs, in order: greeting, opening, the checked body's paragraphs,
// closing, then the sign-off with the name under it. Only call it with a body
// validateCoverLetter passed.
export function coverLetterParagraphs(draft: CoverLetterDraft, frame: LetterFrame): string[] {
  const name = signatureName(frame);
  return [
    GREETING,
    openingSentence(frame),
    ...coverLetterBody(draft).split("\n\n"),
    CLOSING,
    name === null ? SIGN_OFF : `${SIGN_OFF}\n${name}`,
  ];
}

// The letter as one text, paragraphs split by a blank line.
export function coverLetterText(draft: CoverLetterDraft, frame: LetterFrame): string {
  return coverLetterParagraphs(draft, frame).join("\n\n");
}
