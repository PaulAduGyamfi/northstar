import { z } from "zod";
import { inGuide } from "./setup-guide";

// Settings → "What Northstar does for you" (NS-319, ADR-0035): the features Paul turns on and off
// in the app, as the server answers them, in everyday words (#574: short sentences, what it does,
// what it costs, what it never does). The server checks every value; the checks here only keep
// an obviously bad one from being sent.

// The settings this page can change: a copy of LIVE_FEATURES in packages/domain (the web app holds
// no server package). A key the server sends that isn't here is left off the page.
export const FEATURE_KEYS = [
  "board_poll",
  "job_pipeline",
  "queue_daily_cap",
  "apply_browser",
  "answer_drafts",
  // NS-390: drafting a cover letter for a form that requires one.
  "cover_letters",
  "recruiter_extract",
  "recruiter_replies",
  "follow_up_nudges",
  "job_embeddings",
  "duplicate_threshold",
  // NS-382: finding new companies' job lists through a public web index, once a day.
  "discovery_seed",
] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

const Feature = z.discriminatedUnion("kind", [
  z.object({ key: z.string(), kind: z.literal("switch"), on: z.boolean(), setByYou: z.boolean() }),
  z.object({
    key: z.string(),
    kind: z.literal("count"),
    value: z.number().int(),
    min: z.number().int(),
    max: z.number().int(),
    setByYou: z.boolean(),
  }),
  z.object({
    key: z.string(),
    kind: z.literal("share"),
    value: z.number().nullable(),
    min: z.number(),
    max: z.number(),
    setByYou: z.boolean(),
  }),
]);
export type Feature = z.infer<typeof Feature>;
// The preset the settings match (NS-351 slice 2), or "custom". Read leniently: a name this page
// doesn't know reads as custom, never as a code on screen.
export const FeaturesBody = z.object({
  features: z.array(Feature),
  preset: z.string().optional(),
});

export type FeatureWords = {
  // The setting's name, as a person would say what it does.
  title: string;
  // What it does, in one or two short sentences.
  does: string;
  // What it costs.
  costs: string;
  // What it never does.
  never: string;
  // What it needs that the page can't set, said plainly (sending's browser, NS-319 slice 2).
  needs?: string;
};

export const FEATURE_WORDS: Record<FeatureKey, FeatureWords> = {
  board_poll: {
    title: "Check company job lists for new jobs",
    does: "Northstar checks the job lists of the companies you watch for new jobs. It scores each new job for how well it fits you.",
    costs: "It costs nothing. It does not use paid AI.",
    never:
      "It never applies for a job. It may start watching a company it finds in a job, unless you stopped that under Companies to watch.",
  },
  job_pipeline: {
    title: "Get applications ready for good jobs",
    does: "Northstar picks new jobs that fit you well. For each one, it makes your resume fit the job and fills in the form. Then it asks you to check it.",
    costs: "It costs nothing. It does not use paid AI.",
    never:
      "It never sends an application you did not approve, unless you made a rule that lets it.",
  },
  queue_daily_cap: {
    title: "Most new applications in a day",
    does: "Northstar gets no more than this many new applications ready each day.",
    costs: "It costs nothing.",
    never: "It never goes over 25 in a day.",
  },
  apply_browser: {
    title: "Send applications you approved",
    does: "Northstar opens each application you approved in a web browser on this computer. It fills in the form and sends it.",
    costs: "It costs nothing. It does not use paid AI.",
    never:
      "It never sends one you did not approve. To stop sending at once, pause Sending applications on the Status page.",
    needs:
      "It also needs a web browser set up for Northstar. This page can't do that step. Ask for help with it.",
  },
  answer_drafts: {
    title: "Draft answers to new questions",
    does: "Some forms ask things you have not answered yet. Northstar writes a draft from your own stories and resume, and you check it under To approve.",
    costs:
      "It uses paid AI, for about 10 drafts a day. Your daily AI spending limit applies if you set one.",
    never: "It never sends an answer you did not approve. It never makes up facts about you.",
    needs:
      "It also needs access to Claude, the AI helper. This page can't set that up. Ask for help with it.",
  },
  cover_letters: {
    title: "Write cover letters",
    does: "Some forms need a cover letter, and you have not added your own. Northstar writes one from your own stories and resume, and you check it under To approve.",
    costs:
      "It uses paid AI, for up to 3 letters a day. Your daily AI spending limit applies if you set one.",
    never:
      "It never sends a letter you did not approve. It never makes up facts about you. It never writes one when you added your own.",
    needs:
      "It also needs access to Claude, the AI helper. This page can't set that up. Ask for help with it.",
  },
  recruiter_extract: {
    title: "Grade emails from recruiters",
    does: "Northstar reads emails from recruiters and grades each one from A to F. The grade says how well it fits what you want.",
    costs:
      "It uses paid AI, for up to 10 emails each time. Your daily AI spending limit applies if you set one.",
    never: "It never replies, deletes or moves an email. It never changes anything in Gmail.",
    needs: `It runs only when you check your inbox with Northstar: ${inGuide("inbox")} shows how.`,
  },
  recruiter_replies: {
    title: "Draft replies to recruiters",
    does: "For recruiter emails you have not answered, Northstar writes a short reply that fits the grade. It writes none for an F. You check each one under To approve.",
    costs: "It costs nothing. It does not use paid AI.",
    never: `It never sends a reply. To put the ones you approve in Gmail drafts, see ${inGuide("drafts")}. You send them yourself.`,
    needs: `It needs emails that have a grade, and runs only when you check your inbox with Northstar: ${inGuide("inbox")} shows how.`,
  },
  follow_up_nudges: {
    title: "Follow up when a company goes quiet",
    does: "Sometimes a company owes you a reply and stays quiet for a week. Then Northstar writes a short, polite follow up. Once you are interviewing, it waits 5 days. You check each one under To approve.",
    costs: "It costs nothing. It does not use paid AI.",
    never: `It never sends a follow up. To put the ones you approve in Gmail drafts, see ${inGuide("drafts")}. You send them yourself.`,
    needs: `It runs only when you check your inbox with Northstar: ${inGuide("inbox")} shows how.`,
  },
  job_embeddings: {
    title: "Spot the same job posted twice",
    does: "Northstar compares the jobs you saved. When two look like the same role, it tells you, so you can check them.",
    costs:
      "It uses paid AI from OpenAI, for up to 64 new or changed jobs at a time. Your daily AI spending limit applies if you set one.",
    never: "It never merges or deletes a job. It only points out pairs for you to check.",
    needs:
      "It also needs access to OpenAI, an AI helper, and the setting below. This page can't set up the access, so ask for help with it. Once it is set up, it runs each time Northstar checks the companies you watch.",
  },
  discovery_seed: {
    title: "Find new companies through a public web index",
    does: "Once a day, Northstar looks through a free public list of web pages for company job lists. It keeps up to 100 a day that have jobs you want, and checks them for new jobs.",
    costs: "It costs nothing. It does not use paid AI.",
    never:
      "It never applies for a job. You can remove any company it adds under Companies to watch.",
  },
  duplicate_threshold: {
    title: "How alike two jobs must be",
    does: "Two jobs count as the same role when they are at least this alike, out of 100. A higher number flags fewer pairs.",
    costs: "It costs nothing by itself.",
    never: "It never changes a job.",
    needs:
      "Northstar can't guess a good number for you yet. Ask for help choosing one before you turn on the setting above.",
  },
};

