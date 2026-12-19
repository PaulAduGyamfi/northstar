import { describe, expect, it } from "vitest";
import {
  addBody,
  addProblem,
  addWords,
  FORGET_WARNING,
  forgetWords,
  GUESS_WARNING,
  noteLines,
  OPT_OUT_WARNING,
  optOutWords,
  SHOW_NOTE_FIRST,
  targetLines,
  VERIFIED_LINE,
} from "./outreach";

// To approve's outreach note (NS-538, ADR-0085). Invented people at example addresses only.
const NOTE = {
  to: "dana.quill@initech.example",
  emailStatus: "verified" as const,
  subject: "About the Backend Engineer role",
  body: "Hi Dana, I'm applying for the Backend Engineer role at Initech.",
  cites: ["atom-1", "story-2"],
};

describe("noteLines", () => {
  it("says who it goes to, that the address isn't a guess, the subject, the note and its backing", () => {
    expect(noteLines(NOTE)).toEqual([
      "To: dana.quill@initech.example",
      VERIFIED_LINE,
      "Subject: About the Backend Engineer role",
      "Hi Dana, I'm applying for the Backend Engineer role at Initech.",
      "It is backed by 2 lines from your stories or resume.",
    ]);
  });

  it("warns under a guessed address that it may be wrong (ADR-0085 item 2)", () => {
    expect(noteLines({ ...NOTE, emailStatus: "pattern_guess" }).slice(0, 2)).toEqual([
      "To: dana.quill@initech.example",
      GUESS_WARNING,
    ]);
  });

  it("says one line for one cite, and never an id", () => {
    const lines = noteLines({ ...NOTE, cites: ["atom-1"] });
    expect([lines.at(-1), lines.join(" ").includes("atom-1")]).toEqual([
      "It is backed by 1 line from your stories or resume.",
      false,
    ]);
  });

  it("asks Paul to show the note before he approves it", () => {
    expect(SHOW_NOTE_FIRST).toBe("Show the note and check who it goes to before you approve it.");
  });
});

const DANA_TARGET = {
  id: "t1",
  firstName: "Dana",
  lastName: "Quill",
  role: "team_engineer" as const,
  knownFrom: "none" as const,
  email: "dana.quill@initech.example",
  emailStatus: "verified" as const,
  fromList: false,
  optedOut: false,
  addedAt: "2026-12-19T06:00:00.000Z",
};

describe("targetLines (NS-538 slice 4b-2)", () => {
  it("names the role and the address with its label", () => {
    expect([
      targetLines(DANA_TARGET),
      targetLines({ ...DANA_TARGET, emailStatus: "pattern_guess" })[1],
    ]).toEqual([
      ["Someone on the team", "dana.quill@initech.example (one you gave)"],
      "dana.quill@initech.example (a guess)",
    ]);
  });

  it("says a person who asked not to be written to gets no other note", () => {
    expect(targetLines({ ...DANA_TARGET, optedOut: true }).at(-1)).toBe(
      "Asked not to be written to. Northstar won't draft another note.",
    );
  });
});

describe("the people form's words (NS-538 slice 4b-2)", () => {
  it("words each answer of adding someone, and never shows a code", () => {
    expect(
      [
        "added",
        "opted_out",
        "too_many_at_company",
        "already_target",
        "invalid_target",
        "x",
        null,
      ].map(addWords),
    ).toEqual([
      "Added.",
      "This person asked not to be written to, so they can't be added.",
      "You already have two people at this company. Forget one first.",
      "This person is already on the list.",
      "Check the name and the email address, then try again.",
      "That didn't work. Try again.",
      "That didn't work. Try again.",
    ]);
  });

  it("words opting out and forgetting", () => {
    expect([
      optOutWords("opted_out"),
      optOutWords("already"),
      optOutWords(null),
      forgetWords("forgotten"),
      forgetWords(null),
    ]).toEqual([
      "Done. Northstar won't draft another note to this address.",
      "Done. Northstar won't draft another note to this address.",
      "That didn't work. Try again.",
      "Forgotten.",
      "That didn't work. Try again.",
    ]);
  });

  it("asks for both names and a plain address before sending anything", () => {
    const ok = { firstName: "Dana", lastName: "Quill", email: "dana.quill@initech.example" };
    expect([
      addProblem(ok),
      addProblem({ ...ok, lastName: " " }),
      addProblem({ ...ok, email: "Dana <dana@initech.example>" }),
    ]).toEqual([
      null,
      "Add their first and last name.",
      "Add an email address like name@company.com.",
    ]);
  });

  it("warns before Forget that a Gmail draft stays and an opt-out is forgotten too", () => {
    expect(FORGET_WARNING).toBe(
      "Forget deletes this person and their notes. A draft already in Gmail stays there. If they asked not to be written to, Northstar forgets that too.",
    );
  });
});

describe("addBody (NS-538 slice 4b-2)", () => {
  it("always says Paul typed the address, from no list, with trimmed fields and no other key", () => {
    expect(
      addBody("app-1", {
        firstName: " Dana ",
        lastName: "Quill ",
        role: "recruiter",
        email: " dana.quill@initech.example ",
      }),
    ).toStrictEqual({
      applicationId: "app-1",
      contactId: null,
      firstName: "Dana",
      lastName: "Quill",
      role: "recruiter",
      knownFrom: "none",
      email: "dana.quill@initech.example",
      emailSource: "paul",
    });
  });

  it("warns before an opt-out that it can't be undone", () => {
    expect(OPT_OUT_WARNING).toBe(
      "Northstar will never draft a note to this address again, for any job. This can't be undone.",
    );
  });
});
