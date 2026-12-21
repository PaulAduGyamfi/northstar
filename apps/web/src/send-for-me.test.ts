import { describe, expect, it } from "vitest";
import {
  dayChoices,
  fitChoices,
  KIND_KEYS,
  KIND_WORDS,
  KindsBody,
  kindSaveBody,
  kindSaveWords,
  otherRulesLine,
  PROFILE_SWITCH,
  previewLine,
  profileButton,
  profileSendOn,
  STARTING_RULE,
  saveBody,
  saveWords,
  wordChoices,
} from "./send-for-me";

// Settings → "Send applications for me" (NS-326): the page's words and choices.

describe("send applications for me", () => {
  it("offers the saved match score even when it isn't a usual choice", () => {
    expect(fitChoices(88)).toEqual([55, 60, 65, 70, 75, 80, 85, 88, 90, 95, 100]);
  });

  it("offers the saved word limit and day limit among the choices", () => {
    expect([wordChoices(120), dayChoices(7), dayChoices(null)]).toEqual([
      [0, 50, 100, 120, 150, 200, 300],
      [1, 2, 3, 4, 5, 7, 10, 15, 20, 25],
      [1, 2, 3, 4, 5, 10, 15, 20, 25],
    ]);
  });

  it("sends the rule when turning on and no rule when turning off", () => {
    expect([
      JSON.parse(saveBody(true, STARTING_RULE)),
      JSON.parse(saveBody(false, STARTING_RULE)),
    ]).toEqual([
      { on: true, rule: STARTING_RULE },
      { on: false, rule: null },
    ]);
  });

  it("says what the rule would have sent over the last month", () => {
    expect([
      previewLine({ looked: 7, wouldSend: 4, days: 30 }),
      previewLine({ looked: 1, wouldSend: 1, days: 30 }),
      previewLine({ looked: 0, wouldSend: 0, days: 30 }),
    ]).toEqual([
      "Of 7 applications in the last 30 days, 4 would have gone out by themselves.",
      "Of 1 application in the last 30 days, 1 would have gone out by itself.",
      "No applications were ready in the last 30 days, so there is nothing to check.",
    ]);
  });

  it("says nothing about other rules when there are none", () => {
    expect([otherRulesLine(0), otherRulesLine(2)]).toEqual([
      null,
      "2 more rules were saved another way. Saving here replaces them.",
    ]);
  });

  it("words a save's answer without a code", () => {
    expect([
      saveWords(200, true),
      saveWords(200, false),
      saveWords(400, true),
      saveWords(503, true),
    ]).toEqual([
      "Saved. From now on, applications that meet these rules go out by themselves.",
      "Saved. This rule is off. Other sending rules may still apply.",
      "That did not save. Pick each choice again, then save.",
      "That did not save. Try again in a minute.",
    ]);
  });
});

describe("the other kinds' switches (NS-352 slice 2)", () => {
  it("offers a switch for prep plans, follow-ups, recruiter replies and grounded answers", () => {
    expect(KIND_KEYS).toEqual(["prep_plan", "follow_up_nudge", "recruiter_reply", "answer"]);
  });

  it("says a rule only says yes to a follow-up and Paul still sends it", () => {
    expect(KIND_WORDS.follow_up_nudge.on).toBe(
      "On. Northstar says yes to each follow-up for you. You still send each one yourself.",
    );
  });

  it("reads the switches' answer as the server sends it", () => {
    const body = {
      prep_plan: { on: true, maxPerDay: 2, byDefault: false },
      follow_up_nudge: { on: false, maxPerDay: null, byDefault: false },
      recruiter_reply: { on: true, maxPerDay: 10, byDefault: true },
      answer: { on: false, maxPerDay: null, byDefault: false },
    };
    expect(KindsBody.parse(body)).toEqual(body);
  });

  it("says a recruiter reply rule only says yes and Paul still sends each one", () => {
    expect(KIND_WORDS.recruiter_reply.on).toBe(
      "On. Northstar says yes to each set reply for you. You still send each one yourself.",
    );
  });

  it("sends the kind, its state and the limit", () => {
    expect(JSON.parse(kindSaveBody("prep_plan", true, null))).toEqual({
      kind: "prep_plan",
      on: true,
      maxPerDay: null,
    });
  });

  it("words a refused save as a limit to pick again", () => {
    expect(kindSaveWords(400)).toBe("That did not save. Pick the limit again, then save.");
  });
});

describe("the built-in rule's switch (NS-416)", () => {
  it("reads as on when Status lists no row for its switch", () => {
    expect(profileSendOn([{ subsystem: "auto_apply", kind: "switch", health: "down" }])).toBe(true);
  });

  it("reads as off when its switch is paused", () => {
    expect(profileSendOn([{ subsystem: PROFILE_SWITCH, kind: "switch", health: "down" }])).toBe(
      false,
    );
  });

  it("reads as on when its switch was turned back on", () => {
    expect(profileSendOn([{ subsystem: PROFILE_SWITCH, kind: "switch", health: "healthy" }])).toBe(
      true,
    );
  });

  it("never reads as on when Status couldn't be read", () => {
    expect(profileSendOn(null)).toBeNull();
  });

  it("names the switch Status lists as packages/domain's PROFILE_SEND_SWITCH", () => {
    expect(PROFILE_SWITCH).toBe("agent:profile-send");
  });

  it("says what pressing the button does", () => {
    expect([profileButton(true), profileButton(false)]).toEqual([
      "Stop sending these by themselves",
      "Send these by themselves",
    ]);
  });
});
