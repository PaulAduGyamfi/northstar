import { describe, expect, it } from "vitest";
import {
  answeredFollowUps,
  type InterviewView,
  rejectedLines,
  savedLines,
  scriptDone,
  scriptRows,
  stepProblem,
  tagWords,
  unsaved,
} from "./stories";

// "Your stories" (NS-324 slice 4b). Invented lines and answers only.

const view = (
  answers: (string | null)[],
  extra: InterviewView["questions"] = [],
): InterviewView => ({
  atom: {
    id: "a1",
    line: "Rerouted the night shift",
    employer: "Example Logistics",
    title: "Engineer",
  },
  interviewId: "i1",
  questions: [
    ...answers.map((answer, position) => ({
      position,
      question: `Terminal question ${position}`,
      required: position < 4,
      answer,
    })),
    ...extra,
  ],
  followUps: null,
  draft: null,
  stories: [],
});

describe("scriptRows", () => {
  it("asks the script in the page's own words, keeping what was answered", () => {
    expect(
      scriptRows(view(["late", null, null, null, null])).map((r) => [r.label, r.answer]),
    ).toEqual([
      ["What was going on, and why did it matter?", "late"],
      ["What were you in charge of?", null],
      ["What did you do, step by step?", null],
      ["What changed? Add any numbers you can stand behind.", null],
      ["Anything else worth telling? You can leave this empty.", null],
    ]);
  });
});

describe("unsaved", () => {
  it("sends only the answers not yet saved, trimmed, in order", () => {
    expect(
      unsaved(view(["late", null, null, null, null]), { 1: " owned it ", 2: "x", 3: "y" }),
    ).toEqual({
      send: [
        { position: 1, answer: "owned it" },
        { position: 2, answer: "x" },
        { position: 3, answer: "y" },
        { position: 4, answer: "" },
      ],
      problem: null,
    });
  });

  it("names the first required question left empty", () => {
    expect(unsaved(view([null, null, null, null, null]), { 0: "a", 2: "c", 3: "d" })).toEqual({
      send: [],
      problem: 'Answer this first: "What were you in charge of?"',
    });
  });
});

describe("scriptDone and answeredFollowUps", () => {
  it("is done once every script question is stored, and lists answered follow-ups", () => {
    const followUp = {
      position: 5,
      question: "How many trucks?",
      required: false,
      answer: "twelve",
    };
    const v = view(["a", "b", "c", "d", ""], [followUp]);
    expect([
      scriptDone(v),
      scriptDone(view(["a", null, "c", "d", ""])),
      answeredFollowUps(v),
    ]).toEqual([true, false, [followUp]]);
  });
});

describe("tagWords", () => {
  it("words each tag and leaves an unknown one out", () => {
    expect(tagWords(["ownership", "technical-depth", "made-up"])).toEqual([
      "Taking ownership",
      "Deep technical skill",
    ]);
  });
});

describe("rejectedLines", () => {
  it("names the parts a thrown-away draft got wrong, in words", () => {
    expect(rejectedLines("provenance", ["result", "title", "unknown"])).toEqual([
      "Northstar threw this draft away. It said things your answers don't.",
      "It got these parts wrong: what changed, the title.",
      "Draft again, or add more to your answers in a new story.",
    ]);
  });

  it("words a refused, cut off and broken draft", () => {
    expect([
      rejectedLines("refused", []),
      rejectedLines("cut_off", []),
      rejectedLines("x", []),
    ]).toEqual([
      ["The AI helper didn't write this story. Draft again, or skip."],
      ["The draft was cut off before it ended. Draft again."],
      ["The draft came back broken. Draft again."],
    ]);
  });
});

describe("stepProblem and savedLines", () => {
  it("words each refusal the API gives", () => {
    expect([
      stepProblem(503, { error: "paused" }),
      stepProblem(409, { error: "busy" }),
      stepProblem(409, { error: "too_many_rounds" }),
      stepProblem(409, { error: "expired" }),
      stepProblem(409, { error: "closed" }),
      stepProblem(401, {}),
      stepProblem(503, { error: "unavailable" }),
    ]).toEqual([
      "Writing stories is paused right now. You can turn it back on from the Status page.",
      "A draft is already being written. Wait a moment.",
      "That's a lot of drafts for one story. Try again in an hour, or skip this line.",
      "That draft is no longer waiting. Your answers are saved. Draft again.",
      "This story is already saved or skipped. Here is the next line.",
      "You've been signed out. Sign in again, then try again.",
      "Northstar couldn't do this right now. Your answers are saved. Try again in a minute.",
    ]);
  });

  it("says Career DNA will update later only when it has to", () => {
    expect([savedLines(false), savedLines(true)]).toEqual([
      ["Saved to your stories. Here is the next line."],
      ["Saved to your stories. Here is the next line.", "Your Career DNA will update next time."],
    ]);
  });
});
