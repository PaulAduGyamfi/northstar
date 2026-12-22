import { HANDOFF_REASONS } from "@northstar/db";
import { describe, expect, it } from "vitest";
import { WAKE_REASONS, wakesNotifier } from "./notify-wake.js";

// NS-602: every stop that opens a card for Paul wakes the notifier (slice 2); nothing else does.
const ended = (kind: "submitted" | "needs_human", reason: string | null) =>
  ({ kind, submissionId: "s", reason, replayed: false }) as const;

describe("wakesNotifier", () => {
  it.each([
    "captcha",
    "mfa",
    "login",
    "account",
    "unmapped_required",
    "form_changed",
    "no_confirmation",
    "driver_error",
    "outcome_unknown",
  ])("wakes it for a %s stop", (reason) => {
    expect(wakesNotifier(ended("needs_human", reason))).toBe(true);
  });

  it.each([
    ["a stop that tried nothing", ended("needs_human", "status_conflict")],
    ["a stop with no reason", ended("needs_human", null)],
    ["a sent application", ended("submitted", null)],
    ["a refusal", { kind: "refused", refusal: "PostingClosed" } as const],
  ])("leaves it asleep for %s", (_name, result) => {
    expect(wakesNotifier(result as never)).toBe(false);
  });

  it("wakes it for exactly the reasons a card opens for (HANDOFF_REASONS)", () => {
    expect([...WAKE_REASONS].sort()).toEqual([...HANDOFF_REASONS].sort());
  });
});
