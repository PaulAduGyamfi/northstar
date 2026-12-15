import { z } from "zod";
import type { ApiResult } from "./system";

// The first-run checklist (NS-297, #506): what's left to set up, in everyday words, each with one
// next step. Plain code; Activity shows it (NS-296, #498). The facts are yes or no only
// (`GET /setup`), so nothing here can show Paul's data.
// Since the first-run pass of 2026-12-10 (Paul: "There shouldn't be anything for me to do besides
// login and test it out") it asks only for what the app can't know, never a command: `pnpm start`
// sets up the machine, and every other setting starts on. A step that something broke or Paul
// turned off still shows, and points to the page that fixes it.

// One next step: a place in the app, or (only when nothing in the app can fix it) what to do.
export type SetupStep =
  | { kind: "page"; href: string; label: string }
  | { kind: "note"; label: string };

export type SetupItem = {
  key: keyof SetupView;
  title: string;
  why: string;
  step: SetupStep;
};

// Steps that live on "What Northstar does for you" (NS-377), shown only once Paul turned one off.
const FEATURES: SetupStep = {
  kind: "page",
  href: "/settings/features",
  label: "Turn it on in Settings, What Northstar does for you",
};

// What only Paul can tell Northstar, in the order a new person gives it, then anything that has
// since stopped an application from going out.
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
  // The key is a secret in the settings file, which `pnpm start` asks for; the app can't take it.
  {
    key: "claudeKey",
    title: "Northstar needs your Claude key",
    why: "It reads your resume and drafts your answers with it.",
    step: {
      kind: "note",
      label: "Stop Northstar and start it again. It will ask for your key.",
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
    key: "address",
    title: "Add your postal address",
    why: "Some job sites ask for it. Northstar fills it in only where a form asks.",
    step: {
      kind: "page",
      href: "/settings/contact#address",
      label: "Add it in Settings, Your contact details",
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
    why: "Name the job titles and places you want. Northstar finds companies hiring for them.",
    step: {
      kind: "page",
      href: "/settings/jobs",
      label: "Choose them in Settings, What jobs you want",
    },
  },
  // Daily discovery finds companies from the titles (on from the start, #794). Only once Paul
  // turned it off and watches no company is there nowhere to find jobs.
  {
    key: "companySource",
    title: "Name companies to watch",
    why: "Finding new companies is off, and you watch none. So Northstar has nowhere to look for jobs.",
    step: {
      kind: "page",
      href: "/settings/companies",
      label: "Add them, or start finding new companies, in Settings, Companies to watch",
    },
  },
  // Since NS-377: what still stops an application from going out, in the order it flows. Each
  // starts on (NS-398), so these show only once Paul turned one off or something broke.
  {
    key: "findingJobs",
    title: "Turn on checking for new jobs",
    why: "Northstar reads companies' job lists only while this is on.",
    step: FEATURES,
  },
  {
    key: "preparing",
    title: "Turn on preparing applications",
    why: "Northstar gets an application ready for each strong match only while this is on.",
    step: FEATURES,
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
  // `pnpm start` runs it; a worker that isn't beating stopped or failed to start, and Status says
  // which part and why.
  {
    key: "running",
    title: "Northstar isn't running right now",
    why: "It looks for jobs and prepares applications only while it runs.",
    step: { kind: "page", href: "/health", label: "See why on Status" },
  },
];

// Reuse the checklist destination so Activity's main action opens the actual missing form.
// A note-only step stays at the visible required checklist, never inside a closed disclosure.
export function setupDestination(key: SetupItem["key"] | null): string {
  const step = ITEMS.find((item) => item.key === key)?.step;
  return step?.kind === "page" ? step.href : "#get-started";
}

// Nice to have, never needed before Northstar finds and prepares jobs: they never take the main
// button and never keep the checklist open.
const OPTIONAL: readonly SetupItem[] = [
  {
    key: "googleConnected",
    title: "Connect Gmail and Calendar",
    why: "Northstar can then read replies from companies and spot your interviews. It never sends email.",
    step: {
      kind: "page",
      href: "/settings/google",
      label: "Connect them in Settings, Gmail and Calendar",
    },
  },
  {
    key: "notifications",
    title: "Turn on notifications",
    why: "So you hear when something is waiting for your OK.",
    // The control is further down Activity itself (NS-296).
    step: {
      kind: "page",
      href: "/#notifications",
      label: "Use “Turn on notifications” further down this page",
    },
  },
];

// The answer of `GET /setup`: yes-or-no facts only. Declared after ITEMS on purpose: the plain-words
// test's tag scanner reads a generic's ">" as a closing tag, and it must not reach the commands.
export const SetupBody = z.object({
  resume: z.boolean(),
  contact: z.boolean(),
  address: z.boolean(),
  factualAnswers: z.boolean(),
  preferences: z.boolean(),
  companySource: z.boolean(),
  notifications: z.boolean(),
  running: z.boolean(),
  googleWorking: z.boolean(),
  googleConnected: z.boolean(),
  findingJobs: z.boolean(),
  preparing: z.boolean(),
  sending: z.boolean(),
  browserReady: z.boolean(),
  sendingUnpaused: z.boolean(),
  claudeKey: z.boolean(),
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

// What's left to do, in order; an empty list means everything needed is set up. The browser step
// shows only once sending is on and Northstar runs: before that its own steps come first, and a
// browser that isn't running can't say whether it is ready.
export function setupChecklist(facts: SetupView): SetupItem[] {
  return ITEMS.filter((item) => {
    if (facts[item.key]) return false;
    if (item.key === "browserReady") return facts.sending && facts.running;
    return true;
  });
}

// The optional steps still open. `pushKeys` says whether notifications' keys are set
// (GET /push/key), null when unknown: without them Activity has no button to point at, so the step
// waits until `pnpm start` has made them.
export function optionalSteps(facts: SetupView, pushKeys: boolean | null = null): SetupItem[] {
  return OPTIONAL.filter((item) => {
    if (facts[item.key]) return false;
    if (item.key === "notifications") return pushKeys === true;
    return true;
  });
}

// Shown when the checklist can't be read (the database didn't answer).
export const SETUP_UNREADABLE = "Northstar can't check your setup right now. Nothing is lost.";

// What Activity shows from `GET /setup` (NS-296): what's left to set up, and the optional steps. A read that failed shows SETUP_UNREADABLE instead, and the rest of Today renders as before.
export type TodaySetup =
  | { kind: "read"; left: SetupItem[]; optional: SetupItem[] }
  | { kind: "unreadable"; line: string };

export function todaySetup(
  result: ApiResult<SetupView>,
  pushKeys: boolean | null = null,
): TodaySetup {
  if (result.kind !== "ok") return { kind: "unreadable", line: SETUP_UNREADABLE };
  return {
    kind: "read",
    left: setupChecklist(result.body),
    optional: optionalSteps(result.body, pushKeys),
  };
}
