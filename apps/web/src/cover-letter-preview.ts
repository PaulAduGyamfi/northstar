import { z } from "zod";

// The cover letter an application request sends, as the Queue words it (NS-390 slice 2b): what
// the API's GET /approvals/cover-letter answers, and the lines shown on the card and under the
// PDF. Plain code, so tests need no browser.

export const LetterBody = z.object({ pdfBase64: z.string().nullable() });
export type LetterBody = z.infer<typeof LetterBody>;

// On the card of a package that sends it, without a click.
export const SENDS_LETTER =
  "This application also sends your own cover letter. It goes exactly as you added it, with any details saved inside the file.";
// On the card of a package sending a letter Northstar wrote for him (NS-390 slice 3): it is
// approved only once he has shown it.
export const DRAFTED_LETTER =
  "Northstar wrote a cover letter for this job from your stories and resume. Show it and read it before you approve. To send a different letter, add your own in Settings.";
// The package names a letter Paul removed or replaced since: approving would send a file he
// stopped using, so the API refuses it and the card says what to do instead.
export const LETTER_CHANGED =
  'You changed your cover letter after this application was made. Choose "Not this one", then prepare it again.';
export const SHOW_LETTER = "Show the cover letter";
export const HIDE_LETTER = "Hide the cover letter";
export const OPEN_LETTER = "Open the cover letter in a new tab";
export const LETTER_FRAME = "The cover letter this application sends";
// The request no longer names a letter, or isn't a package of Paul's.
export const LETTER_MISSING =
  "This application's cover letter wasn't found. Choose \"Not this one\" to clear it.";
export const LETTER_NOT_SAVED =
  "The cover letter file for this application isn't saved, so it can't be shown.";
export const LETTER_UNREADABLE = "The cover letter file couldn't be shown. Try again.";
export const LETTER_FAILED = "The cover letter couldn't be read. Try again.";
