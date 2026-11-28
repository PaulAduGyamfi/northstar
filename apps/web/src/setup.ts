import { z } from "zod";

// The first-run checklist (NS-297, #506): what's left to set up, in everyday words, each with one
// next step. Plain code with no page yet; Today shows it (#498). The facts are yes or no only
// (`GET /setup`), so nothing here can show Paul's data. Commands are typed in a terminal: they
// are the only way to do some steps today, and each is shown whole so it can be copied.

// One next step: a place in the app, or what to type in a terminal. Angle brackets mark what to
// fill in, always inside quotes, so a pasted line that wasn't filled in can't be read as a file.
export type SetupStep =
  | { kind: "page"; href: string; label: string }
  | { kind: "commands"; label: string; commands: string[] };

export type SetupItem = {
  key: keyof SetupView;
  title: string;
  why: string;
  step: SetupStep;
};

const TERMINAL = "Type this in a terminal, in the Northstar folder:";

// In the order a new person does them: who you are, what you want, where to look, how to hear
// back, then start it.
const ITEMS: readonly SetupItem[] = [
  {
    key: "resume",
    title: "Add your resume",
    why: "Northstar builds every application from it.",
    step: { kind: "page", href: "/settings/resume", label: "Add it in Settings, Your resume" },
  },
  {
    key: "contact",
    title: "Add your contact details",
    why: "Your name, email and phone go on each application.",
    step: {
      kind: "commands",
      label: TERMINAL,
      commands: [
        'pnpm --filter @northstar/profile profile contact set --first "<first name>" --last "<last name>" --email "<email>" --phone "<phone>"',
      ],
    },
  },
  {
    key: "factualAnswers",
    title: "Answer two questions every form asks",
    why: "Whether you can work in the country, and whether you need a visa sponsor.",
    step: {
      kind: "commands",
      label: TERMINAL,
      commands: [
        'pnpm --filter @northstar/profile profile settings set work_authorization yes --for "<country>"',
        "pnpm --filter @northstar/profile profile settings set needs_sponsorship no",
      ],
    },
  },
  {
    key: "preferences",
    title: "Tell Northstar what jobs you want",
    why: "It only suggests jobs that match the titles you name.",
    step: {
      kind: "commands",
      label: TERMINAL,
      commands: [
        'pnpm --filter @northstar/sources jobs prefs set titles "<job title>, <job title>"',
      ],
    },
  },
  {
    key: "watchedBoard",
    title: "Pick companies to watch",
    why: "Northstar checks their job pages for new openings.",
    step: {
      kind: "commands",
      label: TERMINAL,
      commands: [
        `pnpm --filter @northstar/sources jobs watch add "<link to the company's jobs page>" --tier 1`,
      ],
    },
  },
  {
    key: "notifications",
    title: "Turn on notifications",
    why: "So you hear when something is waiting for your OK.",
    step: { kind: "page", href: "/", label: "Use “Turn on notifications” on Today" },
  },
  {
    key: "running",
    title: "Start Northstar",
    why: "It looks for jobs and prepares applications only while it runs.",
    step: { kind: "commands", label: TERMINAL, commands: ["pnpm start"] },
  },
];

// The answer of `GET /setup`: seven yes-or-no facts. Declared after ITEMS on purpose: the plain-words
// test's tag scanner reads a generic's ">" as a closing tag, and it must not reach the commands.
export const SetupBody = z.object({
  resume: z.boolean(),
  contact: z.boolean(),
  factualAnswers: z.boolean(),
  preferences: z.boolean(),
  watchedBoard: z.boolean(),
  notifications: z.boolean(),
  running: z.boolean(),
});
export type SetupView = z.infer<typeof SetupBody>;

// What's left to do, in order; an empty list means everything is set up.
export function setupChecklist(facts: SetupView): SetupItem[] {
  return ITEMS.filter((item) => !facts[item.key]);
}

// The one line Today shows about whether Northstar is running.
export function runningLine(facts: Pick<SetupView, "running">): string {
  return facts.running
    ? "Northstar is running"
    : "Northstar is paused. The last step below shows how to start it.";
}

// Shown when the checklist can't be read (the database didn't answer).
export const SETUP_UNREADABLE =
  "Northstar can't check your setup right now. Try again in a minute.";
