import { describe, expect, it } from "vitest";
import {
  addBody,
  addProblem,
  addWords,
  DRAFT_TIMED_OUT,
  DraftingBody,
  draftedHref,
  draftedRequest,
  draftWords,
  FORGET_WARNING,
  followUpWords,
  forgetWords,
  GUESS_WARNING,
  noteLines,
  OPT_OUT_WARNING,
  OUTCOME_BUTTONS,
  OUTCOME_WARNING,
  OUTCOMES,
  OutcomesBody,
  optOutWords,
  outcomeLines,
  outcomeWords,
  PEOPLE_INTRO,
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
  it("states the company limit and makes clear that approval only creates a draft", () => {
    expect(PEOPLE_INTRO).toBe(
      "Add up to two people per company. Notes you approve go to Gmail drafts. Nothing is sent.",
    );
  });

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
      "Add an email address like name@example.com.",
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

describe("drafting a note (NS-538 slice 4b-4)", () => {
  it("words every answer of the drafting route, never its code", () => {
    const codes = [
      "drafted",
      "already_waiting",
      "opted_out",
      "ended",
      "daily_limit",
      "no_evidence",
      "not_drafted",
      "off",
      "paused",
      "busy",
      "not_found",
      "unavailable",
      null,
    ];
    expect(codes.map(draftWords)).toEqual([
      "Drafted. The note waits in To approve. Nothing is sent.",
      "A note to this person already waits in To approve.",
      "This person asked not to be written to, so no note was drafted.",
      "This application has ended, so no note was drafted.",
      "You've reached today's limit of notes. Try again tomorrow.",
      "Add a story or your resume first. A note needs something you did to point to.",
      "Northstar couldn't draft a note your stories back up. Nothing was saved.",
      "Drafting notes is paused right now. Nothing was saved.",
      "Drafting notes is paused right now. Nothing was saved.",
      "A note is already being drafted. Wait a moment, then try again.",
      "This person is no longer on the list. Reload the page.",
      "That didn't work. Try again.",
      "That didn't work. Try again.",
    ]);
  });

  it("reads a drafted note only from a good answer carrying a request id", () => {
    expect([
      draftedRequest(true, { requestId: "44444444-4444-4444-8444-444444444444" }),
      draftedRequest(true, { id: "44444444-4444-4444-8444-444444444444" }),
      draftedRequest(false, { requestId: "44444444-4444-4444-8444-444444444444" }),
      draftedRequest(true, null),
    ]).toEqual(["44444444-4444-4444-8444-444444444444", null, null, null]);
  });

  it("says a timed-out draft may still arrive in To approve", () => {
    expect(DRAFT_TIMED_OUT).toBe(
      "No answer in time. The note may still arrive in To approve, so look there before you try again.",
    );
  });

  it("links to the drafted note in To approve only from a checked id", () => {
    expect([
      draftedHref("44444444-4444-4444-8444-444444444444"),
      draftedHref("../settings"),
    ]).toEqual(["/approvals?request=44444444-4444-4444-8444-444444444444", null]);
  });

  it("reads whether drafting is on as a yes or no only", () => {
    expect([
      DraftingBody.safeParse({ on: true }).success,
      DraftingBody.safeParse({ on: "yes" }).success,
    ]).toEqual([true, false]);
  });
});

describe("what came of writing to someone (NS-538 slice 4c-1)", () => {
  it("shows recorded outcomes in a fixed order, as lines", () => {
    expect([outcomeLines(["intro", "replied"]), outcomeLines([])]).toEqual([
      ["They replied.", "They introduced you to someone."],
      [],
    ]);
  });

  it("names each outcome's button in plain words", () => {
    expect(OUTCOMES.map((o) => OUTCOME_BUTTONS[o])).toEqual([
      "They replied",
      "They referred me",
      "They introduced me to someone",
    ]);
  });

  it("words every answer of the outcome route, never its code", () => {
    expect(["recorded", "already", "not_found", "unavailable", null].map(outcomeWords)).toEqual([
      "Saved. It shows under What happened.",
      "Saved. It shows under What happened.",
      "This person is no longer on the list. Reload the page.",
      "That didn't work. Try again.",
      "That didn't work. Try again.",
    ]);
  });

  it("reads only the outcomes it knows", () => {
    const target = "33333333-3333-4333-8333-333333333333";
    expect([
      OutcomesBody.safeParse({ outcomes: [{ targetId: target, outcome: "referral" }] }).success,
      OutcomesBody.safeParse({ outcomes: [{ targetId: target, outcome: "hired" }] }).success,
    ]).toEqual([true, false]);
  });
});

describe("saving an outcome (NS-538 slice 4c-1)", () => {
  it("asks once more, since it can't be taken back", () => {
    expect(OUTCOME_WARNING).toBe(
      "This stays under What happened and can't be taken back. Save it?",
    );
  });
});

describe("drafting a follow-up (NS-538 slice 4c-3b)", () => {
  it("words every answer of the follow-up route, never its code", () => {
    const codes = [
      "drafted",
      "no_first_note",
      "too_soon",
      "already_followed_up",
      "company_replied",
      "opted_out",
      "ended",
      "daily_limit",
      "not_found",
      "not_filed",
      null,
    ];
    expect(codes.map(followUpWords)).toEqual([
      "Drafted. The follow-up waits in To approve. Nothing is sent.",
      "Your first note to them isn't in your Gmail drafts yet.",
      "Your first note went into your drafts less than a week ago. Try again later.",
      "This person already has a follow-up. They get only one.",
      "The company wrote back, so there's no follow-up to write.",
      "This person asked not to be written to, so no follow-up was drafted.",
      "This application has ended, so no follow-up was drafted.",
      "You've reached today's limit of notes. Try again tomorrow.",
      "This person is no longer on the list. Reload the page.",
      "That didn't work. Try again.",
      "That didn't work. Try again.",
    ]);
  });
});
