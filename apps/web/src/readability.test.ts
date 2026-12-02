import { describe, expect, it } from "vitest";
import { grade, longWords, sentencesOf, syllables, tooHard, wordsOf } from "./readability";

// The readability rule (NS-328 slice 1, #574). Invented sentences only.

describe("syllables", () => {
  it("counts vowel groups, less a silent final e, at least one", () => {
    expect(["job", "resume", "apply", "make", "interview", "notification"].map(syllables)).toEqual([
      1, 2, 2, 1, 3, 5,
    ]);
  });
});

describe("sentencesOf", () => {
  it("splits after a full stop, a question mark, an exclamation mark, a colon and a line break", () => {
    expect(sentencesOf("One here. Two here? Three!\nFour: five")).toEqual([
      "One here.",
      "Two here?",
      "Three!",
      "Four:",
      "five",
    ]);
  });
});

describe("tooHard", () => {
  it("passes a short sentence in everyday words, even with an everyday long word", () => {
    expect([tooHard("That application doesn't exist."), tooHard("Notifications are on.")]).toEqual([
      null,
      null,
    ]);
  });

  it("leaves labels under four words alone", () => {
    expect(tooHard("Verification email")).toBeNull();
  });

  it("refuses a long word that isn't an everyday one", () => {
    expect(tooHard("Drafting your positioning statement")).toBe("hard word: positioning");
  });

  it("reads the app's and job sites' names whole, but checks any other capitalized word", () => {
    expect([
      tooHard("Paste a link from SmartRecruiters or Workday."),
      tooHard("Your Verification Is Pending Authorization."),
    ]).toEqual([null, "hard word: Verification, Authorization"]);
  });

  it("refuses a sentence over twenty words", () => {
    expect(tooHard(`${"one ".repeat(21)}end.`)).toBe("22 words");
  });

  it("grades a sentence of eight words or more and refuses one above grade eight", () => {
    const hard = "Your edited application is waiting for your approval, every answer marked new.";
    expect([tooHard(hard), tooHard("We sent your answers to the company this morning.")]).toEqual([
      `grade ${grade(hard).toFixed(1)}`,
      null,
    ]);
  });

  it("reads words as letters only, so numbers and links don't count", () => {
    expect([
      wordsOf("Open 3 jobs at https://example.com now"),
      longWords("Fit 88 at 10 PM"),
    ]).toEqual([["Open", "jobs", "at", "https", "example", "com", "now"], []]);
  });
});
