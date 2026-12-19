import { describe, expect, it } from "vitest";
import { GUESS_WARNING, noteLines, SHOW_NOTE_FIRST, VERIFIED_LINE } from "./outreach";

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
