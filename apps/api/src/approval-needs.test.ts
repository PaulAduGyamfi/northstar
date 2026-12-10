import { describe, expect, it } from "vitest";
import { approvalNeeds, type NeedInput } from "./approval-needs.js";

// To approve's reasons (NS-419), from the queue's own flags and a request's stored facts.
const pkg = (over: Partial<NeedInput> = {}): NeedInput => ({
  kind: "application_package",
  edited: false,
  site: null,
  readAnswersFirst: false,
  coverLetter: null,
  coverLetterDrafted: false,
  extraFiles: null,
  byHandOffered: false,
  facts: { formSeenBefore: true, adapter: "known", newWrittenAnswers: 0 },
  ...over,
});

describe("approvalNeeds", () => {
  it("names a package Northstar sent the same form for, with nothing new, as one to check", () => {
    expect(approvalNeeds(pkg())).toEqual(["check_it"]);
  });

  it("names a resume Claude reworded ahead of a quick look (NS-422)", () => {
    expect(approvalNeeds(pkg({ rewordedResume: true }))).toEqual(["reworded_resume"]);
  });

  it("names new written answers and a form Northstar never sent", () => {
    expect(
      approvalNeeds(
        pkg({ facts: { formSeenBefore: false, adapter: "known", newWrittenAnswers: 2 } }),
      ),
    ).toEqual(["new_form", "new_answers"]);
  });

  it("puts an account step first, then the site, on a career site's package", () => {
    expect(
      approvalNeeds(
        pkg({
          site: { account: "create", oracle: null },
          facts: { formSeenBefore: false, adapter: "generic", newWrittenAnswers: 0 },
        }),
      ),
    ).toEqual(["account", "new_site"]);
  });

  it("names an Oracle site's statement", () => {
    expect(approvalNeeds(pkg({ site: { account: null, oracle: { signature: "A" } } }))).toEqual([
      "signs_statement",
      "new_site",
    ]);
  });

  it("tells a drafted letter from Paul's own, and a changed one from both", () => {
    expect([
      approvalNeeds(pkg({ coverLetter: "current", coverLetterDrafted: true })),
      approvalNeeds(pkg({ coverLetter: "current" })),
      approvalNeeds(pkg({ coverLetter: "changed" })),
    ]).toEqual([["drafted_letter"], ["your_letter"], ["letter_changed"]]);
  });

  it("names a rule-saved answer, files, a by-hand offer and an edit", () => {
    expect(
      approvalNeeds(
        pkg({
          readAnswersFirst: true,
          extraFiles: ["Transcript"],
          byHandOffered: true,
          edited: true,
        }),
      ),
    ).toEqual(["may_have_applied", "rule_saved_answer", "extra_files", "edited"]);
  });

  it("says it couldn't check what's new when the facts couldn't be read", () => {
    expect(approvalNeeds(pkg({ facts: null, coverLetter: "current" }))).toEqual([
      "facts_unknown",
      "your_letter",
    ]);
  });

  it("names the other kinds by what they are", () => {
    expect([
      approvalNeeds(pkg({ kind: "answer", facts: null })),
      approvalNeeds(pkg({ kind: "email_reply", facts: null, edited: true })),
      approvalNeeds(pkg({ kind: "prep_plan", facts: null })),
    ]).toEqual([["drafted_answer"], ["edited", "reply"], ["prep_plan"]]);
  });
});
