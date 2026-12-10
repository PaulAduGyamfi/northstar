import { describe, expect, it } from "vitest";
import { resultWords, STATE_WORDS, skillLabel } from "./resume-choices";

// Paul's choices for a job's resume in words (NS-413 slice 2). Invented skills only.

describe("resultWords", () => {
  it("says a save made a new resume, or that nothing changed", () => {
    expect([
      resultWords({ changed: true, tailoring: "tailored" }),
      resultWords({ changed: false, tailoring: "tailored" }),
    ]).toEqual([
      "Saved. Show the resume again to see the new one.",
      "Nothing changed: these were already your choices.",
    ]);
  });

  it("says when the new resume failed its own check, and when it comes later", () => {
    expect([
      resultWords({ changed: true, tailoring: "invalid" }),
      resultWords({ changed: true, tailoring: "failed" }),
    ]).toEqual([
      "Saved, but the new resume failed its own check, so it won't be sent. Try other choices.",
      "Saved. Northstar will make the new resume soon.",
    ]);
  });

  it("words each refusal, and an unknown one as the plain failure", () => {
    expect([
      resultWords({ error: "busy" }),
      resultWords({ error: "not_found" }),
      resultWords({ error: "keep_and_leave_out" }),
      resultWords({ error: "unknown_line" }),
      resultWords({ error: "something_new" }),
      resultWords(null),
    ]).toEqual([
      "Northstar is still saving your last choices. Try again soon.",
      "This job has no resume to change yet.",
      "A line can't be both kept and left out.",
      "The resume changed while you chose. Open it again and choose once more.",
      "Northstar couldn't save your choices. Try again.",
      "Northstar couldn't save your choices. Try again.",
    ]);
  });
});

describe("choice words", () => {
  it("names each line's choice and each skill in plain words", () => {
    expect([STATE_WORDS, skillLabel("Terraform")]).toEqual([
      { auto: "Northstar decides", keep: "Always keep", leave_out: "Leave out" },
      "Leave Terraform off",
    ]);
  });
});
