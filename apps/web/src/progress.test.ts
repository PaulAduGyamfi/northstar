import { describe, expect, it } from "vitest";
import { ApplicationsBody, tableRows } from "./pipeline";
import {
  APPLY_YOURSELF_HINT,
  applyByHandLink,
  applyYourselfLink,
  cardStep,
  fallbackLink,
  isWorking,
  journeySteps,
  needsLinks,
  needsWords,
  percentWords,
  progressLine,
  progressPercent,
  stepLabel,
  stoppedOnQuestions,
  TAKING_LONGER,
  timeLeftWords,
} from "./progress";

// Live progress in words (NS-318 slice 2b-2): codes from the API, words here.
const at = (step: string, needs: Record<string, number> | null = null) => ({ step, needs });

describe("stepLabel", () => {
  it("names each step in a few words", () => {
    expect(["tailoring", "filling", "waiting", "your_hands"].map((s) => stepLabel(at(s)))).toEqual([
      "Tailoring your resume",
      "Filling in the form",
      "Waiting for your OK",
      "Finish it yourself",
    ]);
  });

  it("shows nothing for an unknown step or no progress", () => {
    expect([stepLabel(at("brand_new")), stepLabel(null), stepLabel(undefined)]).toEqual([
      null,
      null,
      null,
    ]);
  });
});

describe("needsWords", () => {
  it("names each known need once and counts the questions together", () => {
    expect(
      needsWords({ no_phone: 1, no_form: 1, no_ats_source: 1, no_bank_answer: 2, no_setting: 1 }),
    ).toEqual(["add your phone number", "answer 3 questions"]);
  });

  it("leaves out a code it has no words for", () => {
    expect(needsWords({ inputs_changed: 1, brand_new: 4 })).toEqual([]);
  });
});

describe("needsLinks", () => {
  it("links each need to the page that fixes it, once each, in a fixed order", () => {
    expect(
      needsLinks({
        form_mismatch: 1,
        no_phone: 1,
        no_contact: 1,
        no_resume_file: 1,
        no_qualifier: 2,
      }),
    ).toEqual([
      { href: "/settings/contact", label: "Add your contact details" },
      { href: "/settings/resume", label: "Add your resume" },
      { href: "/settings/answers", label: "Answer common form questions" },
    ]);
  });

  it("links a question with no saved answer to the application's own answers page (NS-341)", () => {
    expect(needsLinks({ no_bank_answer: 2, no_phone: 1 }, "app-1")).toEqual([
      { href: "/settings/contact", label: "Add your contact details" },
      { href: "/pipeline/app-1/answers", label: "Type the answers it needs" },
    ]);
  });

  it("gives no link for a need no page fixes, or for no stop", () => {
    expect([needsLinks({ no_bank_answer: 2, no_form: 1, brand_new: 1 }), needsLinks(null)]).toEqual(
      [[], []],
    );
  });
});

describe("every stop says what it needs and where to go (NS-339)", () => {
  // Each reason code: the sentence on the page, and the button under it.
  it.each([
    ["no_contact", "Northstar needs you to add your contact details.", "/settings/contact"],
    ["no_phone", "Northstar needs you to add your phone number.", "/settings/contact"],
    [
      "no_address",
      "Northstar needs you to add your postal address in Settings, under Your contact details.",
      "/settings/contact",
    ],
    ["no_resume_file", "Northstar needs you to add your resume.", "/settings/resume"],
    [
      "invalid_resume",
      "Northstar needs you to check your resume, since the copy for this job failed its check.",
      "/settings/resume",
    ],
    ["no_setting", "Northstar needs you to answer 1 question.", "/settings/answers"],
    ["no_qualifier", "Northstar needs you to answer 1 question.", "/settings/answers"],
    ["form_mismatch", "Northstar needs you to answer 1 question.", "/settings/answers"],
    ["no_bank_answer", "Northstar needs you to answer 1 question.", "/pipeline/app-1/answers"],
    [
      "browser_off",
      "Send applications you approved is off, or Sending applications is paused. So Northstar can't open the job site.",
      "/settings/features",
    ],
    [
      "no_browser",
      "Northstar has no browser set up on this computer to open the job site.",
      "/health",
    ],
  ])("%s has a sentence and a link", (code, sentence, href) => {
    const needs = { [code]: 1 };
    expect([progressLine(at("needs_you", needs)), needsLinks(needs, "app-1")[0]?.href]).toEqual([
      sentence,
      href,
    ]);
  });

  // Each reason the job site itself must answer: a sentence, and no Status fallback, since the
  // page names the reason and says what is beyond Northstar (`hasUnsupportedNeeds`).
  it.each([
    ["no_ats_source", "Northstar can't fill forms on this job site yet."],
    ["no_form", "Northstar could not read this job's form."],
    ["invalid_package", "Northstar could not finish the form for this job."],
    ["no_apply_page", "Northstar could not find where to apply for this job."],
    ["page_challenge", "The job site asked for a check only you can pass."],
    ["not_a_form", "Northstar could not find a form to fill on the job site."],
    ["unmapped_required", "Northstar needs you to review a field Northstar cannot fill."],
    ["file_upload", "Northstar needs you to add a file the form asks for."],
    ["cover_letter", "Northstar needs you to write a cover letter."],
    ["not_matched", "Northstar needs you to answer 1 question."],
    ["too_long", "Northstar needs you to answer 1 question."],
    ["missing_slot", "Northstar needs you to answer 1 question."],
    ["unsafe_company", "Northstar needs you to answer 1 question."],
    ["not_a_choice", "Northstar needs you to answer 1 question."],
    [
      "inputs_changed",
      "Your details changed while Northstar worked. It can try again on its next pass.",
    ],
  ])("%s has its own sentence", (code, sentence) => {
    const needs = { [code]: 1 };
    expect([progressLine(at("needs_you", needs)), fallbackLink(needs)]).toEqual([sentence, null]);
  });

  it("sends a stop whose reasons are all unknown to Status", () => {
    expect(fallbackLink({ brand_new: 1 })).toEqual({
      href: "/health",
      label: "See what needs a look",
    });
  });

  it("sends a stop with no reasons to Status", () => {
    expect(fallbackLink(null)?.href).toBe("/health");
  });
});

