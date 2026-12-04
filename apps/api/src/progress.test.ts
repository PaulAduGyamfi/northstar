import { describe, expect, it } from "vitest";
import { progressOf } from "./progress.js";

// Live progress steps (NS-318 slice 2b): plain code over a status and stored facts.
const none = { tailored: false, needs: null };

describe("progressOf", () => {
  it("names each status outside preparing by its own step", () => {
    const steps = (
      [
        "discovered",
        "scored",
        "awaiting_approval",
        "submitting",
        "needs_human",
        "submitted",
        "confirmed",
        "in_process",
        "offer",
        "rejected",
        "withdrawn",
        "ghosted",
      ] as const
    ).map((s) => progressOf(s, undefined, null)?.step);
    expect(steps).toEqual([
      "found",
      "matched",
      "waiting",
      "sending",
      "your_hands",
      "sent",
      "sent",
      "interviewing",
      "offer",
      "closed",
      "closed",
      "closed",
    ]);
  });

  it("says a queued application is tailoring until a resume is stored, then filling", () => {
    expect([
      progressOf("queued", none, true)?.step,
      progressOf("queued", { tailored: true, needs: null }, true)?.step,
    ]).toEqual(["tailoring", "filling"]);
  });

  it("says a package-ready application is filling even without a stored resume", () => {
    expect(progressOf("package_ready", none, true)?.step).toBe("filling");
  });

  it("shows a stop for Paul even while the pipeline is off", () => {
    expect(progressOf("queued", { tailored: true, needs: { no_contact: 1 } }, false)).toEqual({
      step: "needs_you",
      needs: { no_contact: 1 },
    });
  });

  it("keeps a stop whose codes are all unknown, with no details", () => {
    expect(progressOf("queued", { tailored: false, needs: { brand_new: 1 } }, true)).toEqual({
      step: "needs_you",
      needs: null,
    });
  });

  it("passes on the general filler's unfilled required box (NS-339)", () => {
    expect(
      progressOf("queued", { tailored: true, needs: { unmapped_required: 2 } }, true)?.needs,
    ).toEqual({ unmapped_required: 2 });
  });

  it("gives a queued application with no facts no step", () => {
    expect(progressOf("queued", undefined, true)).toBe(null);
  });
});
