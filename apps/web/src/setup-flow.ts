import { ALL_QUESTION_CODES, type ProgressView } from "./progress";
import type { SetupItem, SetupView, TodaySetup } from "./setup";

export const PROFILE_STEPS = ["resume", "contact", "preferences", "factualAnswers"] as const;
export type ProfileStep = (typeof PROFILE_STEPS)[number];
export type GuideStep = ProfileStep | "story" | "summary";
export const SETUP_LATER = "ns_setup_later";
export const COMMON_QUESTIONS = "/pipeline?view=list&lane=needs#common";

// Completion is always the server's decision. Skipping only changes this visit's order.
export function missingSteps(facts: SetupView): ProfileStep[] {
  return PROFILE_STEPS.filter((step) => !facts[step]);
}

export function firstStep(
  facts: SetupView,
  manual: boolean,
  returning: boolean,
  later: boolean,
): GuideStep | null {
  const next = missingSteps(facts)[0];
  if (manual) return next ?? "summary";
  return !returning && !later && next ? next : null;
}

export function nextStep(facts: SetupView, visited: readonly ProfileStep[]): GuideStep {
  return missingSteps(facts).find((step) => !visited.includes(step)) ?? "story";
}

// The guide replaces the profile rows on Activity. Site-specific postal details never delay
// jobs or hide operational fixes. Preserve the original destinations if Activity can't load.
export function activitySetup(setup: TodaySetup, showGuide: boolean): TodaySetup {
  if (setup.kind !== "read") return setup;
  const guided = new Set<SetupItem["key"]>(PROFILE_STEPS);
  return {
    kind: "read",
    left: setup.left.filter(
      (item) => item.key !== "address" && !(showGuide && guided.has(item.key)),
    ),
    optional: [...setup.left.filter((item) => item.key === "address"), ...setup.optional],
  };
}

export function hasQuestions(progress: ProgressView | null | undefined): boolean {
  return (
    progress?.step === "needs_you" &&
    ALL_QUESTION_CODES.some((key) => (progress.needs?.[key] ?? 0) > 0)
  );
}