const isKey = (k: string): k is FeatureKey => (FEATURE_KEYS as readonly string[]).includes(k);

// The page's rows: the settings this page knows, in the server's order, with their words.
export function featureRows(body: z.infer<typeof FeaturesBody>) {
  return body.features.flatMap((f) =>
    isKey(f.key) ? [{ ...f, key: f.key, words: FEATURE_WORDS[f.key] }] : [],
  );
}

// Where the value comes from, in everyday words.
export const sourceWords = (setByYou: boolean) =>
  setByYou ? "You chose this." : "Northstar's starting setting.";

// A switch's state in words, never colour alone.
export const stateWords = (on: boolean) => (on ? "On" : "Off");

// A share's state line: whole numbers out of 100 (0.92 is "92 out of 100"), or not chosen yet.
export const shareStateWords = (value: number | null) =>
  value === null ? "Not chosen yet" : `${Math.round(value * 100)} out of 100`;

// The main button's words for a switch: a verb saying what a tap does.
export const switchButtonWords = (on: boolean) => (on ? "Turn it off" : "Turn it on");

// The POST body for one setting: a value, or null to go back to the starting setting.
export const featureBody = (key: FeatureKey, value: boolean | number | null) =>
  JSON.stringify({ key, value });

// A share's choices as whole numbers out of 100 (0.5 to 0.99 is 50 to 99), lowest first.
export function shareChoices(min: number, max: number): number[] {
  return countChoices(Math.round(min * 100), Math.round(max * 100));
}

// The day limit's choices, lowest first.
export function countChoices(min: number, max: number): number[] {
  const out: number[] = [];
  for (let n = min; n <= max; n++) out.push(n);
  return out;
}

