import { isTemporaryHold } from "./auto-submit-blockers";
import type { ApplicationView } from "./pipeline";

export const APPLICATION_LANES = [
  { key: "attention", label: "Needs you" },
  { key: "queue", label: "Queue" },
  { key: "sent", label: "Sent" },
  { key: "closed", label: "Closed" },
] as const;

// An input changed mid-run can be picked up on the next pass without another click.
export function needsInput(app: ApplicationView): boolean {
  if (app.progress?.step !== "needs_you") return false;
  const reasons = Object.keys(app.progress.needs ?? {});
  return reasons.length === 0 || reasons.some((reason) => reason !== "inputs_changed");
}

export function applicationLane(app: ApplicationView): (typeof APPLICATION_LANES)[number]["key"] {
  switch (app.status) {
    case "rejected":
    case "withdrawn":
    case "ghosted":
      return "closed";
    case "submitted":
    case "confirmed":
    case "in_process":
    case "offer":
      return "sent";
    case "awaiting_approval":
      return isTemporaryHold(app.blocker) ? "queue" : "attention";
    case "needs_human":
      return "attention";
    default:
      return needsInput(app) || app.progress?.step === "your_hands" ? "attention" : "queue";
  }
}

// `sending` is Paul's own "Strong matches" rule; `profileOn` the built-in "Your profile only" rule
// (ADR-0050, from Status's switches), which also sends by itself (NS-425).
export function operatingMode(
  running: boolean | null,
  sending: boolean | null,
  paused = false,
  otherRules = false,
  profileOn: boolean | null = false,
) {
  if (running === false)
    return {
      label: "Northstar is off",
      detail: "Start Northstar to resume job checks and applications.",
    };
  if (paused) return { label: "Sending paused", detail: "Sending is paused in System status." };
  if (running === null || sending === null)
    return { label: "Status unavailable", detail: "Northstar could not verify its current mode." };
  return sending
    ? {
        label: "Automatic sending on",
        detail: "Applications that meet your saved rule can go out on their own.",
      }
    : // Rules saved outside the screen come first: they aren't held to the built-in rule's
      // promise that drafted words wait for Paul.
      otherRules
      ? {
          label: "Custom sending rules",
          detail: "Northstar has sending rules saved outside this screen.",
        }
      : profileOn === true
        ? {
            label: "Automatic sending on",
            detail:
              "Applications made only from your details can go out on their own. Anything Northstar wrote waits for you.",
          }
        : {
            label: "Review required",
            detail: "Northstar can prepare applications. Sending waits for your approval.",
          };
}
