import type { JobFormQuestion, PackageInputs } from "@northstar/db";
import type { GenericField } from "@northstar/domain";
import type { CoverLetterDraft, CoverLetterRequest, CoverLetterResult } from "@northstar/profile";
import { describe, expect, it } from "vitest";
import { draftLetterForApplication, letterWanted } from "./cover-letter.js";
import { pageQuestions } from "./generic-form-store.js";

// A cover letter drafted when Paul has none of his own (NS-390 slice 3). Synthetic inputs, a
// synthetic person and a fake drafter: no model is called.

const field = (over: Partial<JobFormQuestion>): JobFormQuestion => ({
  fieldName: "question_1",
  label: "A question",
  required: false,
  kind: "text",
  choices: null,
  group: 0,
  ...over,
});

// A form that requires a cover letter, with its upload and paste-in alternative.
const REQUIRED_LETTER = [
  field({
    fieldName: "cover_letter",
    label: "Cover Letter",
    kind: "file",
    required: true,
    group: 9,
  }),
  field({
    fieldName: "cover_letter_text",
    label: "Cover Letter",
    kind: "textarea",
    required: true,
    group: 9,
  }),
];

const inputs = (over: Partial<PackageInputs> = {}): PackageInputs => ({
  application: { id: "6f1a2b3c-4d5e-4f60-8a7b-9c0d1e2f3a4b", status: "queued", jobId: "j" },
  companyName: "Globex",
  // No files Paul added for other uploads (#794 item 11).
  extraFiles: new Map(),
  // ADR-0050's inputs: no letter of Paul's own, and no score band yet.
  coverLetterIsPauls: false,
  fitBand: null,
  sources: [
    {
      ats: "greenhouse",
      url: "https://boards.greenhouse.io/globex/jobs/4012345",
      postingId: "4012345",
    },
  ],
  address: null,
  contact: { firstName: "Sam", lastName: "Rivera", email: "sam@example.com", phone: null },
  resume: { version: 1, pdfSha256: "a".repeat(64) },
  resumeRefused: false,
  coverLetterSha256: null,
  school: null,
  settings: [],
  bank: [],
  fieldAnswers: [],
  form: { ats: "greenhouse", sha256: "f".repeat(64), questions: REQUIRED_LETTER },
  fit: 80,
  formSeenBefore: false,
  ...over,
});

const BODY: CoverLetterDraft = {
  paragraphs: [
    {
      sentences: [
        {
          text: "I wrote the on-call runbook.",
          cites: [{ id: "a1", quote: "Wrote the on-call runbook." }],
        },
      ],
    },
  ],
  followUps: [],
};

// The drafter's ports, recording what reached them.
function ports(over: { inputs?: PackageInputs | null; result?: CoverLetterResult } = {}) {
  const asked: CoverLetterRequest[] = [];
  const saved: { letterText: string; promptVersion: string; pdf: Uint8Array }[] = [];
  return {
    asked,
    saved,
    ports: {
      inputs: async () => (over.inputs === undefined ? inputs() : over.inputs),
      target: async () => ({ title: "Backend Engineer", requirements: ["Run services on call"] }),
      evidence: async () => ({ items: [], voiceGuide: "", avoid: [] }),
      draft: async (request: CoverLetterRequest): Promise<CoverLetterResult> => {
        asked.push(request);
        return (
          over.result ?? {
            kind: "drafted",
            draft: BODY,
            evidence: ["a1"],
            record: {} as never,
          }
        );
      },
      save: async (letter: { letterText: string; promptVersion: string; pdf: Uint8Array }) => {
        saved.push(letter);
        return { saved: true, sha256: "b".repeat(64) };
      },
    },
  };
}

describe("letterWanted", () => {
  it("wants a letter for a form that requires its upload when Paul has none", () => {
    expect(letterWanted(inputs())).toBe(true);
  });

  it("wants none once a letter is there, his own or a drafted one", () => {
    expect(letterWanted(inputs({ coverLetterSha256: "c".repeat(64) }))).toBe(false);
  });

  it("wants none for an optional cover letter or a form with only a paste-in box", () => {
    const optional = REQUIRED_LETTER.map((q) => ({ ...q, required: false }));
    const pasteOnly = REQUIRED_LETTER.filter((q) => q.kind !== "file");
    expect([
      letterWanted(
        inputs({ form: { ats: "greenhouse", sha256: "f".repeat(64), questions: optional } }),
      ),
      letterWanted(
        inputs({ form: { ats: "greenhouse", sha256: "f".repeat(64), questions: pasteOnly } }),
      ),
    ]).toEqual([false, false]);
  });

  it("wants none while the package couldn't go out anyway, or once it left the queue", () => {
    expect([
      letterWanted(inputs({ contact: null })),
      letterWanted(inputs({ resume: null })),
      letterWanted(inputs({ sources: [] })),
      letterWanted(inputs({ application: { id: "x", status: "awaiting_approval", jobId: "j" } })),
      letterWanted(null),
    ]).toEqual([false, false, false, false, false]);
  });
});

