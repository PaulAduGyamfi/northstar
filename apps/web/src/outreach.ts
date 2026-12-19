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

// "Draft a note" (NS-538 slice 4b-4): offered only while the API says drafting is on
// (`GET /outreach/drafting`), never for a person who opted out or an application that ended.
export const DraftingBody = z.object({ on: z.boolean() });
export const DRAFT_LABEL = "Draft a note";
// How long the press waits for an answer: one model attempt's limit (two minutes) and a little
// more. The model's own retries can take longer, and then the note may still arrive after the page
// stops waiting: DRAFT_TIMED_OUT says so. A second press gets `busy` or `already_waiting`, never a
// second note.
export const DRAFT_TIMEOUT_MS = 130_000;

// Said when the page stopped waiting: the note may still arrive in To approve, never here.
export const DRAFT_TIMED_OUT =
  "No answer in time. The note may still arrive in To approve, so look there before you try again.";

// The answer to "Draft a note", by the API's code; never the code itself.
export function draftWords(code: string | null): string {
  switch (code) {
    case "drafted":
      return "Drafted. The note waits in To approve. Nothing is sent.";
    case "already_waiting":
      return "A note to this person already waits in To approve.";
    case "opted_out":
      return "This person asked not to be written to, so no note was drafted.";
    case "ended":
      return "This application has ended, so no note was drafted.";
    case "daily_limit":
      return "You've reached today's limit of notes. Try again tomorrow.";
    case "no_evidence":
      return "Add a story or your resume first. A note needs something you did to point to.";
    case "not_drafted":
      return "Northstar couldn't draft a note your stories back up. Nothing was saved.";
    case "off":
    case "paused":
      return "Drafting notes is paused right now. Nothing was saved.";
    case "busy":
      return "A note is already being drafted. Wait a moment, then try again.";
    case "not_found":
      return "This person is no longer on the list. Reload the page.";
    default:
      return "That didn't work. Try again.";
  }
}

// The request id a good "Draft a note" answered with, or null for any other answer.
export function draftedRequest(ok: boolean, reply: unknown): string | null {
  if (!ok || typeof reply !== "object" || reply === null) return null;
  const id = (reply as Record<string, unknown>).requestId;
  return typeof id === "string" ? id : null;
}

// To approve, opened on the drafted note, built from a checked id only.
export function draftedHref(requestId: string): string | null {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(requestId)
    ? `/approvals?request=${requestId}`
    : null;
}

// What came of writing to someone (NS-538 slice 4c-1, OUT-007), Paul's own word. Read apart from
// the people: a failed read shows nothing recorded and still offers the buttons.
export const OUTCOMES = ["replied", "referral", "intro"] as const;
export type Outcome = (typeof OUTCOMES)[number];
export const OutcomesBody = z.object({
  outcomes: z.array(z.object({ targetId: z.string(), outcome: z.enum(OUTCOMES) })),
});

// The button for each outcome, and the line once it is recorded.
export const OUTCOME_BUTTONS: Record<Outcome, string> = {
  replied: "They replied",
  referral: "They referred me",
  intro: "They introduced me to someone",
};
const OUTCOME_LINES: Record<Outcome, string> = {
  replied: "They replied.",
  referral: "They referred you.",
  intro: "They introduced you to someone.",
};

// Said before an outcome is saved: it stays and can't be taken back.
export const OUTCOME_WARNING = "This stays under What happened and can't be taken back. Save it?";

// One person's recorded outcomes, in the fixed order, as lines.
export function outcomeLines(recorded: readonly Outcome[]): string[] {
  return OUTCOMES.filter((o) => recorded.includes(o)).map((o) => OUTCOME_LINES[o]);
}

// The answer to an outcome button, by the API's code; never the code itself.
export function outcomeWords(code: string | null): string {
  switch (code) {
    case "recorded":
    case "already":
      return "Saved. It shows under What happened.";
    case "not_found":
      return "This person is no longer on the list. Reload the page.";
    default:
      return "That didn't work. Try again.";
  }
}

// "Draft a follow-up" (NS-538 slice 4c-3b, OUT-006): the one follow-up to a person, fixed words for
// Paul's OK in To approve. Offered for anyone who hasn't opted out on an open application; the
// server decides whether it is time, and says why not.
export const FOLLOW_UP_LABEL = "Draft a follow-up";

// The answer to "Draft a follow-up", by the API's code; never the code itself.
export function followUpWords(code: string | null): string {
  switch (code) {
    case "drafted":
      return "Drafted. The follow-up waits in To approve. Nothing is sent.";
    case "no_first_note":
      return "Your first note to them isn't in your Gmail drafts yet.";
    case "too_soon":
      return "Your first note went into your drafts less than a week ago. Try again later.";
    case "already_followed_up":
      return "This person already has a follow-up. They get only one.";
    case "company_replied":
      return "The company wrote back, so there's no follow-up to write.";
    case "opted_out":
      return "This person asked not to be written to, so no follow-up was drafted.";
    case "ended":
      return "This application has ended, so no follow-up was drafted.";
    case "daily_limit":
      return "You've reached today's limit of notes. Try again tomorrow.";
    case "not_found":
      return "This person is no longer on the list. Reload the page.";
    default:
      return "That didn't work. Try again.";
  }
}
