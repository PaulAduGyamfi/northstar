import { z } from "zod";
import type { ApiResult } from "./system";

// The first-run checklist (NS-297, #506): what's left to set up, in everyday words, each with one
// next step. Plain code; Today shows it (NS-296, #498). The facts are yes or no only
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
  // First when it happens (NS-320 slice 4): Paul set it up once and it stopped, so new email and
  // interviews wait for him. Never shown before he connects; connecting stays optional.
  {
    key: "googleWorking",
    title: "Reconnect Gmail and Calendar",
    why: "Google stopped letting Northstar read them, so new email and interviews wait for you.",
    step: {
      kind: "page",
      href: "/settings/google",
      label: "Reconnect them in Settings, Gmail and Calendar",
    },
  },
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
      kind: "page",
      href: "/settings/contact",
      label: "Add them in Settings, Your contact details",
    },
  },
  {
    key: "factualAnswers",
    title: "Answer two questions every form asks",
    why: "Whether you can work in the country, and whether you need a visa sponsor.",
    step: {
      kind: "page",
      href: "/settings/answers",
      label: "Answer them in Settings, Answers for application forms",
    },
  },
  {
    key: "preferences",
    title: "Tell Northstar what jobs you want",
    why: "It only suggests jobs that match the titles you name.",
    step: {
      kind: "page",
      href: "/settings/jobs",
      label: "Choose them in Settings, What jobs you want",
    },
  },
  {
    key: "watchedBoard",
    title: "Pick companies to watch",
    why: "Northstar checks their job pages for new openings.",
    step: {
      kind: "page",
      href: "/settings/companies",
      label: "Add them in Settings, Companies to watch",
    },
  },
  {
    key: "notifications",
    title: "Turn on notifications",
    why: "So you hear when something is waiting for your OK.",
    // The control is further down Today itself (NS-296).
    step: {
      kind: "page",
      href: "/#notifications",
      label: "Use “Turn on notifications” further down this page",
    },
  },
  {
    key: "running",
    title: "Start Northstar",
    why: "It looks for jobs and prepares applications only while it runs.",
    step: { kind: "commands", label: TERMINAL, commands: ["pnpm start"] },
  },
];

// The answer of `GET /setup`: eight yes-or-no facts. Declared after ITEMS on purpose: the plain-words
// test's tag scanner reads a generic's ">" as a closing tag, and it must not reach the commands.
export const SetupBody = z.object({
  resume: z.boolean(),
  contact: z.boolean(),
  factualAnswers: z.boolean(),
  preferences: z.boolean(),
  watchedBoard: z.boolean(),
  notifications: z.boolean(),
  running: z.boolean(),
  googleWorking: z.boolean(),
});
export type SetupView = z.infer<typeof SetupBody>;

// What's left to do, in order; an empty list means everything is set up.
export function setupChecklist(facts: SetupView): SetupItem[] {
  return ITEMS.filter((item) => !facts[item.key]);
}

// The one line Today shows about whether Northstar is running.
export function runningLine(facts: Pick<SetupView, "running">): string {
  return facts.running
    ? "Northstar is running."
    : "Northstar is paused. The last step below shows how to start it.";
}

// Shown when the checklist can't be read (the database didn't answer).
export const SETUP_UNREADABLE = "Northstar can't check your setup right now. Nothing is lost.";

// What Today shows from `GET /setup` (NS-296): whether Northstar is running, and what's left to set
// up. A read that failed shows SETUP_UNREADABLE instead, and the rest of Today renders as before.
export type TodaySetup =
  | { kind: "read"; running: string; left: SetupItem[] }
  | { kind: "unreadable"; line: string };

export function todaySetup(result: ApiResult<SetupView>): TodaySetup {
  if (result.kind !== "ok") return { kind: "unreadable", line: SETUP_UNREADABLE };
  return { kind: "read", running: runningLine(result.body), left: setupChecklist(result.body) };
}
