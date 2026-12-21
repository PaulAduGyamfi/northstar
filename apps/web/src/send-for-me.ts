import { z } from "zod";

// Settings → "Send applications for me" (NS-326, APPLY-004): the words and choices for Paul's one
// rule that lets Northstar send an application without asking him. The server checks the rule with
// the same code that decides each application; this file only words it.

export const RuleBody = z.object({
  minFit: z.number().int(),
  allowHighConfidenceAnswers: z.boolean(),
  maxFreeTextWords: z.number().int(),
  maxPerDay: z.number().int().nullable(),
});
export type Rule = z.infer<typeof RuleBody>;

export const SendForMeBody = z.object({
  on: z.boolean(),
  rule: RuleBody.nullable(),
  otherRules: z.number().int(),
});

export const PreviewBody = z.object({
  looked: z.number().int(),
  wouldSend: z.number().int(),
  days: z.number().int(),
});

// What the form starts from before Paul has saved a rule: strict, so one careless Save sends little.
export const STARTING_RULE: Rule = {
  minFit: 85,
  allowHighConfidenceAnswers: false,
  maxFreeTextWords: 100,
  maxPerDay: 3,
};

// The pickers' choices. The value in force is always one of them, even if it was saved elsewhere.
const withValue = (choices: number[], value: number) =>
  [...new Set([...choices, value])].sort((a, b) => a - b);
export const fitChoices = (value: number) =>
  withValue([55, 60, 65, 70, 75, 80, 85, 90, 95, 100], value);
export const wordChoices = (value: number) => withValue([0, 50, 100, 150, 200, 300], value);
export const dayChoices = (value: number | null) =>
  value === null
    ? [1, 2, 3, 4, 5, 10, 15, 20, 25]
    : withValue([1, 2, 3, 4, 5, 10, 15, 20, 25], value);

// The page's lines, each short and in everyday words (the plain-words test reads them).
export const SEND_WORDS = {
  intro:
    "Northstar can send some applications without asking you first. Each way below says when it does.",
  ownTitle: "Your own rule",
  off: "This rule is off. Other sending rules may still apply.",
  on: "On. Applications that meet these rules go out by themselves.",
  always: "It only sends on job sites it knows, to forms it has sent before.",
  undo: "You get two minutes to stop each one before it goes.",
  waitsForNow:
    "This rule still counts answers from your settings, like your visa status, as new. So it sends only a few.",
  turnedDown: "A job you turned down before always waits for you.",
  fitLabel: "Only jobs that match you at least",
  answersLabel: "Which saved answers it may use",
  exactOnly: "Only answers you approved, word for word",
  closeToo: "Also answers to the same question in other words",
  wordsLabel: "Longest written answer, in words",
  dayLabel: "At most this many a day",
  noLimit: "No daily limit",
  turnOn: "Turn on",
  turnOff: "Turn off",
  save: "Save",
  check: "Check what it would have sent",
} as const;

// How many rules saved some other way the page doesn't show, so Paul isn't surprised by them.
export function otherRulesLine(n: number): string | null {
  if (n === 0) return null;
  return n === 1
    ? "One more rule was saved another way. Saving here replaces it."
    : `${n} more rules were saved another way. Saving here replaces them.`;
}

// The check's answer: what the rule would have done over the last month.
export function previewLine(p: z.infer<typeof PreviewBody>): string {
  if (p.looked === 0)
    return `No applications were ready in the last ${p.days} days, so there is nothing to check.`;
  const sent =
    p.wouldSend === 1
      ? "1 would have gone out by itself"
      : `${p.wouldSend} would have gone out by themselves`;
  const of = p.looked === 1 ? "Of 1 application" : `Of ${p.looked} applications`;
  return `${of} in the last ${p.days} days, ${sent}.`;
}

// What a save answered, in words. The server names a refused field; the form's pickers only offer
// allowed values, so a refusal means something changed under it.
export function saveWords(status: number, on: boolean): string {
  if (status === 200) {
    return on
      ? "Saved. From now on, applications that meet these rules go out by themselves."
      : "Saved. This rule is off. Other sending rules may still apply.";
  }
  if (status === 400) return "That did not save. Pick each choice again, then save.";
  if (status === 401) return "You are signed out. Sign in again, then save.";
  return "That did not save. Try again in a minute.";
}

// The body a save sends.
export const saveBody = (on: boolean, rule: Rule) => JSON.stringify({ on, rule: on ? rule : null });

// The other kinds Northstar may approve for Paul (ADR-0043, NS-352 slice 2): one switch each.
// Since NS-408 (ADR-0053) prep plans, follow-ups and recruiter replies start on.
export const KIND_KEYS = ["prep_plan", "follow_up_nudge", "recruiter_reply", "answer"] as const;
export type KindKey = (typeof KIND_KEYS)[number];