describe("progressLine", () => {
  it("says what a stop needs in one sentence", () => {
    expect(progressLine(at("needs_you", { no_contact: 1, no_bank_answer: 1 }))).toBe(
      "Northstar needs you to add your contact details and answer 1 question.",
    );
  });

  it("says something is needed even when no reason has words", () => {
    expect(progressLine(at("needs_you", { brand_new: 1 }))).toBe(
      "Northstar needs something from you before it can go on.",
    );
  });

  it("says nothing is preparing an application while preparing is off", () => {
    expect(progressLine(at("not_started"))).toBe(
      "Preparing applications is turned off, so nothing is working on this one yet.",
    );
  });

  it("says nothing is preparing an application while Northstar isn't running (NS-431)", () => {
    expect(progressLine(at("not_running"))).toBe(
      "Northstar isn't running, so nothing is working on this one yet. It starts once Northstar runs.",
    );
  });

  it("labels an application waiting for Northstar to run, beside its status (NS-431)", () => {
    expect([stepLabel(at("not_running")), cardStep(at("not_running"))]).toEqual([
      "Waits until Northstar is running",
      "Waits until Northstar is running",
    ]);
  });

  it("never spins for an application waiting for Northstar to run (NS-431)", () => {
    expect(isWorking(at("not_running"))).toBe(false);
  });

  it("says a stop for Paul's hands without blaming a person-check (NS-431)", () => {
    expect(progressLine(at("your_hands"))).toBe(
      "Northstar stopped and needs you to finish it. Its card under Finish it yourself says why.",
    );
  });

  it("adds no sentence where the status already says it all", () => {
    expect(
      ["waiting", "sending", "sent", "closed", "brand_new"].map((s) => progressLine(at(s))),
    ).toEqual([null, null, null, null, null]);
  });
});

describe("journeySteps", () => {
  const states = (step: string) => journeySteps(at(step))?.map((s) => [s.label, s.state]);

  it("marks the steps before as done, this one as now and the rest as next", () => {
    expect(states("filling")).toEqual([
      ["Found", "done"],
      ["A strong match", "done"],
      ["Tailoring your resume", "done"],
      ["Filling in the form", "now"],
      ["Waiting for your OK", "next"],
      ["Sending", "next"],
      ["Sent", "next"],
    ]);
  });

  it("puts a stop for Paul where the form is filled in, in its own words", () => {
    expect(journeySteps(at("needs_you"))?.[3]).toEqual({ label: "Needs you", state: "now" });
  });

  it("puts a job-site check where sending happens", () => {
    expect(journeySteps(at("your_hands"))?.[5]).toEqual({
      label: "Finish it yourself",
      state: "now",
    });
  });

  it("shows every step done once it is sent, or later", () => {
    expect(
      ["sent", "interviewing", "offer"].map((s) =>
        journeySteps(at(s))?.every((x) => x.state === "done"),
      ),
    ).toEqual([true, true, true]);
  });

  it("has no journey for a closed application or an unknown step", () => {
    expect([journeySteps(at("closed")), journeySteps(at("brand_new"))]).toEqual([null, null]);
  });
});

