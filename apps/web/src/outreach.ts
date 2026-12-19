import { z } from "zod";

// An outreach note in To approve (NS-538, ADR-0085): the note Paul approves, to whom, and whether
// the address is one he typed or a guess. Shown only when he asks ("Show the note"), as plain text,
// and his Approve waits until it was shown (ADR-0085 item 2: the label is seen before approval).

export const OutreachNoteBody = z.object({
  to: z.string(),
  emailStatus: z.enum(["verified", "pattern_guess"]),
  subject: z.string(),
  body: z.string(),
  cites: z.array(z.string()),
});
export type OutreachNoteBody = z.infer<typeof OutreachNoteBody>;

// Said on the card until the note was shown.
export const SHOW_NOTE_FIRST = "Show the note and check who it goes to before you approve it.";

// Said under a guessed address, every time it shows.
export const GUESS_WARNING =
  "This address is a guess made from the person's name and the company's web address. It may be wrong.";

// Said under an address that isn't a guess (ADR-0085 item 2: every address shows its label).
export const VERIFIED_LINE =
  "You gave this address, or an email from the company showed it. It isn't a guess.";

// The note's lines, in a fixed order: who it goes to, the address's label, the
// subject, the note, and how many of Paul's lines back it (never their ids).
export function noteLines(note: OutreachNoteBody): string[] {
  const lines = [`To: ${note.to}`];
  lines.push(note.emailStatus === "pattern_guess" ? GUESS_WARNING : VERIFIED_LINE);
  lines.push(`Subject: ${note.subject}`, note.body);
  const n = note.cites.length;
  lines.push(
    n === 1
      ? "It is backed by 1 line from your stories or resume."
      : `It is backed by ${n} lines from your stories or resume.`,
  );
  return lines;
}