const KindState = z.object({
  on: z.boolean(),
  maxPerDay: z.number().int().nullable(),
  // On as Northstar starts out: Paul hasn't picked a limit of his own.
  byDefault: z.boolean(),
});
export type KindState = z.infer<typeof KindState>;
export const KindsBody = z.object({
  prep_plan: KindState,
  follow_up_nudge: KindState,
  recruiter_reply: KindState,
  answer: KindState,
});

// Said under a kind that is on as Northstar starts out.
export const KIND_BY_DEFAULT = "This is how Northstar starts out. You can turn it off here.";

// Each switch's words: what approving it does, and what it never does.
export const KIND_WORDS: Record<
  KindKey,
  { title: string; what: string; limits: string; on: string; off: string }
> = {
  prep_plan: {
    title: "Interview prep time",
    what: "Northstar can say yes to prep time before an interview without asking you first.",
    limits: "It only does this for interviews you said are real, and only on its own calendar.",
    on: "On. Northstar says yes to each prep plan for you.",
    off: "Off. Each prep plan waits for you under Review.",
  },
  follow_up_nudge: {
    title: "Follow-up emails",
    what: "Northstar can say yes to a short follow-up when a company goes quiet.",
    limits:
      "It only does this for its own short note, to an email address at a company site you gave it.",
    on: "On. Northstar says yes to each follow-up for you. You still send each one yourself.",
    off: "Off. Each follow-up waits for you under Review.",
  },
  recruiter_reply: {
    title: "Replies to recruiters",
    what: "Northstar can say yes to a short, set reply when a recruiter writes to you.",
    limits:
      "It picks the reply from the email's grade and adds nothing else. You still send each one yourself.",
    on: "On. Northstar says yes to each set reply for you. You still send each one yourself.",
    off: "Off. Each reply to a recruiter waits for you under Review.",
  },
  answer: {
    title: "Grounded answers",
    what: "Northstar can save a new drafted answer when each sentence quotes your stories or your resume.",
    limits:
      "Answers you type or edit still wait for you. You read a saved answer before any application sends it.",
    on: "On. Northstar saves grounded draft answers for you after two minutes.",
    off: "Off. Every drafted answer waits for you under Review.",
  },
};

export const KIND_UNDO = "You get two minutes to stop each one.";

// What a switch's save answered, in words.
export function kindSaveWords(status: number): string {
  if (status === 200) return "Saved.";
  if (status === 400) return "That did not save. Pick the limit again, then save.";
  if (status === 401) return "You are signed out. Sign in again, then save.";
  return "That did not save. Try again in a minute.";
}

// The body a switch's save sends.
export const kindSaveBody = (kind: KindKey, on: boolean, maxPerDay: number | null) =>
  JSON.stringify({ kind, on, maxPerDay });

// The built-in rule (ADR-0050, NS-407): an application made only from Paul's own details goes out
// by itself. NS-416 gives it a switch here, which flips its pause switch on Status
// (`agent:profile-send`, PROFILE_SEND_SWITCH in packages/domain) and nothing else.
export const PROFILE_SWITCH = "agent:profile-send";

export const PROFILE_WORDS = {
  title: "Applications made only from your details",
  on: "On. These go out by themselves.",
  off: "Off. These wait for you under Review.",
  what: "Some applications use only what you saved: your contact details, your resume, your answers in Settings and answers you approved.",
  waits:
    "Anything Northstar wrote for you, like a drafted answer or cover letter, still waits for your one click.",
  limits: "It only sends jobs that match you well, and at most 25 a day.",
  undo: "You get two minutes to stop each one before it goes.",
  unknown: "Northstar can't tell right now whether this is on.",
} as const;

// The one button that pauses or resumes the built-in rule.
export function profileButton(on: boolean): string {
  return on ? "Stop sending these by themselves" : "Send these by themselves";
}

// The reason stored with the switch, as Status asks for one.
export function profileReason(on: boolean): string {
  return on
    ? "Stopped sending applications made only from your details"
    : "Started sending applications made only from your details";
}

// Whether the built-in rule is on, from Status's parts: no row for its switch means on, and a
// health list that couldn't be read means unknown (null), never on.
export function profileSendOn(
  subsystems: readonly { subsystem: string; kind: string; health: string }[] | null,
): boolean | null {
  if (subsystems === null) return null;
  const row = subsystems.find((s) => s.kind === "switch" && s.subsystem === PROFILE_SWITCH);
  return row === undefined || row.health === "healthy";
}

// What a refused or failed change says.
export function profileWords(status: number): string {
  if (status === 401) return "You've been signed out. Sign in again.";
  return "That didn't work. Nothing changed. Try again.";
}
