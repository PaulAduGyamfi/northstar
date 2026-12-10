import { z } from "zod";
import { inGuide } from "./setup-guide";
import type { ApiResult } from "./system";

// The first-run checklist (NS-297, #506): what's left to set up, in everyday words, each with one
// next step. Plain code; Today shows it (NS-296, #498). The facts are yes or no only
// (`GET /setup`), so nothing here can show Paul's data. Commands are typed in a terminal: they
// are the only way to do some steps today, and each is shown whole so it can be copied.

// One next step: a place in the app, or what to type in a terminal. Angle brackets mark what to
// fill in, always inside quotes, so a pasted line that wasn't filled in can't be read as a file.
export type SetupStep =
  | { kind: "page"; href: string; label: string }
  | { kind: "commands"; label: string; commands: string[] }
  // A section of the setup guide to follow, named through `inGuide` (nothing to type here).
  | { kind: "guide"; label: string };

export type SetupItem = {
  key: keyof SetupView;
  title: string;
  why: string;
  step: SetupStep;
};

const TERMINAL = "Type this in a terminal, in the Northstar folder:";

// Steps that live on "What Northstar does for you" (NS-377).
const FEATURES: SetupStep = {
  kind: "page",
  href: "/settings/features",
  label: "Turn it on in Settings, What Northstar does for you",
};

// Steps that live in the settings file, which only Paul edits (NS-377). The check names what's
// missing without showing a value.
const SETTINGS_FILE: SetupStep = {
  kind: "commands",
  label: `Follow ${inGuide("turningOn")}. To see what's missing, type this in a terminal, in the Northstar folder:`,
  commands: ["pnpm beta:check"],
};

// Notifications need a pair of keys in the settings file first (the 2026-12-10 click-through):
// until they are there, Today has no "Turn on notifications" button to point at.
const NOTIFICATION_KEYS: SetupStep = {
  kind: "guide",
  label: `Follow ${inGuide("notifications")} to make the keys it needs, then start Northstar again.`,
};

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
  // Since NS-377: what still stops an application from going out, in the order it flows.
  {
    key: "claudeKey",
    title: "Add your Claude key",
    why: "Northstar needs it to sort your email and to draft answers.",
    step: SETTINGS_FILE,
  },
  {
    key: "findingJobs",
    title: "Turn on checking for new jobs",
    why: "Northstar reads the job lists of the companies you watch only while this is on.",
    step: FEATURES,
  },
  {
    key: "preparing",
    title: "Turn on preparing applications",
    why: "Northstar gets an application ready for each strong match only while this is on.",
    step: FEATURES,
  },
  // Since NS-377: matching email and interviews needs a company's own address. Only a company
  // with a saved job can take one, so it comes after the steps that find and save jobs.
  {
    key: "companyDomains",
    title: "Add a company's web address",
    why: "It lets Northstar match email and interviews to your jobs. A company shows there once you save one of its jobs.",
    step: {
      kind: "page",
      href: "/settings/domains",
      label: "Add one in Settings, Company web addresses",
    },
  },
  {
    key: "sending",
    title: "Turn on sending applications",
    why: "Nothing goes out until this is on. Each one still waits for your OK.",
    step: FEATURES,
  },
  {
    key: "browserReady",
    title: "Give Northstar a browser to send with",
    why: "Sending is on, but the browser Northstar sends with isn't working.",
    // Status says which cause it is (no Chrome named, the wrong one, a failed start) and its fix.
    step: { kind: "page", href: "/health", label: "See what to fix on Status" },
  },
  {
    key: "sendingUnpaused",
    title: "Resume sending",
    why: "Sending is paused on the Status page, so nothing goes out.",
    step: { kind: "page", href: "/health", label: "Resume it on Status, under Pause or resume" },
  },
  {
    key: "running",
    title: "Start Northstar",
    why: "It looks for jobs and prepares applications only while it runs.",
    step: { kind: "commands", label: TERMINAL, commands: ["pnpm start"] },
  },
];

// The answer of `GET /setup`: yes-or-no facts only. Declared after ITEMS on purpose: the plain-words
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
  findingJobs: z.boolean(),
  preparing: z.boolean(),
  sending: z.boolean(),
  browserReady: z.boolean(),
  sendingUnpaused: z.boolean(),
  claudeKey: z.boolean(),
  companyDomains: z.boolean(),
});
export type SetupView = z.infer<typeof SetupBody>;

// Steps that never take Today's main button (NS-377): a pause Paul chose, which the runbook says
// to keep until he has watched it work, and the browser, which has its own "Set up sending"
// button (NS-360). Both still show in the checklist.
const NOT_FOR_MAIN: ReadonlySet<SetupItem["key"]> = new Set(["sendingUnpaused", "browserReady"]);

// What's left that should take Today's main button, in order.
export function mainSetup(left: readonly SetupItem[]): SetupItem[] {
  return left.filter((item) => !NOT_FOR_MAIN.has(item.key));
}

// What's left to do, in order; an empty list means everything is set up. The browser step shows
// only once sending is on and Northstar runs: before that its own steps come first, and a browser
// that isn't running can't say whether it is ready.
// `pushKeys` says whether notifications' keys are set (GET /push/key), null when unknown: without
// them the notifications step sends Paul to the guide, since Today has no button to press yet.
export function setupChecklist(facts: SetupView, pushKeys: boolean | null = null): SetupItem[] {
  return ITEMS.filter((item) => {
    if (facts[item.key]) return false;
    if (item.key === "browserReady") return facts.sending && facts.running;
    return true;
  }).map((item) =>
    item.key === "notifications" && pushKeys === false
      ? { ...item, step: NOTIFICATION_KEYS }
      : item,
  );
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

export function todaySetup(
  result: ApiResult<SetupView>,
  pushKeys: boolean | null = null,
): TodaySetup {
  if (result.kind !== "ok") return { kind: "unreadable", line: SETUP_UNREADABLE };
  return {
    kind: "read",
    running: runningLine(result.body),
    left: setupChecklist(result.body, pushKeys),
  };
}
