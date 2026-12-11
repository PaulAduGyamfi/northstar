import { describe, expect, it } from "vitest";
import { parseSaveReply, resultWords, STATE_WORDS, skillLabel } from "./resume-choices";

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

  it("says a refused tailoring can't make the resume now, not that it comes soon", () => {
    expect(resultWords({ changed: true, tailoring: "refused" })).toBe(
      "Saved, but Northstar can't make a resume for this job right now. Check that your resume is added in Settings.",
    );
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

describe("parseSaveReply", () => {
  it("keeps a reply of a known shape and reads any other as no answer", () => {
    expect([
      parseSaveReply({ changed: true, tailoring: "tailored" }),
      parseSaveReply({ error: "busy" }),
      parseSaveReply({ changed: "yes", tailoring: "tailored" }),
      parseSaveReply("oops"),
      parseSaveReply(null),
    ]).toEqual([{ changed: true, tailoring: "tailored" }, { error: "busy" }, null, null, null]);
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
