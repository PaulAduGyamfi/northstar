import { describe, expect, it } from "vitest";
import { urgencyOf } from "./approval-urgency.js";

// Which To approve cards are urgent (NS-421): plain code over stored times.

const NOW = Date.parse("2026-12-10T12:00:00Z");
const hours = (h: number) => new Date(NOW + h * 60 * 60 * 1000);

describe("urgencyOf (NS-421)", () => {
  it("marks a prep plan whose interview starts within 48 hours", () => {
    expect(urgencyOf("prep_plan", { kind: "interview", at: hours(20) }, NOW)).toEqual({
      reason: "interview_soon",
      at: hours(20).toISOString(),
      fit: null,
    });
  });

  it("leaves a prep plan for an interview over 48 hours away, or already past, in order", () => {
    expect(urgencyOf("prep_plan", { kind: "interview", at: hours(49) }, NOW)).toBeNull();
    expect(urgencyOf("prep_plan", { kind: "interview", at: hours(-1) }, NOW)).toBeNull();
  });

  it("marks a reply to an email the company sent in the last 24 hours, never an older one", () => {
    expect(urgencyOf("email_reply", { kind: "company_wrote", at: hours(-5) }, NOW)?.reason).toBe(
      "company_wrote",
    );
    expect(urgencyOf("email_reply", { kind: "company_wrote", at: hours(-25) }, NOW)).toBeNull();
  });

  it("marks an application for a posting under a day old, keeping its fit", () => {
    expect(
      urgencyOf("application_package", { kind: "posting", at: hours(-2), fit: 71 }, NOW),
    ).toEqual({ reason: "fresh_posting", at: hours(-2).toISOString(), fit: 71 });
    expect(
      urgencyOf("application_package", { kind: "posting", at: hours(-26), fit: 71 }, NOW),
    ).toBeNull();
  });

  it("never marks a time that doesn't belong to the request's kind", () => {
    expect(urgencyOf("answer", { kind: "posting", at: hours(-1), fit: 90 }, NOW)).toBeNull();
    expect(urgencyOf("email_reply", { kind: "interview", at: hours(5) }, NOW)).toBeNull();
    expect(urgencyOf("prep_plan", undefined, NOW)).toBeNull();
  });
});