// A general filler job (#816): a career site's page, read and kept by its producer (#923).
const gfield = (over: Partial<GenericField> & Pick<GenericField, "locator">): GenericField => ({
  kind: "text",
  required: true,
  label: null,
  options: [],
  maxLength: null,
  ...over,
});
const CAREER_FIELDS = [
  gfield({ locator: "first_name", label: "First name" }),
  gfield({ locator: "resume", kind: "file", label: "Resume" }),
  gfield({ locator: "cover", kind: "file", label: "Cover letter" }),
];
const careerInputs = (fields: GenericField[] = CAREER_FIELDS, over: Partial<PackageInputs> = {}) =>
  inputs({
    sources: [{ ats: null, url: "https://careers.example.com/jobs/12", postingId: null }],
    form: {
      ats: "generic",
      sha256: "e".repeat(64),
      questions: pageQuestions({ fields }),
    },
    ...over,
  });

describe("letterWanted on a general filler page", () => {
  it("wants a letter for a stored page that requires a cover letter upload", () => {
    expect(letterWanted(careerInputs())).toBe(true);
  });

  it("wants none for an optional upload, a text box or a box that also names the resume", () => {
    const optional = CAREER_FIELDS.map((f) =>
      f.locator === "cover" ? { ...f, required: false } : f,
    );
    const textBox = CAREER_FIELDS.map((f) =>
      f.locator === "cover" ? { ...f, kind: "textarea" as const } : f,
    );
    const both = CAREER_FIELDS.map((f) =>
      f.locator === "cover" ? { ...f, label: "Resume and cover letter" } : f,
    );
    expect([optional, textBox, both].map((f) => letterWanted(careerInputs(f)))).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("wants none for a label the map refuses: negated or disguised", () => {
    const relabel = (label: string) =>
      CAREER_FIELDS.map((f) => (f.locator === "cover" ? { ...f, label } : f));
    expect([
      letterWanted(careerInputs(relabel("Cover letter (do not include salary)"))),
      // A Cyrillic "е" in "letter" hides what the box asks for.
      letterWanted(careerInputs(relabel("Cover lettеr"))),
    ]).toEqual([false, false]);
  });

  it("wants none for two cover letter boxes, which the package can't fill both of", () => {
    const two = [
      ...CAREER_FIELDS,
      gfield({ locator: "cover2", kind: "file", label: "Cover letter" }),
    ];
    expect(letterWanted(careerInputs(two))).toBe(false);
  });

  it("wants none once a letter is there, or while the package couldn't go out anyway", () => {
    expect([
      letterWanted(careerInputs(CAREER_FIELDS, { coverLetterSha256: "c".repeat(64) })),
      letterWanted(careerInputs(CAREER_FIELDS, { contact: null })),
      letterWanted(careerInputs(CAREER_FIELDS, { resume: null })),
      // No career-site page the general filler would open.
      letterWanted(careerInputs(CAREER_FIELDS, { sources: [] })),
      letterWanted(
        careerInputs(CAREER_FIELDS, {
          application: { id: "x", status: "awaiting_approval", jobId: "j" },
        }),
      ),
    ]).toEqual([false, false, false, false, false]);
  });

  it("wants none for a stored page that no longer reads as one", () => {
    const broken = careerInputs();
    const form = broken.form;
    if (form === null) throw new Error("no form");
    const questions = form.questions.map((q) => ({ ...q, genericKind: "not_a_kind" }));
    expect(letterWanted({ ...broken, form: { ...form, questions } })).toBe(false);
  });
});

describe("draftLetterForApplication", () => {
  it("drafts from the job's requirements and stores the framed letter as a PDF", async () => {
    const run = ports();
    expect(await draftLetterForApplication(run.ports)).toEqual({ kind: "drafted", saved: true });
    expect(run.asked[0]?.requirements).toEqual(["Run services on call"]);
    expect(run.saved[0]?.promptVersion).toBe("v2");
    expect(run.saved[0]?.letterText).toContain(
      "I am applying for the Backend Engineer role at Globex.",
    );
    expect(run.saved[0]?.letterText).toContain("Sincerely,\nSam Rivera");
    expect(new TextDecoder().decode(run.saved[0]?.pdf.slice(0, 5))).toBe("%PDF-");
  });

  it("asks the model nothing when no letter is wanted", async () => {
    const run = ports({ inputs: inputs({ coverLetterSha256: "c".repeat(64) }) });
    expect(await draftLetterForApplication(run.ports)).toEqual({ kind: "not_needed" });
    expect(run.asked).toEqual([]);
  });

  it("stores nothing and says why when the draft needs Paul", async () => {
    const run = ports({
      result: { kind: "needs_human", reason: "provenance", failures: [], record: null },
    });
    expect(await draftLetterForApplication(run.ports)).toEqual({
      kind: "needs_human",
      reason: "provenance",
    });
    expect(run.saved).toEqual([]);
  });

  it("says a drafted letter couldn't be stored, never throwing", async () => {
    const run = ports();
    run.ports.save = async () => {
      throw new Error("db down");
    };
    expect(await draftLetterForApplication(run.ports)).toEqual({ kind: "save_failed" });
  });
});
