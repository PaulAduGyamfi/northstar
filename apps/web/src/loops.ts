import { z } from "zod";
import { inGuide } from "./setup-guide";
import type { HealthView } from "./system";

// "What runs in the background" on Status (NS-351 slice 3): each of Northstar's loops from the
// API's GET /system/loops, in words. A loop the page doesn't know, or an outcome it can't name,
// is left out rather than shown as a code. The loop list is a copy of packages/domain's
// WORKER_LOOPS; a new loop gets its words here.

const Outcome = z.enum(["ran", "off", "failed"]);

export const LoopsBody = z.object({
  lastBoardScan: z.string().datetime().nullable().default(null),
  loops: z.array(
    z.object({
      key: z.string(),
      everyMinutes: z.number(),
      setting: z.object({ key: z.string(), on: z.boolean() }).nullable(),
      lastPass: z.object({ outcome: z.string(), minutesAgo: z.number() }).nullable(),
    }),
  ),
});
export type Loops = z.input<typeof LoopsBody>;

// What each loop does, as Paul would say it.
export const LOOP_NAMES: Record<string, string> = {
  board_poll: "Checking company job lists for new jobs",
  discovery_seed: "Finding new companies hiring for roles like yours",
  posting_check: "Checking whether saved job postings are still open",
  // NS-527: never names where the jobs come from (NS-484).
  provider_poll: "Finding new jobs at more companies that match you",
  job_pipeline: "Getting applications ready for strong matches",
  decision_relay: "Acting on what you approve",
  notify: "Sending your notifications",
  google_inbox: "Reading your job emails",
  google_interviews: "Finding interviews on your calendar",
  prep_plan: "Planning time to get ready for interviews",
  gmail_drafts: "Putting replies you approved in your Gmail drafts",
  prep_writes: "Adding prep time you approved to your calendar",
  stale_sweep: "Clearing sends that got stuck",
};

// Why a loop that can't run until its settings are there may be off, and what to do (the
// 2026-12-10 click-through). The worker records an "off" pass for each at start, and a running one
// records "off" while it is paused or not set up, so each line covers every reason and keeps when
// it last checked.
export const LOOP_OFF_WORDS: Record<string, (ago: string) => string> = {
  notify: (ago) =>
    `Off. It needs notifications set up, as ${inGuide("notifications")} says, or it is paused. It last checked ${ago}.`,
  google_inbox: (ago) => googleOff(ago),
  google_interviews: (ago) => googleOff(ago),
  prep_plan: (ago) =>
    // NS-427: on by default once a time zone is named, so "off" means no zone or WORKER_PREP_PLAN=off.
    `Off. It starts once your time zone is set, unless WORKER_PREP_PLAN is off, as ${inGuide("turningOn")} says. It last checked ${ago}.`,
  gmail_drafts: (ago) => writesOff(ago),
  prep_writes: (ago) => writesOff(ago),
};

// NS-415 slice 3: the second Google sign-in, for drafts and prep time.
function writesOff(ago: string): string {
  return `Off. Drafts and prep time must be set up, as ${inGuide("turningOn")} says, and allowed in Settings. Or it is paused. It last checked ${ago}.`;
}

function googleOff(ago: string): string {
  return `Off. Gmail and Calendar must be set up, as ${inGuide("turningOn")} says, and connected in Settings. Or it is paused. It last checked ${ago}.`;
}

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

// No loop has ever run: Northstar was never started (the 2026-12-10 click-through). An empty list
// says nothing either way.
export function neverStarted(body: Loops): boolean {
  return body.loops.length > 0 && body.loops.every((loop) => loop.lastPass === null);
}

// One row per loop the page knows, in the API's order.
export function loopRows(body: Loops, health?: HealthView): LoopRow[] {
  const rows: LoopRow[] = [];
  for (const loop of body.loops) {
    const name = LOOP_NAMES[loop.key];
    if (name === undefined) continue;
    const every = everyWords(loop.everyMinutes);
    const settingOff = loop.setting !== null && !loop.setting.on;
    const pass = loop.lastPass;
    const control =
      loop.key === "gmail_drafts"
        ? "gmail_drafts"
        : loop.key === "prep_writes"
          ? "calendar_writes"
          : null;
    if (control && health) {
      const stopped = health.subsystems.some(
        (s) => s.kind === "worker" && s.subsystem === "worker:pipeline" && s.health === "down",
      );
      const paused = health.subsystems.some(
        (s) =>
          s.kind === "switch" &&
          (s.subsystem === "google_writes" || s.subsystem === control) &&
          s.health === "down",
      );
      if (stopped || paused) {
        rows.push({
          key: loop.key,
          name,
          label: stopped ? "Stopped" : "Paused",
          health: stopped ? "degraded" : "off",
          lines: [
            every,
            ...(stopped ? ["Restart Northstar on your computer."] : []),
            ...(paused ? ["Saving is paused. Resume it in the controls above."] : []),
          ],
        });
        continue;
      }
    }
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
          (outcome.data === "off" && !settingOff ? LOOP_OFF_WORDS[loop.key]?.(ago) : undefined) ??
            `Off or not set up yet. It last checked ${ago}.`,
        ],
      });
    } else if (control && pass.minutesAgo > loop.everyMinutes * 2) {
      rows.push({
        key: loop.key,
        name,
        label: "Overdue",
        health: "degraded",
        lines: [every, `Last ran ${ago}.`],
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
