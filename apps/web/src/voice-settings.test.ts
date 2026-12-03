import { describe, expect, it } from "vitest";
import {
  boxOf,
  decision,
  filledSamples,
  guideLines,
  initialChoices,
  measureWords,
  reviewWords,
  samplesProblem,
  type VoiceView,
  wordCount,
} from "./voice-settings";

// "How you write" (NS-324 slice 3). Invented phrases and numbers only.

const MEASURES = {
  samples: 6,
  words: 900,
  sentenceWords: 14,
  contractionsPer100: 2.4,
  iPer100: 3.6,
  wePer100: 0.4,
  exclamationShare: 0.25,
  phrases: ["happy to walk through", "in good shape", "ship it"],
};

const view = (kept: string[] | null): VoiceView => ({
  newest: { version: 2, reviewed: kept !== null, measures: MEASURES, kept },
});

describe("samplesProblem", () => {
  it("leaves empty boxes out and asks for at least five pieces", () => {
    expect(samplesProblem(["a b", " ", "c", "", "d"])).toBe(
      "Paste at least 5 things you wrote. You have 3 so far.",
    );
  });

  it("refuses a piece over 5,000 words by the box it is in", () => {
    const long = Array.from({ length: 5001 }, () => "word").join(" ");
    expect(samplesProblem(["a", "", "b", "c", "d", long])).toBe(
      "Piece 6 is too long. Use at most 5000 words.",
    );
  });

  it("counts words as the command does, so a piece of 4,000 short forms isn't refused", () => {
    const shortForms = Array.from({ length: 4000 }, () => "don't").join(" ");
    expect([
      wordCount("We\u2019re done, aren't we? ok"),
      samplesProblem(["a", "b", "c", "d", shortForms]),
    ]).toEqual([5, null]);
  });

  it("accepts five to ten filled pieces", () => {
    expect(samplesProblem(["a", "b", "c", "d", "e", ""])).toBeNull();
  });
});

describe("filledSamples", () => {
  it("sends only the filled boxes, in order, unchanged", () => {
    expect(filledSamples(["a", " ", "b ", ""])).toEqual(["a", "b "]);
  });
});

describe("boxOf", () => {
  it("turns a place among the pieces sent into the box it came from", () => {
    expect([1, 2, 3].map((n) => boxOf(["a", "", " ", "b", "c"], n))).toEqual([1, 4, 5]);
  });

  it("names the box in a refusal the server sent by place", () => {
    const boxes = ["a", "", "b", "c", "d", "e"];
    expect(measureWords(400, { error: "invalid:empty:2" }, (n) => boxOf(boxes, n))).toBe(
      "Piece 3 has no words. Paste some writing there or clear it.",
    );
  });
});

describe("guideLines", () => {
  it("says the measurements in plain sentences, with numbers only", () => {
    expect(guideLines(MEASURES)).toEqual([
      "Your sentences are about 14 words long.",
      'You often use short forms like "don\'t" and "I\'m".',
      'In every 100 words you say "I" about 4 times and "we" about 0 times.',
      'You sometimes end a sentence with "!".',
    ]);
  });
});

describe("guideLines' counts", () => {
  it("says one time, not one times", () => {
    expect(guideLines({ ...MEASURES, iPer100: 1.2, wePer100: 0.6 })[2]).toBe(
      'In every 100 words you say "I" about 1 time and "we" about 1 time.',
    );
  });
});

describe("initialChoices and decision", () => {
  it("keeps every phrase before the first review", () => {
    expect(initialChoices(view(null))).toEqual({
      "happy to walk through": true,
      "in good shape": true,
      "ship it": true,
    });
  });

  it("starts from what the last review kept", () => {
    expect(initialChoices(view(["ship it"]))).toEqual({
      "happy to walk through": false,
      "in good shape": false,
      "ship it": true,
    });
  });

  it("decides every phrase once, as keep or drop, in the measured order", () => {
    expect(decision(MEASURES.phrases, { "in good shape": false })).toEqual({
      keep: ["happy to walk through", "ship it"],
      drop: ["in good shape"],
    });
  });
});

describe("measureWords", () => {
  it("words each answer, naming a piece by its place only", () => {
    expect([
      measureWords(200, { phrases: 3 }),
      measureWords(200, { phrases: 0 }),
      measureWords(400, { error: "invalid:count" }),
      measureWords(400, { error: "invalid:empty:2" }),
      measureWords(400, { error: "invalid:too_long:7" }),
      measureWords(401, {}),
      measureWords(503, { error: "unavailable" }),
    ]).toEqual([
      "Done. Choose which of your phrases Northstar may use, then save.",
      "Done. Northstar found no phrases you repeat, so it uses only the counts.",
      "Paste 5 to 10 things you wrote.",
      "Piece 2 has no words. Paste some writing there or clear it.",
      "Piece 7 is too long. Use at most 5000 words.",
      "You've been signed out. Sign in again, then try again.",
      "Northstar couldn't do this right now. Try again in a minute.",
    ]);
  });
});

describe("reviewWords", () => {
  it("words a save, a changed version and a failure", () => {
    expect([
      reviewWords(200, {}),
      reviewWords(409, { error: "changed" }),
      reviewWords(503, { error: "unavailable" }),
    ]).toEqual([
      "Saved. Northstar writes in your voice from now on.",
      "Your writing was measured again since you opened this page. Choose again.",
      "Northstar couldn't save this right now. Try again in a minute.",
    ]);
  });
});
