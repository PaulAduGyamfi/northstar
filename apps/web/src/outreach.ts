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

// "People to write to" on an application's page (NS-538 slice 4b-2): the people Paul picked, from
// GET /outreach/targets. Each address shows its label, never only for a guess (ADR-0085 item 2).
export const ROLES = ["hiring_manager", "recruiter", "team_engineer", "connection"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_WORDS: Record<Role, string> = {
  hiring_manager: "Hiring manager",
  recruiter: "Recruiter",
  team_engineer: "Someone on the team",
  connection: "Someone you know there",
};

export const Target = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  role: z.enum(ROLES),
  knownFrom: z.enum(["linkedin", "contacts", "none"]),
  email: z.string(),
  emailStatus: z.enum(["verified", "pattern_guess"]),
  fromList: z.boolean(),
  optedOut: z.boolean(),
  addedAt: z.string(),
});
export type Target = z.infer<typeof Target>;
export const TargetsBody = z.object({ targets: z.array(Target) });

export const PEOPLE_HEADING = "People to write to";
export const PEOPLE_INTRO =
  "Add up to two people at this company you want to write to. A note you approve waits in your Gmail drafts. Nothing is sent for you.";

// One person's line under their name: the role, and the address with its label.
export function targetLines(t: Target): string[] {
  const label = t.emailStatus === "pattern_guess" ? "a guess" : "one you gave";
  const lines = [ROLE_WORDS[t.role], `${t.email} (${label})`];
  if (t.optedOut) lines.push("Asked not to be written to. Northstar won't draft another note.");
  return lines;
}

// Said before Forget acts (ADR-0085 item 3, NS-538's "Forget wins").
export const FORGET_WARNING =
  "Forget deletes this person and their notes. A draft already in Gmail stays there. If they asked not to be written to, Northstar forgets that too.";

// The add form's answer, by the API's code; never the code itself.
export function addWords(code: string | null): string {
  switch (code) {
    case "added":
      return "Added.";
    case "opted_out":
      return "This person asked not to be written to, so they can't be added.";
    case "too_many_at_company":
      return "You already have two people at this company. Forget one first.";
    case "already_target":
      return "This person is already on the list.";
    case "invalid_target":
      return "Check the name and the email address, then try again.";
    case "not_found":
      return "This application wasn't found.";
    default:
      return "That didn't work. Try again.";
  }
}

export function optOutWords(code: string | null): string {
  switch (code) {
    case "opted_out":
    case "already":
      return "Done. Northstar won't draft another note to this address.";
    default:
      return "That didn't work. Try again.";
  }
}

export function forgetWords(code: string | null): string {
  return code === "forgotten" ? "Forgotten." : "That didn't work. Try again.";
}

// The form's own check before it sends anything, in plain words; null when it may be sent.
export function addProblem(input: {
  firstName: string;
  lastName: string;
  email: string;
}): string | null {
  if (input.firstName.trim() === "" || input.lastName.trim() === "")
    return "Add their first and last name.";
  if (!/^[^\s@<>,"]+@[^\s@<>,"]+\.[^\s@<>,"]+$/.test(input.email.trim()))
    return "Add an email address like name@example.com.";
  return null;
}

// The add form's request body (NS-538 slice 4b-2): always an address Paul typed (`paul`), never a
// guess or a company email, from no list, with trimmed fields and no other key.
export function addBody(
  applicationId: string,
  form: { firstName: string; lastName: string; role: Role; email: string },
) {
  return {
    applicationId,
    contactId: null,
    firstName: form.firstName.trim(),
    lastName: form.lastName.trim(),
    role: form.role,
    knownFrom: "none" as const,
    email: form.email.trim(),
    emailSource: "paul" as const,
  };
}

// Said before an opt-out acts: it can't be undone (ADR-0085 item 5).
export const OPT_OUT_WARNING =
  "Northstar will never draft a note to this address again, for any job. This can't be undone.";
