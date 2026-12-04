import { describe, expect, it } from "vitest";
import { ApplicationsBody, tableRows } from "./pipeline";
import {
  APPLY_YOURSELF,
  cardStep,
  journeySteps,
  NO_LINK_LINE,
  NOTHING_WORKING,
  needsActions,
  needsLinks,
  needsWords,
  progressLine,
  SOMETHING_ELSE,
  stepLabel,
  WORKING_MAX,
  workingNow,
} from "./progress";

// Live progress in words (NS-318 slice 2b-2): codes from the API, words here.
const at = (step: string, needs: Record<string, number> | null = null) => ({ step, needs });

describe("stepLabel", () => {
  it("names each step in a few words", () => {
    expect(["tailoring", "filling", "waiting", "your_hands"].map((s) => stepLabel(at(s)))).toEqual([
      "Tailoring your resume",
      "Filling in the form",
      "Waiting for your OK",
      "Needs your hands",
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
    ).toEqual(["add your phone number", "fill in this job's form yourself", "answer 3 questions"]);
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

describe("needsActions (NS-339)", () => {
  const SITE = "https://boards.example.com/acme/jobs/1";
  const one = (code: string, link: string | null = SITE) =>
    needsActions({ [code]: 1 }, "app-1", link);
  const site = { href: SITE, label: APPLY_YOURSELF, external: true };

  // Every reason code the API passes on, with its sentence and where its button goes.
  it.each([
    ["no_contact", "Northstar needs your name and email for the form.", "/settings/contact"],
    ["no_phone", "The form asks for a phone number, and none is saved.", "/settings/contact"],
    ["no_resume_file", "Northstar needs your resume to send with it.", "/settings/resume"],
    [
      "no_setting",
      "The form asks a common question you haven't answered yet.",
      "/settings/answers",
    ],
    [
      "no_qualifier",
      "The form asks a common question you haven't answered yet.",
      "/settings/answers",
    ],
    [
      "form_mismatch",
      "The form asks a common question you haven't answered yet.",
      "/settings/answers",
    ],
    ["no_bank_answer", "The form asks 1 question with no saved answer.", "/pipeline/app-1/answers"],
    ["no_ats_source", "Northstar can't fill in this job site's form yet.", SITE],
    ["no_form", "Northstar can't fill in this job site's form yet.", SITE],
    ["unmapped_required", "The form has a box Northstar can't fill in.", SITE],
    ["not_matched", "The form asks a question only you can answer on the job site.", SITE],
    ["too_long", "The form asks a question only you can answer on the job site.", SITE],
    ["missing_slot", "The form asks a question only you can answer on the job site.", SITE],
    ["unsafe_company", "The form asks a question only you can answer on the job site.", SITE],
    ["not_a_choice", "The form asks a question only you can answer on the job site.", SITE],
    ["file_upload", "The form asks for a file Northstar can't add.", SITE],
    ["cover_letter", "The form asks for a cover letter.", SITE],
  ])("%s says what it needs and where to give it", (code, sentence, href) => {
    const [action] = one(code);
    expect([action?.sentence, action?.link?.href]).toEqual([sentence, href]);
  });

  it("says a round whose inputs changed goes again by itself, with no button", () => {
    expect(one("inputs_changed")).toEqual([
      {
        sentence: "Something changed while Northstar was working. It will try again by itself.",
        link: null,
      },
    ]);
  });

  it("gives an unknown code a sentence and a link to Status, never the code", () => {
    expect(needsActions({ brand_new: 2 }, "app-1", SITE)).toEqual([
      {
        sentence: SOMETHING_ELSE,
        link: { href: "/health", label: "See what needs a look", external: false },
      },
    ]);
  });

  it("gives a stop with no details the same way forward", () => {
    expect(needsActions(null, "app-1", null)[0]?.link?.href).toBe("/health");
  });

  it("puts one job-site button on the last job-site sentence", () => {
    expect(needsActions({ no_form: 1, file_upload: 1, cover_letter: 1 }, "app-1", SITE)).toEqual([
      { sentence: "Northstar can't fill in this job site's form yet.", link: null },
      { sentence: "The form asks for a file Northstar can't add.", link: null },
      { sentence: "The form asks for a cover letter.", link: site },
    ]);
  });

  it("without a job link still says where to apply, with no broken button", () => {
    expect(one("no_form", null)).toEqual([
      { sentence: `Northstar can't fill in this job site's form yet. ${NO_LINK_LINE}`, link: null },
    ]);
  });

  it("counts the questions with no saved answer", () => {
    expect(needsActions({ no_bank_answer: 3 }, "app-1", SITE)[0]?.sentence).toBe(
      "The form asks 3 questions with no saved answer.",
    );
  });

  it("lists Northstar's own pages before the job site", () => {
    expect(
      needsActions({ no_form: 1, no_phone: 1 }, "app-1", SITE).map((a) => a.link?.href),
    ).toEqual(["/settings/contact", SITE]);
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
      label: "Needs your hands",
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

describe("workingNow", () => {
  const app = (id: string, step: string, updatedAt: string) => ({
    applicationId: id,
    updatedAt,
    progress: at(step),
    title: `Job ${id}`,
  });

  it("lists only what Northstar is moving, newest change first", () => {
    expect(
      workingNow([
        app("a", "tailoring", "2026-12-03T10:00:00Z"),
        app("b", "waiting", "2026-12-03T11:00:00Z"),
        app("c", "sending", "2026-12-03T12:00:00Z"),
        app("d", "filling", "2026-12-03T09:00:00Z"),
      ]).map((w) => [w.applicationId, w.label]),
    ).toEqual([
      ["c", "Sending"],
      ["a", "Tailoring your resume"],
      ["d", "Filling in the form"],
    ]);
  });

  it("shows at most a handful", () => {
    const many = Array.from({ length: 8 }, (_, i) =>
      app(`${i}`, "tailoring", `2026-12-03T0${i}:00:00Z`),
    );
    expect(workingNow(many).length).toBe(WORKING_MAX);
  });

  it("leaves out an application whose progress couldn't be read", () => {
    expect(
      workingNow([{ ...app("a", "tailoring", "2026-12-03T10:00:00Z"), progress: null }]),
    ).toEqual([]);
  });

  it("has a plain line for when nothing is moving", () => {
    expect(NOTHING_WORKING).toBe("Northstar isn't working on an application right now.");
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
