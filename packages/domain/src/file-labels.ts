// Which file a general filler upload asks for, by its label (NS-390): the resume or the cover
// letter, each by its own words, and neither when the label names both ("Resume or cover letter"),
// so it waits for Paul. One rule for the producer's map (`packages/pipeline`) and the Gate
// (`packages/db`), so a package can't put a file into a box the Gate would read differently.
// Plain code: the label is the employer's untrusted text, only ever compared to fixed phrases.

// A label as a plain lowercase phrase: NFKC, the required marks, stars and colons dropped,
// whitespace collapsed, and a leading "your", "legal" or "preferred" dropped.
export function plainLabel(label: string): string {
  return label
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\(required\)|\(optional\)/g, " ")
    .replace(/[*:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(your|legal|preferred) /, "");
}

const COVER_LETTER = /\bcover\s+letter\b/;
const RESUME = /(?<![\p{L}\p{N}])(r[eé]sum[eé]|cv|curriculum vitae)(?![\p{L}\p{N}])/u;

// Whether a label names a cover letter (in any box, a file or a text box).
export const namesCoverLetter = (label: string): boolean => COVER_LETTER.test(plainLabel(label));

// The resume, by its own words; a label that also names a cover letter is not it.
export const isResumeLabel = (label: string): boolean =>
  RESUME.test(plainLabel(label)) && !namesCoverLetter(label);

// A cover letter, by its own words; a label that also names the resume is not it.
export const isCoverLetterLabel = (label: string): boolean =>
  namesCoverLetter(label) && !RESUME.test(plainLabel(label));
