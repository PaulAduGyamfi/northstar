import { z } from "zod";
import { JobFit } from "./job-fit";

// What a rule approved that Paul can still stop (NS-416, ADR-0050), from the API's
// GET /approvals/auto-approved: each with its job and when its two minutes end. Undoing one is the
// Queue's own POST /approvals/undo, so the Gate checks it again.

export const AutoApprovedBody = z.object({
  items: z.array(
    z.object({
      requestId: z.string(),
      decisionId: z.string(),
      byProfileRule: z.boolean(),
      effectiveAt: z.string(),
      fit: JobFit,
      jobTitle: z.string().nullable(),
      company: z.string().nullable(),
    }),
  ),
});
export type AutoApprovedItem = z.infer<typeof AutoApprovedBody>["items"][number];

export const AUTO_TITLE = "Going out by themselves";

// One application in words: which job, and why it is going.
export function autoLine(item: AutoApprovedItem): string {
  const job =
    item.jobTitle !== null && item.company !== null
      ? `${item.jobTitle} at ${item.company}`
      : (item.jobTitle ?? item.company ?? "An application");
  return item.byProfileRule
    ? `${job}. Every answer came from your saved details.`
    : `${job}. It meets your own rule.`;
}

export const AUTO_UNDONE = "Stopped. It now waits for you under To approve.";

// A hidden tab can outlast the entire undo window. Recheck the wall clock as soon
// as the tab returns, even if the next poll fails.
export function watchUndoClock(open: boolean, update: (now: number) => void) {
  if (!open) return;
  const tick = () => update(Date.now());
  let timer: ReturnType<typeof setInterval> | undefined;
  const sync = () => {
    clearInterval(timer);
    if (!document.hidden) {
      tick();
      timer = setInterval(tick, 1000);
    }
  };
  document.addEventListener("visibilitychange", sync);
  if (!document.hidden) timer = setInterval(tick, 1000);
  return () => {
    document.removeEventListener("visibilitychange", sync);
    clearInterval(timer);
  };
}
