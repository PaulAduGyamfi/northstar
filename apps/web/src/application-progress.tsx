import { Check } from "lucide-react";
import { rowPill } from "./activity-feed";
import { PickupTime } from "./pickup-time";
import type { ApplicationView } from "./pipeline";
import { applicationSteps } from "./progress";
import { StatusPill } from "./ui";

// Each step's state in words, for screen readers (the dot says it in color).
const STATE_WORDS = { done: ", done", now: ", now", next: ", still to come" } as const;

export function ApplicationProgress({
  app,
  hideSteps = false,
  refreshAfterUndo = false,
}: {
  app: ApplicationView;
  hideSteps?: boolean;
  refreshAfterUndo?: boolean;
}) {
  const status = rowPill(app);
  const steps = hideSteps ? null : applicationSteps(app);
  const current =
    app.blocker?.stage === "approved_waiting"
      ? "Approved"
      : app.pickup
        ? "Pickup"
        : app.progress?.step === "your_hands" || app.progress?.step === "needs_you"
          ? "Needs you"
          : app.progress?.step === "not_started" || app.progress?.step === "not_running"
            ? "On hold"
            : null;
  return (
    <div className="peek-progress" data-tone={status.tone}>
      <div className="application-info">
        <StatusPill tone={status.tone}>{status.words}</StatusPill>
        <PickupTime app={app} refreshAfterUndo={refreshAfterUndo} />
      </div>
      {steps ? (
        <ol className="peek-steps" aria-label="Steps">
          {steps.map((step, i) => (
            <li
              key={step.label}
              data-state={step.state}
              aria-current={step.state === "now" ? "step" : undefined}
            >
              <span className="peek-step-dot" aria-hidden="true">
                {step.state === "done" && <Check size={12} strokeWidth={3} />}
              </span>
              <span className="step-caption" aria-hidden="true">
                {step.state === "now" && current
                  ? current
                  : ["Found", "Matched", "Resume", "Form", "Approval", "Sending", "Sent"][i]}
              </span>
              <span className="visually-hidden">
                {step.label}
                {STATE_WORDS[step.state]}
              </span>
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
