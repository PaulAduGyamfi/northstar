import { describe, expect, it } from "vitest";
import {
  answerWords,
  blankEntry,
  entryForm,
  entryProblem,
  type StoredEntry,
  workBody,
  workSaveWords,
} from "./work-settings";

// "Work since your last job" (NS-324 slice 2a): the form's state, checks and words. Invented
// entries only.

const STORED: StoredEntry = {
  title: "Open-source scheduler",
  start: "2026-02",
  end: null,
  link: "https://example.com/scheduler",
  lines: ["Wrote the retry queue"],
};

describe("entryForm and workBody", () => {
  it("sends a stored entry back exactly as it came", () => {
    expect(JSON.parse(workBody([entryForm(STORED)]))).toEqual({ entries: [STORED] });
  });

  it("sends empty boxes as nothing and trimmed words", () => {
    const card = { ...blankEntry(), title: " Course ", start: "2025-10", lines: [" Passed "] };
    expect(JSON.parse(workBody([card])).entries[0]).toEqual({
      title: "Course",
      start: "2025-10",
      end: null,
      link: null,
      lines: ["Passed"],
    });
  });
});

describe("entryProblem", () => {
  const ok = entryForm(STORED);

  it("finds nothing wrong with a stored entry", () => {
    expect(entryProblem(ok)).toBeNull();
  });

  it("says what to fix in plain words", () => {
    expect([
      entryProblem({ ...ok, title: " " }),
      entryProblem({ ...ok, title: "A | B" }),
      entryProblem({ ...ok, lines: ["one\ttwo"] }),
      entryProblem({ ...ok, start: "" }),
      entryProblem({ ...ok, end: "2025-01" }),
      entryProblem({ ...ok, link: "http://example.com" }),
      entryProblem({ ...ok, lines: [""] }),
      entryProblem({ ...ok, lines: ["Wrote it", " "] }),
      entryProblem({ ...ok, lines: ["Wrote\u200bit"] }),
      entryProblem({ ...ok, link: "https://user:pw@example.com" }),
    ]).toEqual([
      "Give it a name.",
      "Please don't use the | sign in the name or link.",
      "Remove the tab or line break you pasted.",
      "Pick the month you started.",
      "The month you finished is before the start.",
      "A link must start with https://.",
      "Say one thing you did.",
      "Fill in each line, or remove it.",
      "Type this card again. It has a hidden mark from where you copied it.",
      "Check the link. Copy it from your browser's address bar.",
    ]);
  });

  it("lets a line hold a | sign, which the resume keeps as written", () => {
    expect(entryProblem({ ...ok, lines: ["Chose Postgres | Redis"] })).toBeNull();
  });
});

describe("workSaveWords and answerWords", () => {
  it("words each answer, naming a refused card by its place only", () => {
    expect([
      workSaveWords(200, { status: "set" }),
      workSaveWords(200, { status: "unchanged" }),
      workSaveWords(400, { error: "invalid_entry:2" }),
      workSaveWords(503, { error: "unavailable" }),
    ]).toEqual([
      "Saved.",
      "Nothing changed.",
      "Northstar couldn't save card 2. Check its details, then save again.",
      "Northstar couldn't save this right now. Try again in a minute.",
    ]);
  });

  it("shows the answer, or says why there is none", () => {
    expect([
      answerWords({ answer: "Lately I've been working on X.", answerTooLong: false }),
      answerWords({ answer: null, answerTooLong: true }),
      answerWords({ answer: null, answerTooLong: false }),
    ]).toEqual([
      "Lately I've been working on X.",
      "It won't fit in 20 seconds. Make your newest card's name shorter.",
      "Add what you've done, and Northstar writes it here.",
    ]);
  });
});