// What the page says after a save, from the server's answer: what happened and what to do.
export function featureSaveWords(
  status: number,
  saved: boolean | null,
  after?: { key: FeatureKey; on?: boolean },
): string {
  if (status === 200) {
    if (!saved) return "Nothing changed.";
    if (after?.key === "board_poll" && after.on === true) {
      return "Saved. While Northstar is running, it starts within a minute. New jobs will show under Jobs.";
    }
    if (after?.key === "board_poll" && after.on === false) {
      return "Saved. Northstar will stop checking company job lists. The jobs it saved stay under Jobs.";
    }
    if (after?.key === "job_pipeline" && after.on === true) {
      return "Saved. While Northstar is running, it will start within 10 minutes. New applications will wait for you under To approve.";
    }
    if (after?.key === "job_pipeline" && after.on === false) {
      return "Saved. Northstar will not get new applications ready. Ones already started will still finish.";
    }
    if (after?.key === "answer_drafts" && after.on === true) {
      return "Saved. The next time a form asks something new, Northstar will draft an answer for you to check.";
    }
    if (after?.key === "answer_drafts" && after.on === false) {
      return "Saved. Northstar will not draft new answers. Drafts already waiting stay under To approve.";
    }
    if (after?.key === "cover_letters" && after.on === true) {
      return "Saved. The next time a form needs a cover letter you don't have, Northstar will write one for you to check.";
    }
    if (after?.key === "cover_letters" && after.on === false) {
      return "Saved. Northstar will not write new cover letters. Letters already waiting stay under To approve.";
    }
    if (after?.key === "recruiter_extract" || after?.key === "recruiter_replies") {
      return after.on === true
        ? "Saved. It starts the next time you check your inbox with Northstar."
        : "Saved. It stops the next time you check your inbox with Northstar.";
    }
    if (after?.key === "follow_up_nudges") {
      return after.on === true
        ? "Saved. Follow ups start the next time you check your inbox with Northstar."
        : "Saved. Northstar will not write new follow ups. Ones already waiting stay under To approve.";
    }
    if (after?.key === "job_embeddings") {
      return after.on === true
        ? "Saved. It starts the next time you use the jobs command."
        : "Saved. It stops the next time you use the jobs command.";
    }
    if (after?.key === "duplicate_threshold") {
      return "Saved. The jobs command uses it next time.";
    }
    if (after?.key === "apply_browser" && after.on === true) {
      return "Saved. While Northstar is running, it starts sending within a minute. It sends only what you approved.";
    }
    if (after?.key === "apply_browser" && after.on === false) {
      return "Saved. Northstar stops sending within a minute. One being sent now will finish first.";
    }
    return "Saved.";
  }
  if (status === 400) {
    return after?.key === "queue_daily_cap" || after?.key === "duplicate_threshold"
      ? "That did not save. Pick another number, then try again."
      : "That did not save. Reload this page, then try again.";
  }
  if (status === 401)
    return "That did not save because you are signed out. Sign in, then try again.";
  return "That did not save. Wait a moment, then try again.";
}

// Autonomy presets (NS-351 slice 2): a copy of packages/domain's AUTONOMY_PRESETS, in its order
// (held equal by feature-settings-parity.test.ts). Each one's words say what it does.
export const PRESETS = ["observe", "assisted", "throughput"] as const;
export type PresetKey = (typeof PRESETS)[number];

export type PresetWords = { title: string; does: string };

export const PRESET_WORDS: Record<PresetKey, PresetWords> = {
  observe: {
    title: "Observe and draft",
    does: "Northstar finds jobs, gets applications ready and drafts answers and replies. Nothing is sent. Each one waits for your OK.",
  },
  assisted: {
    // #574 item 8: Paul approved this name over "Assisted apply", which read as jargon.
    title: "I approve each one",
    does: "The same, and Northstar sends each application once you approve it, or a rule you set does. It gets up to 10 ready a day.",
  },
  throughput: {
    title: "High throughput",
    does: "The same, with up to 25 applications ready a day. Each one still needs your OK or your rule.",
  },
};

// What always holds, whichever one Paul picks.
export const PRESET_PROMISE =
  "No choice here changes your rules for sending or your safety switches.";

// Every choice turns on drafting and grading, which use paid AI help.
export const PRESET_COST =
  "Every choice has Northstar write answers and replies and sort job emails. That uses paid AI help.";

const isPreset = (p: string | undefined): p is PresetKey =>
  p !== undefined && (PRESETS as readonly string[]).includes(p);

// The one in use, or null for Paul's own mix (an unknown name reads as his own mix).
export const presetInUse = (preset: string | undefined): PresetKey | null =>
  isPreset(preset) ? preset : null;

// The line over the choices: which one is in use, or that the settings are his own mix.
export function presetLine(preset: string | undefined): string {
  const inUse = presetInUse(preset);
  return inUse === null
    ? "You are using your own mix of the settings below (Custom)."
    : `You are using “${PRESET_WORDS[inUse].title}”.`;
}

// What the page says after a choice, from the server's answer.
export function presetSaveWords(status: number, changed: number | null, preset: PresetKey): string {
  if (status === 200) {
    if (changed === 0)
      return `“${PRESET_WORDS[preset].title}” was already in use. Nothing changed.`;
    return `Saved. You are now using “${PRESET_WORDS[preset].title}”. It takes effect within a few minutes.`;
  }
  if (status === 401)
    return "That did not save because you are signed out. Sign in, then try again.";
  return "That did not save. Wait a moment, then try again.";
}
