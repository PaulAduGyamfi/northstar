import type { ApplicationProgressFacts } from "@northstar/db";
import type { ApplicationStatus, StepStretch } from "@northstar/domain";
import { z } from "zod";

// Live progress (NS-318 slice 2b): where one application is right now, as a step code the web
// app words. Plain code over the status and stored facts (`readApplicationProgress`); nothing is
// written. Codes only: the web app owns the words.

export const PROGRESS_STEPS = [
  "found",
  "matched",
  // Queued while the job pipeline is off: nothing is preparing it (NS-319's setting).
  "not_started",
  // Queued with the job pipeline on, but Northstar isn't running: nothing is preparing it yet
  // (NS-431: never "tailoring" without a fresh pipeline heartbeat).
  "not_running",
  "tailoring",
  "filling",
  "needs_you",
  // A check only Paul can pass on the job site stopped the sending (status needs_human).
  "your_hands",
  "waiting",
  "sending",
  "sent",
  "interviewing",
  "offer",
  "closed",
] as const;
export type ProgressStep = (typeof PROGRESS_STEPS)[number];

// The package step's reason codes (`preparePackage` and `assemblePackage`'s unanswered reasons)
// the page has words for. Any other stored code is left out, never passed on.
export const NEEDS_CODES = [
  "no_ats_source",
  "no_form",
  "no_contact",
  // NS-391 slice 4b: an Oracle site's form requires Paul's postal address.
  "no_address",
  "no_resume_file",
  // NS-403: the job's tailored resume failed its own check, so nothing older is sent.
  "invalid_resume",
  "no_phone",
  "file_upload",
  "inputs_changed",
  "cover_letter",
  "no_setting",
  "no_qualifier",
  "form_mismatch",
  "not_matched",
  "no_bank_answer",
  "too_long",
  "missing_slot",
  "unsafe_company",
  "not_a_choice",
  // #794: a required list or radio group nothing stored answers.
  "no_choice_answer",
  // NS-339: the general form filler's stops (NS-316 slices 8a and 8b), so the page can word them.
  "unmapped_required",
  "invalid_package",
  "no_apply_page",
  "browser_off",
  // The robustness pass's wording sweep (2026-12-10): no browser the filler may use on this
  // machine, apart from sending being off.
  "no_browser",
  "page_challenge",
  "not_a_form",
  // NS-393: a site Paul applies to himself (Google careers, Deloitte, Apple); its resume is ready.
  "apply_by_hand",
  // NS-322: a job site's account Northstar can't use (Paul's own, waiting on him, or locked).
  "account_needs_you",
  // NS-322: a job site behind an account wall whose forms Northstar can't fill yet (Workday).
  "account_wall_not_ready",
] as const;
const KNOWN = new Set<string>(NEEDS_CODES);

// How long a working step usually takes (NS-337 slice 2): when its stretch began and the usual
// minutes from stored step timings (`usualStepMinutes`). The browser works out the time left, so
// the server's render never says a time that is already stale.
export const Estimate = z.object({
  startedAt: z.iso.datetime(),
  usualMinutes: z.number().int().min(1).max(360),
});
export type EstimateView = z.infer<typeof Estimate>;

export const Progress = z.object({
  step: z.enum(PROGRESS_STEPS),
  // The displayed preparation step has its own clock, separate from the overall estimate.
  stepStartedAt: z.iso.datetime().optional(),
  // Only while Northstar itself is working on the application and the times could be read.
  estimate: Estimate.optional(),
  // What the package step needs from Paul, by code and count; null unless the step is needs_you
  // from a package stop.
  needs: z.partialRecord(z.enum(NEEDS_CODES), z.number().int().min(1)).nullable(),
});
export type ProgressView = z.infer<typeof Progress>;
type StepView = Omit<ProgressView, "estimate">;

function knownNeeds(needs: Record<string, number> | null): StepView["needs"] {
  if (needs === null) return null;
  const kept = Object.entries(needs).filter(([code]) => KNOWN.has(code));
  return kept.length > 0 ? (Object.fromEntries(kept) as ProgressView["needs"]) : null;
}

// An application's step. `preparing` is whether the job pipeline is on (null when it couldn't be
// read); a queued application's step needs it, so with null it has no step rather than a wrong one.
// `running` is whether the pipeline pool beats now (NS-431): on but not running is `not_running`.
export function progressOf(
  status: ApplicationStatus,
  facts: ApplicationProgressFacts | undefined,
  preparing: boolean | null,
  // Whether the pipeline pool beats now (NS-431). Null when the beat couldn't be read.
  running: boolean | null = true,
): StepView | null {
  // One case per status and no default, so a new status needs a step here.
  switch (status) {
    case "discovered":
      return { step: "found", needs: null };
    case "scored":
      return { step: "matched", needs: null };
    case "queued":
    case "package_ready": {
      if (facts === undefined) return null;
      // A stop for Paul shows whether or not the pipeline is on now: it's still what's missing.
      if (facts.needs !== null) return { step: "needs_you", needs: knownNeeds(facts.needs) };
      if (preparing === null) return null;
      if (!preparing) return { step: "not_started", needs: null };
      // On, but nothing runs it: never a working step Northstar isn't taking (NS-431).
      if (running === null) return null;
      if (!running) return { step: "not_running", needs: null };
      // package_ready is past the form: the package is being filed with the Queue.
      if (status === "package_ready" || facts.tailored) return { step: "filling", needs: null };
      return { step: "tailoring", needs: null };
    }
    case "awaiting_approval":
      return { step: "waiting", needs: null };
    case "submitting":
      return { step: "sending", needs: null };
    case "needs_human":
      // A stop only Paul can finish on the job site: "Needs your hands" says what to do.
      return { step: "your_hands", needs: null };
    case "submitted":
    case "confirmed":
      return { step: "sent", needs: null };
    case "in_process":
      return { step: "interviewing", needs: null };
    case "offer":
      return { step: "offer", needs: null };
    case "rejected":
    case "withdrawn":
    case "ghosted":
      return { step: "closed", needs: null };
  }
}

// A retry may reuse a saved resume. Its form clock cannot predate the new
// queue entry. Filing a ready package is still displayed as the same form step.
export function preparationStart(
  step: ProgressStep,
  enteredAt: Date | undefined,
  tailoredAt: Date | undefined,
): Date | undefined {
  if (!enteredAt || step === "tailoring") return enteredAt;
  if (step !== "filling" || !tailoredAt) return undefined;
  return enteredAt > tailoredAt ? enteredAt : tailoredAt;
}

// Keep time-left estimates limited to queued preparation and active sending.
// The final handoff at package_ready has no separate estimate.
function stretchOf(step: ProgressStep, status: ApplicationStatus): StepStretch | null {
  if ((step === "tailoring" || step === "filling") && status === "queued") return "prepare";
  if (step === "sending" && status === "submitting") return "send";
  return null;
}

// The estimate for one application's step, or undefined when it has none.
export function estimateOf(
  view: StepView,
  status: ApplicationStatus,
  startedAt: Date | undefined,
  usual: Readonly<Record<StepStretch, { minutes: number }>> | null,
): EstimateView | undefined {
  const stretch = stretchOf(view.step, status);
  if (stretch === null || startedAt === undefined || usual === null) return undefined;
  return { startedAt: startedAt.toISOString(), usualMinutes: usual[stretch].minutes };
}
