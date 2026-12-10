import { describe, expect, it } from "vitest";
import {
  countChoices,
  FEATURE_KEYS,
  FEATURE_WORDS,
  featureBody,
  featureRows,
  featureSaveWords,
  presetInUse,
  presetLine,
  presetSaveWords,
  shareChoices,
  shareStateWords,
  sourceWords,
  stateWords,
  switchButtonWords,
} from "./feature-settings";

// Settings → "What Northstar does for you" (NS-319): the features in words and the bodies the
// page sends.

describe("featureRows", () => {
  it("gives each known setting its words, in the server's order", () => {
    const rows = featureRows({
      features: [
        { key: "job_pipeline", kind: "switch", on: true, setByYou: true },
        { key: "queue_daily_cap", kind: "count", value: 5, min: 1, max: 25, setByYou: false },
      ],
    });
    expect(rows.map((r) => [r.key, r.words.title])).toEqual([
      ["job_pipeline", "Get applications ready for good jobs"],
      ["queue_daily_cap", "Most new applications in a day"],
    ]);
  });

  it("words checking company job lists, which moved here from the settings file (NS-351)", () => {
    const rows = featureRows({
      features: [{ key: "board_poll", kind: "switch", on: false, setByYou: false }],
    });
    expect([
      rows.map((r) => r.words.title),
      featureSaveWords(200, true, { key: "board_poll", on: true }),
      featureSaveWords(200, true, { key: "board_poll", on: false }),
    ]).toEqual([
      ["Check company job lists for new jobs"],
      "Saved. While Northstar is running, it starts within a minute. New jobs will show under Jobs.",
      "Saved. Northstar will stop checking company job lists. The jobs it saved stay under Jobs.",
    ]);
  });

  it("leaves out a setting this page doesn't know yet, never showing its code", () => {
    expect(
      featureRows({
        features: [{ key: "not_a_setting", kind: "switch", on: false, setByYou: false }],
      }),
    ).toEqual([]);
  });
});

describe("the words", () => {
  it("says for every setting what it does, what it costs and what it never does", () => {
    for (const key of FEATURE_KEYS) {
      const w = FEATURE_WORDS[key];
      expect([w.does.length > 0, w.costs.length > 0, /never/i.test(w.never)]).toEqual([
        true,
        true,
        true,
      ]);
    }
  });

  it("says how alike two jobs must be out of 100, or that it isn't chosen yet", () => {
    expect([shareStateWords(0.92), shareStateWords(0.5), shareStateWords(null)]).toEqual([
      "92 out of 100",
      "50 out of 100",
      "Not chosen yet",
    ]);
  });

  it("says the state and where it came from in words", () => {
    expect([stateWords(true), stateWords(false)]).toEqual(["On", "Off"]);
    expect([sourceWords(true), sourceWords(false)]).toEqual([
      "You chose this.",
      "Northstar's starting setting.",
    ]);
    expect([switchButtonWords(false), switchButtonWords(true)]).toEqual([
      "Turn it on",
      "Turn it off",
    ]);
  });
});

describe("featureBody and countChoices", () => {
  it("sends the key and value, or null to go back to the starting setting", () => {
    expect(featureBody("job_pipeline", true)).toBe('{"key":"job_pipeline","value":true}');
    expect(featureBody("queue_daily_cap", null)).toBe('{"key":"queue_daily_cap","value":null}');
  });

  it("offers every whole number from the lowest to the highest", () => {
    expect(countChoices(1, 4)).toEqual([1, 2, 3, 4]);
  });
});