// How far along an application is (NS-337): only ever the place of the step it has reached.
describe("progressPercent", () => {
  it("gives each step on the journey its share, from found to sent", () => {
    expect(
      ["found", "matched", "tailoring", "filling", "waiting", "sending", "sent"].map((s) =>
        progressPercent(at(s)),
      ),
    ).toEqual([0, 17, 33, 50, 67, 83, 100]);
  });

  it("puts a stop for Paul where the journey puts it", () => {
    expect(["not_started", "needs_you", "your_hands"].map((s) => progressPercent(at(s)))).toEqual([
      33, 50, 83,
    ]);
  });

  it("counts interviewing and an offer as the whole way", () => {
    expect([progressPercent(at("interviewing")), progressPercent(at("offer"))]).toEqual([100, 100]);
  });

  it("has no percentage for a closed application, an unknown step or none at all", () => {
    expect([
      progressPercent(at("closed")),
      progressPercent(at("brand_new")),
      progressPercent(null),
    ]).toEqual([null, null, null]);
  });
});

describe("percentWords", () => {
  it("says the share in words, and the whole way at the end", () => {
    expect([percentWords(0), percentWords(50), percentWords(100)]).toEqual([
      "About 0% of the way",
      "About 50% of the way",
      "All the way",
    ]);
  });
});

describe("isWorking", () => {
  it("is true only while Northstar itself is moving the application", () => {
    expect(
      ["tailoring", "filling", "sending", "waiting", "needs_you", "your_hands", "sent"].map((s) =>
        isWorking(at(s)),
      ),
    ).toEqual([true, true, true, false, false, false, false]);
  });

  it("is false when the step couldn't be read", () => {
    expect([isWorking(null), isWorking(undefined)]).toEqual([false, false]);
  });
});

describe("the applications list", () => {
  const item = {
    applicationId: "a",
    status: "queued",
    jobTitle: "Backend Engineer",
    company: "Example Corp",
    ats: null,
    fitScore: null,
    fitBand: null,
    createdAt: "2026-12-03T10:00:00Z",
    updatedAt: "2026-12-03T10:00:00Z",
  };

  it("still reads an answer from before progress existed", () => {
    expect(ApplicationsBody.safeParse({ items: [item] }).success).toBe(true);
  });

  it("still reads an answer with a step it doesn't know", () => {
    expect(
      ApplicationsBody.safeParse({ items: [{ ...item, progress: at("brand_new") }] }).success,
    ).toBe(true);
  });
});

describe("the list view's step", () => {
  const row = (status: "queued" | "rejected", step: string) =>
    tableRows(
      [
        {
          applicationId: "a",
          status,
          jobTitle: "Backend Engineer",
          company: "Example Corp",
          ats: null,
          fitScore: null,
          fitBand: null,
          createdAt: "2026-12-03T10:00:00Z",
          updatedAt: "2026-12-03T10:00:00Z",
          progress: { step, needs: null },
        },
      ],
      Date.parse("2026-12-03T11:00:00Z"),
    )[0]?.now;

  it("shows the step beside the status", () => {
    expect(row("queued", "tailoring")).toBe("Tailoring your resume");
  });

  it("leaves out a step that only repeats the status word", () => {
    expect(row("rejected", "closed")).toBe(null);
  });
});

describe("cardStep", () => {
  it("shows only steps that say more than the status word", () => {
    expect(
      [
        "not_started",
        "tailoring",
        "filling",
        "needs_you",
        "waiting",
        "sending",
        "sent",
        "matched",
      ].map((s) => cardStep(at(s))),
    ).toEqual([
      "Waiting to be prepared",
      "Tailoring your resume",
      "Filling in the form",
      "Needs you",
      null,
      null,
      null,
      null,
    ]);
  });
});

