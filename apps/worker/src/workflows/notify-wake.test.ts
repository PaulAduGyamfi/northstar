import { describe, expect, it } from "vitest";
import { wakesNotifier } from "./notify-wake.js";

// NS-602: only a stop at a person's check wakes the notifier.
const ended = (kind: "submitted" | "needs_human", reason: string | null) =>
  ({ kind, submissionId: "s", reason, replayed: false }) as const;

describe("wakesNotifier", () => {
  it.each(["captcha", "mfa", "login", "account"])("wakes it for a %s stop", (reason) => {
    expect(wakesNotifier(ended("needs_human", reason))).toBe(true);
  });

  it.each([
    ["a stop that may have gone out", ended("needs_human", "no_confirmation")],
    ["a stop for missing answers", ended("needs_human", "unmapped_required")],
    ["a stop with no reason", ended("needs_human", null)],
    ["a sent application", ended("submitted", null)],
    ["a refusal", { kind: "refused", refusal: "PostingClosed" } as const],
  ])("leaves it asleep for %s", (_name, result) => {
    expect(wakesNotifier(result as never)).toBe(false);
  });
});