describe("featureSaveWords", () => {
  it("says when turning on takes effect and where new applications wait", () => {
    expect(featureSaveWords(200, true, { key: "job_pipeline", on: true })).toBe(
      "Saved. While Northstar is running, it will start within 10 minutes. New applications will wait for you under To approve.",
    );
  });

  it("says what turning off stops and what still finishes", () => {
    expect(featureSaveWords(200, true, { key: "job_pipeline", on: false })).toBe(
      "Saved. Northstar will not get new applications ready. Ones already started will still finish.",
    );
  });

  it("says when sending starts, and that it sends only what Paul approved (NS-319 slice 2)", () => {
    expect(featureSaveWords(200, true, { key: "apply_browser", on: true })).toBe(
      "Saved. While Northstar is running, it starts sending within a minute. It sends only what you approved.",
    );
  });

  it("says turning sending off lets the one being sent finish", () => {
    expect(featureSaveWords(200, true, { key: "apply_browser", on: false })).toBe(
      "Saved. Northstar stops sending within a minute. One being sent now will finish first.",
    );
  });

  it("says when cover letters start, and where waiting ones stay (NS-390)", () => {
    expect([
      featureSaveWords(200, true, { key: "cover_letters", on: true }),
      featureSaveWords(200, true, { key: "cover_letters", on: false }),
    ]).toEqual([
      "Saved. The next time a form needs a cover letter you don't have, Northstar will write one for you to check.",
      "Saved. Northstar will not write new cover letters. Letters already waiting stay under To approve.",
    ]);
  });

  it("says when answer drafts start, and where they wait (NS-319 slice 3)", () => {
    expect([
      featureSaveWords(200, true, { key: "answer_drafts", on: true }),
      featureSaveWords(200, true, { key: "answer_drafts", on: false }),
    ]).toEqual([
      "Saved. The next time a form asks something new, Northstar will draft an answer for you to check.",
      "Saved. Northstar will not draft new answers. Drafts already waiting stay under To approve.",
    ]);
  });

  it("says plainly that answer drafts cost money and need the Claude key outside this page", () => {
    expect([FEATURE_WORDS.answer_drafts.costs, FEATURE_WORDS.answer_drafts.needs]).toEqual([
      "It uses paid AI, for about 10 drafts a day. Your daily AI spending limit applies if you set one.",
      "It also needs access to Claude, the AI helper. This page can't set that up. Ask for help with it.",
    ]);
  });

  it("says the inbox steps start or stop the next time Paul checks his inbox (NS-319 slice 4)", () => {
    expect([
      featureSaveWords(200, true, { key: "recruiter_extract", on: true }),
      featureSaveWords(200, true, { key: "recruiter_replies", on: false }),
      featureSaveWords(200, true, { key: "follow_up_nudges", on: true }),
      featureSaveWords(200, true, { key: "follow_up_nudges", on: false }),
    ]).toEqual([
      "Saved. It starts the next time you check your inbox with Northstar.",
      "Saved. It stops the next time you check your inbox with Northstar.",
      "Saved. Follow ups start the next time you check your inbox with Northstar.",
      "Saved. Northstar will not write new follow ups. Ones already waiting stay under To approve.",
    ]);
  });

  it("says replies and follow ups are never sent, and points to the step that puts them in Gmail drafts", () => {
    expect([FEATURE_WORDS.recruiter_replies.never, FEATURE_WORDS.follow_up_nudges.never]).toEqual([
      'It never sends a reply. To put the ones you approve in Gmail drafts, see "Put approved replies in Gmail drafts" in the setup guide. You send them yourself.',
      'It never sends a follow up. To put the ones you approve in Gmail drafts, see "Put approved replies in Gmail drafts" in the setup guide. You send them yourself.',
    ]);
  });

  it("says each inbox step reads email once Paul connects Gmail in Settings, never a command", () => {
    const where = "It reads your email once you connect Gmail in Settings, Gmail and Calendar.";
    expect(
      [
        FEATURE_WORDS.recruiter_extract.needs,
        FEATURE_WORDS.recruiter_replies.needs,
        FEATURE_WORDS.follow_up_nudges.needs,
      ].map((line) => line?.endsWith(where)),
    ).toEqual([true, true, true]);
  });

  it("offers how alike two jobs must be as whole numbers from 50 to 99 (NS-319 slice 5)", () => {
    const choices = shareChoices(0.5, 0.99);
    expect([choices.length, choices[0], choices.at(-1)]).toEqual([50, 50, 99]);
  });

  it("says when job embeddings and their threshold take effect", () => {
    expect([
      featureSaveWords(200, true, { key: "job_embeddings", on: true }),
      featureSaveWords(200, true, { key: "duplicate_threshold" }),
      featureSaveWords(400, null, { key: "duplicate_threshold" }),
    ]).toEqual([
      "Saved. It starts the next time you use the jobs command.",
      "Saved. The jobs command uses it next time.",
      "That did not save. Pick another number, then try again.",
    ]);
  });

  it("says plainly that sending needs a browser set up outside this page", () => {
    expect(FEATURE_WORDS.apply_browser.needs).toBe(
      "It also needs a web browser set up for Northstar. This page can't do that step. Ask for help with it.",
    );
  });

  it("says what happened and what to do for every refusal", () => {
    expect([
      featureSaveWords(200, false),
      featureSaveWords(200, true, { key: "queue_daily_cap" }),
      featureSaveWords(400, null, { key: "queue_daily_cap" }),
      featureSaveWords(400, null, { key: "job_pipeline", on: true }),
      featureSaveWords(401, null),
      featureSaveWords(503, null),
    ]).toEqual([
      "Nothing changed.",
      "Saved.",
      "That did not save. Pick another number, then try again.",
      "That did not save. Reload this page, then try again.",
      "That did not save because you are signed out. Sign in, then try again.",
      "That did not save. Wait a moment, then try again.",
    ]);
  });
});

describe("the autonomy presets' words (NS-351 slice 2)", () => {
  it("names the one in use, and calls anything else your own mix", () => {
    expect([
      presetLine("assisted"),
      presetLine("custom"),
      presetLine("something_new"),
      presetLine(undefined),
    ]).toEqual([
      "You are using “I approve each one”.",
      "You are using your own mix of the settings below (Custom).",
      "You are using your own mix of the settings below (Custom).",
      "You are using your own mix of the settings below (Custom).",
    ]);
  });

  it("says what a choice did, and when nothing changed", () => {
    expect([
      presetSaveWords(200, 8, "throughput"),
      presetSaveWords(200, 0, "observe"),
      presetSaveWords(401, null, "observe"),
      presetSaveWords(503, null, "observe"),
    ]).toEqual([
      "Saved. You are now using “High throughput”. It takes effect within a few minutes.",
      "“Observe and draft” was already in use. Nothing changed.",
      "That did not save because you are signed out. Sign in, then try again.",
      "That did not save. Wait a moment, then try again.",
    ]);
  });

  it("reads the server's preset leniently, an unknown one as no preset", () => {
    expect([presetInUse("observe"), presetInUse("custom"), presetInUse("x")]).toEqual([
      "observe",
      null,
      null,
    ]);
  });
});