describe("timeLeftWords (NS-337 slice 2)", () => {
  const START = Date.parse("2026-12-01T10:00:00.000Z");
  const MIN = 60_000;
  const working = (step: string, usualMinutes = 6) => ({
    step,
    needs: null,
    estimate: { startedAt: "2026-12-01T10:00:00.000Z", usualMinutes },
  });

  it("says the usual minutes left, rounded to whole minutes", () => {
    expect(timeLeftWords(working("filling"), START + 2.4 * MIN)).toBe("About 4 minutes left");
  });

  it("says about a minute in the last minute and a half", () => {
    expect(timeLeftWords(working("sending", 2), START + MIN)).toBe("About a minute left");
  });

  it("says it is taking longer once the usual time has passed", () => {
    expect(timeLeftWords(working("tailoring"), START + 9 * MIN)).toBe(TAKING_LONGER);
  });

  it("says nothing for a step that began over 6 hours ago, mostly waiting", () => {
    expect(timeLeftWords(working("tailoring"), START + 7 * 60 * MIN)).toBe(null);
  });

  it("counts a start a little ahead of this browser's clock as just now", () => {
    expect(timeLeftWords(working("filling"), START - MIN)).toBe("About 6 minutes left");
  });

  it("says nothing without an estimate, for a still step, or for a time it can't read", () => {
    expect([
      timeLeftWords(at("filling"), START),
      timeLeftWords({ ...working("waiting") }, START),
      timeLeftWords(
        { step: "filling", needs: null, estimate: { startedAt: "soon", usualMinutes: 6 } },
        START,
      ),
      timeLeftWords(null, START),
    ]).toEqual([null, null, null, null]);
  });
});

describe("a job Paul applies to himself (NS-393)", () => {
  const needs = { apply_by_hand: 1 };
  const POSTING = "https://www.google.com/about/careers/applications/jobs/results/1-engineer/";

  it("says to apply on the job site and links to the saved answers", () => {
    expect([progressLine(at("needs_you", needs)), needsLinks(needs), fallbackLink(needs)]).toEqual([
      "This job site needs you to sign in, so you apply there yourself.",
      [{ href: "/settings/answers", label: "See your saved answers" }],
      null,
    ]);
  });

  it("links to the job site's own page", () => {
    expect(applyByHandLink(needs, POSTING)).toEqual({
      href: POSTING,
      label: "Apply on the job site",
    });
  });

  it("gives no link for a page that isn't https, or without the stop", () => {
    expect(applyByHandLink(needs, "http://apply.deloitte.com/x")).toBeNull();
    expect(applyByHandLink(needs, "javascript:alert(1)")).toBeNull();
    expect(applyByHandLink(needs, null)).toBeNull();
    expect(applyByHandLink({ no_form: 1 }, POSTING)).toBeNull();
  });
});

describe("a job site's account stops (NS-322)", () => {
  it("says Northstar won't use an account there and links to Job site accounts", () => {
    const needs = { account_needs_you: 1 };
    expect([progressLine(at("needs_you", needs)), needsLinks(needs)]).toEqual([
      "Northstar won't use an account on this job site for you, so you apply there yourself.",
      [{ href: "/settings/accounts", label: "See your job site accounts" }],
    ]);
  });

  it("says Northstar can't fill a Workday-style form yet", () => {
    expect(progressLine(at("needs_you", { account_wall_not_ready: 1 }))).toBe(
      "Northstar can't fill this job site's form yet, so you apply there yourself.",
    );
  });
});

// Robustness pass 2026-12-10 (#794): a way out of a stop on form questions.
describe("applying yourself after a question stop", () => {
  const POSTING = "https://boards.greenhouse.io/initech/jobs/101";

  it("offers it only for a question Northstar can't fix now", () => {
    expect([
      stoppedOnQuestions({ too_long: 1 }),
      stoppedOnQuestions({ not_a_choice: 2, no_setting: 1 }),
      stoppedOnQuestions({ missing_slot: 1 }),
      stoppedOnQuestions({ unsafe_company: 1 }),
      // A saved or typed answer can still clear these: Northstar finishes them.
      stoppedOnQuestions({ no_bank_answer: 1, not_matched: 1, no_setting: 1 }),
      stoppedOnQuestions({ apply_by_hand: 1 }),
      stoppedOnQuestions({ no_contact: 1 }),
      stoppedOnQuestions(null),
    ]).toEqual([true, true, true, true, false, false, false, false]);
  });

  it("links to the job's own posting, only when it is https", () => {
    expect([
      applyYourselfLink({ too_long: 1 }, POSTING),
      applyYourselfLink({ too_long: 1 }, "http://boards.greenhouse.io/initech/jobs/101"),
      applyYourselfLink({ too_long: 1 }, null),
      applyYourselfLink({ no_contact: 1 }, POSTING),
    ]).toEqual([{ href: POSTING, label: "Open the job posting" }, null, null, null]);
  });

  it("says plainly that Paul can send it himself, and to say so at once", () => {
    expect(APPLY_YOURSELF_HINT).toBe(
      "If Northstar can't answer these questions, you can send it yourself. Press I applied as soon as you do, so Northstar doesn't prepare it again.",
    );
  });
});
