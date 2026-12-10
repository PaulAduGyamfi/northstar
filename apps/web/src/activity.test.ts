import { describe, expect, it } from "vitest";
import { applicationLane, operatingMode } from "./activity";
import type { ApplicationView } from "./pipeline";

const application = {
  applicationId: "sample",
  status: "queued",
  company: "Example Studio",
  jobTitle: "Engineer",
  ats: null,
  fitScore: null,
  fitBand: null,
  createdAt: "",
  updatedAt: "",
} satisfies ApplicationView;

describe("application activity", () => {
  it("keeps work and blocked applications out of sent and preserves closed outcomes", () => {
    expect(applicationLane(application)).toBe("queue");
    expect(applicationLane({ ...application, status: "submitting" })).toBe("queue");
    expect(applicationLane({ ...application, status: "awaiting_approval" })).toBe("attention");
    expect(applicationLane({ ...application, progress: { step: "needs_you", needs: null } })).toBe(
      "attention",
    );
    expect(
      applicationLane({
        ...application,
        progress: { step: "needs_you", needs: { inputs_changed: 1 } },
      }),
    ).toBe("queue");
    expect(applicationLane({ ...application, status: "in_process" })).toBe("sent");
    expect(applicationLane({ ...application, status: "withdrawn" })).toBe("closed");
  });

  it("does not show automatic sending when the worker is offline, paused, or unknown", () => {
    expect(operatingMode(false, true).label).toBe("Northstar is off");
    expect(operatingMode(true, true, true).label).toBe("Sending paused");
    expect(operatingMode(true, null).label).toBe("Status unavailable");
    expect(operatingMode(true, false, false, true).label).toBe("Custom sending rules");
    expect(operatingMode(true, true).label).toBe("Automatic sending on");
  });

  it("reads the built-in rule as automatic sending, even with no rule of Paul's (NS-425)", () => {
    expect([
      operatingMode(true, false, false, false, true).label,
      operatingMode(true, false, false, false, false).label,
      operatingMode(true, false, false, false, null).label,
      operatingMode(true, false, true, false, true).label,
      operatingMode(true, false, false, true, true).label,
    ]).toEqual([
      "Automatic sending on",
      "Review required",
      "Review required",
      "Sending paused",
      "Custom sending rules",
    ]);
  });
});
