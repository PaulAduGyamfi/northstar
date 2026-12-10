import { describe, expect, it } from "vitest";
import {
  DRAFT_NOTE,
  draftWords,
  initialPicks,
  type ThesisView,
  thesisProblem,
  thesisSaveWords,
  visiblePicks,
} from "./thesis-settings";

// "Your one-line summary" (NS-324 slice 2c): the checks before sending and the words for each
// answer. Invented text only.

describe("thesisProblem", () => {
  it("finds nothing wrong with one line and a ticked resume line", () => {
    expect(thesisProblem("Backend engineer who cut latency by 80%.", ["a"])).toBeNull();
  });

  it("says what to fix in plain words", () => {
    expect([
      thesisProblem(" ", ["a"]),
      thesisProblem("x".repeat(201), ["a"]),
      thesisProblem("One\nTwo", ["a"]),
      thesisProblem("Backend engineer.", []),
    ]).toEqual([
      "Write your summary first.",
      "Use at most 200 letters.",
      "Keep it to one line.",
      "Tick at least one line from your resume that backs it up.",
    ]);
  });
});

describe("thesisSaveWords", () => {
  it("words a save, and each problem the API names, never the word that failed", () => {
    expect([
      thesisSaveWords(200, { status: "saved" }),
      thesisSaveWords(200, { status: "unchanged" }),
      thesisSaveWords(400, { error: "invalid:unbacked_number,unbacked_name" }),
      thesisSaveWords(400, { error: "invalid:not_one_sentence" }),
      thesisSaveWords(400, { error: "bad_shape" }),
      thesisSaveWords(409, { error: "resume_changed" }),
      thesisSaveWords(503, { error: "unavailable" }),
    ]).toEqual([
      ["Saved."],
      ["Nothing changed."],
      [
        "Not saved yet.",
        "A number in it isn't in the lines you ticked.",
        "A name in it isn't in the lines you ticked, your past jobs or your skills.",
      ],
      ["Not saved yet.", "Write it as one sentence."],
      ["Write one line of at most 200 letters."],
      ["Your resume changed since you opened this page. Tick your lines again."],
      ["Northstar couldn't save this right now. Try again in a minute."],
    ]);
  });

  it("leaves out a problem code it doesn't know", () => {
    expect(thesisSaveWords(400, { error: "invalid:something_new" })).toEqual([
      "Northstar couldn't save this right now. Try again in a minute.",
    ]);
  });
});

describe("initialPicks and visiblePicks", () => {
  // After a re-import the saved thesis still cites the old import's lines, which no longer show.
  const view: ThesisView = {
    hasResume: true,
    lines: [
      { id: "new-1", text: "Cut payment latency by 80%" },
      { id: "new-2", text: "Mentored four new engineers" },
    ],
    current: { text: "Backend engineer.", atomIds: ["old-1", "new-2"] },
    headline: { status: "stale" },
  };

  it("ticks only the saved lines still in the resume, so none is ticked out of sight", () => {
    expect(initialPicks(view)).toEqual(["new-2"]);
  });

  it("sends only lines on the page, each once", () => {
    expect(visiblePicks(view, ["old-1", "new-1", "new-1"])).toEqual(["new-1"]);
  });
});

describe("draftWords (NS-195)", () => {
  const draft = { text: "Backend engineer who cut latency by 80%.", atomIds: ["a"] };

  it("shows each draft with a note to read it first", () => {
    expect(draftWords(200, { status: "drafted", theses: [draft], dropped: 1 })).toEqual({
      drafts: [draft],
      messages: [DRAFT_NOTE],
    });
  });

  it("says to write your own when no draft passed or none came", () => {
    expect([
      draftWords(200, { status: "drafted", theses: [], dropped: 3 }).messages,
      draftWords(200, { status: "failed" }).messages,
    ]).toEqual([
      ["No draft passed the check this time. Write your own."],
      ["Northstar couldn't draft one this time. Write your own."],
    ]);
  });

  it("words the other answers in plain words, with no drafts", () => {
    expect([
      draftWords(200, { status: "none" }),
      draftWords(409, { error: "busy" }),
      draftWords(503, { error: "paused" }),
      draftWords(503, { error: "unavailable" }),
      draftWords(401, {}),
      draftWords(200, { status: "drafted", theses: "not a list" }),
    ]).toEqual([
      { drafts: [], messages: ["Add your resume first."] },
      { drafts: [], messages: ["A draft is already on its way."] },
      { drafts: [], messages: ["Drafting is paused right now. Check Status, or write your own."] },
      { drafts: [], messages: ["Northstar couldn't draft this right now. Try again in a minute."] },
      { drafts: [], messages: ["You've been signed out. Sign in again."] },
      { drafts: [], messages: ["Northstar couldn't draft this right now. Try again in a minute."] },
    ]);
  });
});
