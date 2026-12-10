import { z } from "zod";
import { inGuide } from "./setup-guide";

// "What runs in the background" on Status (NS-351 slice 3): each of Northstar's loops from the
// API's GET /system/loops, in words. A loop the page doesn't know, or an outcome it can't name,
// is left out rather than shown as a code. The loop list is a copy of packages/domain's
// WORKER_LOOPS; a new loop gets its words here.

const Outcome = z.enum(["ran", "off", "failed"]);

export const LoopsBody = z.object({
  loops: z.array(
    z.object({
      key: z.string(),
      everyMinutes: z.number(),
      setting: z.object({ key: z.string(), on: z.boolean() }).nullable(),
      lastPass: z.object({ outcome: z.string(), minutesAgo: z.number() }).nullable(),
    }),
  ),
});
export type Loops = z.infer<typeof LoopsBody>;

// What each loop does, as Paul would say it.
export const LOOP_NAMES: Record<string, string> = {
  board_poll: "Checking company job lists for new jobs",
  discovery_seed: "Finding new companies through a public web index",
  posting_check: "Checking whether saved job postings are still open",
  job_pipeline: "Getting applications ready for strong matches",
  decision_relay: "Acting on what you approve",
  notify: "Sending your notifications",
  google_inbox: "Reading your job emails",
  google_interviews: "Finding interviews on your calendar",
  prep_plan: "Planning time to get ready for interviews",
  stale_sweep: "Clearing sends that got stuck",
};

// What turns on a loop the worker doesn't start until its settings are there (the 2026-12-10
// click-through): the worker records an "off" pass for each at start, and its row says this.
export const LOOP_TURNS_ON: Record<string, string> = {
  notify: `It starts once notifications are set up. ${inGuide("notifications")} shows how.`,
  google_inbox: "It starts once you connect Gmail in Settings, Gmail and Calendar.",
  google_interviews: "It starts once you connect your calendar in Settings, Gmail and Calendar.",
  prep_plan: "It stays off until you turn on interview prep planning in Northstar's settings file.",
};

export type LoopRow = {
  key: string;
  name: string;
  // The state in a word or two, beside its color (WCAG 1.4.1).
  label: string;
  health: "healthy" | "degraded" | "off";
  // How often it runs, then when it last did.
  lines: string[];
};

// "Every minute", "Every 10 minutes", "Every hour", "Every 2 hours".
export function everyWords(minutes: number): string {
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? "Every hour" : `Every ${hours} hours`;
  }
  return minutes === 1 ? "Every minute" : `Every ${minutes} minutes`;
}

// "just now", "a minute ago", "5 minutes ago", "an hour ago", "3 hours ago", "2 days ago".
export function agoWords(minutes: number): string {
  const m = Math.max(0, Math.floor(minutes));
  if (m === 0) return "just now";
  if (m < 60) return m === 1 ? "a minute ago" : `${m} minutes ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return h === 1 ? "an hour ago" : `${h} hours ago`;
  const d = Math.floor(h / 24);
  return d === 1 ? "a day ago" : `${d} days ago`;
}

export const NEVER_YET = "Never yet";

// One row per loop the page knows, in the API's order.
export function loopRows(body: Loops): LoopRow[] {
  const rows: LoopRow[] = [];
  for (const loop of body.loops) {
    const name = LOOP_NAMES[loop.key];
    if (name === undefined) continue;
    const every = everyWords(loop.everyMinutes);
    const settingOff = loop.setting !== null && !loop.setting.on;
    const pass = loop.lastPass;
    if (pass === null) {
      rows.push({
        key: loop.key,
        name,
        label: settingOff ? "Off" : NEVER_YET,
        // Not a problem by itself: a loop that isn't set up yet never runs.
        health: "off",
        lines: [
          every,
          settingOff ? "Turned off in your settings. It hasn't run yet." : "It hasn't run yet.",
        ],
      });
      continue;
    }
    const outcome = Outcome.safeParse(pass.outcome);
    if (!outcome.success) continue;
    const ago = agoWords(pass.minutesAgo);
    // Paul's setting turned off since the last pass wins over that pass's outcome.
    if (outcome.data === "failed" && !settingOff) {
      rows.push({
        key: loop.key,
        name,
        label: "Having trouble",
        health: "degraded",
        lines: [every, `Its last try didn't work, ${ago}. It will try again.`],
      });
    } else if (outcome.data === "off" || settingOff) {
      rows.push({
        key: loop.key,
        name,
        label: "Off",
        health: "off",
        lines: [
          every,
          (outcome.data === "off" && !settingOff ? LOOP_TURNS_ON[loop.key] : undefined) ??
            `Off or not set up yet. It last checked ${ago}.`,
        ],
      });
    } else {
      rows.push({
        key: loop.key,
        name,
        label: "Running",
        health: "healthy",
        lines: [every, `Last ran ${ago}.`],
      });
    }
  }
  return rows;
}
