import { describe, expect, it } from "vitest";
import { ARM_WORDS, ArmBody, ArmState, armMessage, isOff, usedTime } from "./fill-arm";

// "Fill with the extension" (NS-522, ADR-0080 option 1): the arm's answers and their words.

describe("armMessage (NS-522)", () => {
  it("says one-click filling is off and offers the code when the switch is off", () => {
    expect([armMessage(409, "one_click_off"), isOff("one_click_off")]).toEqual([
      ARM_WORDS.off,
      true,
    ]);
  });

  it("words the grant reads' own refusals, and anything else as a plain try again", () => {
    expect([
      armMessage(409, "not_by_hand"),
      armMessage(503, "unavailable"),
      armMessage(401, null),
      isOff("not_by_hand"),
    ]).toEqual([
      "This application isn't waiting for you to apply on the job site.",
      "Couldn't get it ready. Try again.",
      "You've been signed out. Sign in again.",
      false,
    ]);
  });
});

describe("the arm's answers (NS-522)", () => {
  it("reads an arm and each state the button shows", () => {
    const id = "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e";
    expect([
      ArmBody.safeParse({ applicationId: id, expiresAt: "2026-12-18T20:00:00.000Z" }).success,
      ArmState.safeParse({ state: "used", at: "2026-12-18T20:00:00.000Z" }).success,
      ArmState.safeParse({ state: "none" }).success,
      ArmState.safeParse({ state: "sent" }).success,
    ]).toEqual([true, true, true, false]);
  });

  it("says when the extension used the arm, so Paul can tell whether it was him", () => {
    expect([
      ARM_WORDS.used(usedTime("2026-12-18T20:00:00.000Z")).startsWith(
        "The extension filled it at ",
      ),
      ARM_WORDS.used(usedTime("not a time")),
    ]).toEqual([true, "The extension filled it. If that wasn't you, pause one-click filling."]);
  });

  it("counts down in the ready line", () => {
    expect(ARM_WORDS.ready("9:58")).toBe(
      "Ready for 9:58 more. Open the job's page, click Northstar in your browser, then press Fill this application.",
    );
  });
});
