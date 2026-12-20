import { createHash } from "node:crypto";
import type { SaveTailoredInput, TailorInput } from "@northstar/db";
import { type CallRecord, HeldBack } from "@northstar/llm";
import { Document, Packer, Paragraph, TextRun } from "docx";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { pdfToText, resumeBytesToText } from "../text.js";
import { renderResumePdf } from "./pdf.js";
import { skillSha256, type TailorRunDeps, tailorForJob } from "./run.js";
import { tailorResume } from "./tailor.js";
import { sampleJob, sampleMaster } from "./test/master.js";
import type { TailoredResume } from "./types.js";

// Pass-through spy on the PDF renderer, so a test can see which resume the scored PDF came from.
vi.mock("./pdf.js", async (importOriginal) => {
  const original = await importOriginal<typeof import("./pdf.js")>();
  return { ...original, renderResumePdf: vi.fn(original.renderResumePdf) };
});

// Tailoring a stored job end to end (NS-146). Fakes for the database; the sample master and job.

const JOB_ID = "00000000-0000-4000-8000-000000000001";

function fake(read: Awaited<ReturnType<TailorRunDeps["readInput"]>> | null = null) {
  const saved: Omit<SaveTailoredInput, "candidateId">[] = [];
  const deps: TailorRunDeps = {
    readInput: async () =>
      read ?? {
        ok: true,
        value: {
          profileSourceId: "source-1",
          master: sampleMaster(),
          job: { id: JOB_ID, ...sampleJob() },
        },
      },
    save: async (input) => {
      saved.push(input);
      return { version: saved.length, saved: true };
    },
  };
  return { deps, saved };
}

describe("original file only", () => {
  const title = "Clinic Manager";
  const quote = "- Managed scheduling for 4 clinics.";
  const input: TailorInput = {
    originalOnly: true,
    profileSourceId: "source-1",
    master: {
      roles: [],
      atoms: [{ id: "one", roleId: null, what: "Managed scheduling", how: [], sourceQuote: quote }],
      skills: ["scheduling"],
      education: [],
    },
    job: { id: JOB_ID, title, requirements: ["Scheduling", "Billing"], niceToHaves: [] },
  };

  async function file(format: "pdf" | "docx") {
    if (format === "docx") {
      const doc = new Document({
        sections: [
          {
            children: [
              new Paragraph({ children: [new TextRun({ text: title, bold: true })] }),
              new Paragraph(quote),
            ],
          },
        ],
      });
      return new Uint8Array(await Packer.toBuffer(doc));
    }
    const doc = await PDFDocument.create();
    doc.addPage([500, 300]).drawText(title, { x: 100, y: 80 });
    doc.addPage([400, 600]).drawText(quote, { x: 40, y: 120, size: 11 });
    return doc.save();
  }

  it.each(["pdf", "docx"] as const)(
    "saves the unchanged %s without fitting or rewording",
    async (format) => {
      const bytes = await file(format);
      const expected = bytes.slice();
      const text = await resumeBytesToText(`resume.${format}`, bytes);
      const originalTextSha256 = createHash("sha256").update(text).digest("hex");
      const { deps, saved } = fake({
        ok: true,
        value: { ...input, original: { bytes, format }, originalTextSha256 },
      });
      const unexpected = vi.fn(async (): Promise<never> => {
        throw new Error("unexpected tailoring");
      });
      vi.mocked(renderResumePdf).mockClear();
      const run = await tailorForJob(
        {
          ...deps,
          reword: unexpected,
          readLatest: unexpected,
          readThesis: unexpected,
          readChoices: unexpected,
          readWork: unexpected,
          readContact: unexpected,
        },
        JOB_ID,
        [],
      );
      expect(unexpected).not.toHaveBeenCalled();
      expect(renderResumePdf).not.toHaveBeenCalled();
      expect(run).toMatchObject({
        kind: "tailored",
        reword: "not_asked",
        pages: format === "pdf" ? 2 : 0,
        diff: { atoms: [{ atomId: "one", status: "kept", reworded: false }] },
        score: { title: "exact", keywords: { covered: 1, total: 2 }, ats: { pass: true } },
      });
      expect(saved).toHaveLength(1);
      expect(saved[0]).toMatchObject({
        format,
        resume: { layout: "original", summary: [], notClaimed: [] },
        summary: { lines: 1, addedSkills: 0, droppedSkills: 0, valid: true },
      });
      expect(saved[0]?.pdf).toEqual(expected);
    },
  );

  it("counts a requirement the upload's own line names in its score (NS-589)", async () => {
    // The same upload, its one line naming Billing, a job word that is no listed skill.
    const billing = "- Managed scheduling and Billing for 4 clinics.";
    const doc = new Document({
      sections: [
        {
          children: [
            new Paragraph({ children: [new TextRun({ text: title, bold: true })] }),
            new Paragraph(billing),
          ],
        },
      ],
    });
    const bytes = new Uint8Array(await Packer.toBuffer(doc));
    const text = await resumeBytesToText("resume.docx", bytes);
    const atoms = [
      { id: "one", roleId: null, what: "Managed scheduling", how: [], sourceQuote: billing },
    ];
    const { deps } = fake({
      ok: true,
      value: {
        ...input,
        master: { ...input.master, atoms },
        original: { bytes, format: "docx" },
        originalTextSha256: createHash("sha256").update(text).digest("hex"),
      },
    });
    expect(await tailorForJob(deps, JOB_ID, [])).toMatchObject({
      kind: "tailored",
      score: { keywords: { covered: 2, total: 2 } },
    });
  });

  it("never substitutes a generated page for a missing upload", async () => {
    const { deps, saved } = fake({ ok: true, value: input });
    expect(await tailorForJob(deps, JOB_ID, [])).toEqual({ kind: "refused", reason: "NoProfile" });
    expect(saved).toEqual([]);
  });

  it("rejects skill edits and refuses an attachment that no longer matches the import", async () => {
    const { deps, saved } = fake({
      ok: true,
      value: {
        ...input,
        original: { bytes: await file("docx"), format: "docx" },
        originalTextSha256: "0".repeat(64),
      },
    });
    deps.refused = vi.fn(async () => {});
    expect(await tailorForJob(deps, JOB_ID, ["Billing"])).toEqual({
      kind: "bad_toggle",
      names: ["Billing"],
    });
    expect(await tailorForJob(deps, JOB_ID, [])).toMatchObject({ kind: "invalid" });
    expect(deps.refused).toHaveBeenCalledOnce();
    expect(saved).toEqual([]);
  });
});

describe("tailorForJob", () => {
  it("tailors, validates, scores and saves a one-page resume", async () => {
    const { deps, saved } = fake();
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.pages, run.validation.ok, run.version, saved.length, saved[0]?.jobId]).toEqual([
      1,
      true,
      1,
      1,
      JOB_ID,
    ]);
  });

  it("saves the supported approved thesis verbatim as the one-page resume's summary", async () => {
    const { deps, saved } = fake();
    const thesis = {
      text: "Engineer who made payment retries idempotent in Go.",
      atomIds: ["atom-1"],
    };
    deps.readThesis = async () => thesis;
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    const text = await pdfToText(saved[0]?.pdf ?? new Uint8Array());
    expect(saved[0]?.resume).toMatchObject({ summary: [thesis] });
    expect([run.resume.summary, run.pages, run.validation.ok, text.includes(thesis.text)]).toEqual([
      [thesis],
      1,
      true,
      true,
    ]);
  });

  it.each([
    ["cites a superseded atom", { text: "Software engineer.", atomIds: ["superseded-atom"] }],
    ["names an unsupported employer", { text: "Engineer at Elsewhere.", atomIds: ["atom-1"] }],
    ["fails resume number provenance", { text: "Engineer with 1 year.", atomIds: ["atom-1"] }],
  ])("keeps the ordinary resume when the thesis %s", async (_why, thesis) => {
    const { deps } = fake();
    deps.readThesis = async () => thesis;
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.resume.summary, run.validation.ok, run.pages]).toEqual([[], true, 1]);
  });

  it("fits without the approved thesis when the page with it overflows its budget", async () => {
    const { deps } = fake();
    deps.readThesis = async () => ({
      text: "Engineer who made payment retries idempotent in Go.",
      atomIds: ["atom-1"],
    });
    const actual = await vi.importActual<typeof import("./pdf.js")>("./pdf.js");
    const overflow: typeof renderResumePdf = async (resume, master) => {
      expect(resume.summary).toHaveLength(1);
      return { ...(await actual.renderResumePdf(resume, master)), pages: 2 };
    };
    // The fitter renders only the page it returns (NS-482), so one overflowing render is the
    // thesis page's; the second fit, without the thesis, renders for real.
    vi.mocked(renderResumePdf).mockImplementationOnce(overflow);
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.resume.summary, run.pages]).toEqual([[], 1]);
  });

  it("turns an added skill off before scoring and saving", async () => {
    const { deps, saved } = fake();
    const run = await tailorForJob(deps, JOB_ID, ["terraform"]);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([
      run.resume.skills.some((s) => s.name === "Terraform"),
      run.diff.skills.find((s) => s.name === "Terraform")?.status,
      saved[0]?.droppedSkills,
      saved[0]?.summary.droppedSkills,
    ]).toEqual([false, undefined, ["terraform"], 1]);
  });

  it("leaves off an added skill Paul chose in the app, matched by its name's hash (NS-413)", async () => {
    const { deps, saved } = fake();
    deps.readChoices = async () => ({
      keep: [],
      leaveOut: [],
      dropSkillSha256: [skillSha256("TERRAFORM")],
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([
      run.resume.skills.some((s) => s.name === "Terraform"),
      saved[0]?.droppedSkills,
    ]).toEqual([false, ["Terraform"]]);
  });

  it("leaves out a line Paul chose and ignores ids of lines this import doesn't hold (NS-413)", async () => {
    const { deps } = fake();
    deps.readChoices = async () => ({
      keep: ["atom-from-an-older-import"],
      leaveOut: ["atom-1", "another-old-atom"],
      dropSkillSha256: [skillSha256("a skill this job doesn't add")],
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([
      run.resume.sections.flatMap((s) => s.lines.flatMap((l) => l.atomIds)).includes("atom-1"),
      run.resume.skills.some((s) => s.name === "Terraform"),
    ]).toEqual([false, true]);
  });

  it("scores the PDF rendered after the toggles, not the one before", async () => {
    const { deps } = fake();
    const render = vi.mocked(renderResumePdf);
    render.mockClear();
    await tailorForJob(deps, JOB_ID, ["Terraform"]);
    const last = render.mock.calls.at(-1)?.[0];
    expect(last?.skills.some((s) => s.name === "Terraform")).toBe(false);
  });

  it("saves the PDF it scored, the one rendered after the toggles (NS-227)", async () => {
    const { deps, saved } = fake();
    const render = vi.mocked(renderResumePdf);
    render.mockClear();
    await tailorForJob(deps, JOB_ID, ["Terraform"]);
    const last = await render.mock.results.at(-1)?.value;
    expect([saved[0]?.pdf === last?.bytes, saved[0]?.pdf.byteLength ?? 0]).toEqual([
      true,
      last?.bytes.byteLength,
    ]);
  });

  it("does not save a generated page with a lone start month for a past job", async () => {
    const master = sampleMaster();
    for (const role of master.roles) role.isCurrent = false;
    const { deps, saved } = fake({
      ok: true,
      value: { profileSourceId: "source-1", master, job: { ...sampleJob(), id: JOB_ID } },
    });
    expect((await tailorForJob(deps, JOB_ID, [])).kind).toBe("invalid");
    expect(saved).toHaveLength(0);
  });

  it("refuses a role that contradicts saved employment facts", async () => {
    const { deps, saved } = fake();
    deps.readFacts = async () => [
      {
        employer: "Example Payments",
        title: "Other position",
        startDate: "2021-03",
        endDate: null,
        current: true,
      },
    ];
    const result = await tailorForJob(deps, JOB_ID, []);
    expect(result).toMatchObject({
      kind: "invalid",
      failures: expect.arrayContaining([expect.objectContaining({ item: "employment" })]),
    });
    expect(saved).toHaveLength(0);
  });

  it("saves a PDF that starts with Paul's stored name and email (NS-333)", async () => {
    const { deps, saved } = fake();
    deps.readContact = async () => ({
      firstName: "Test",
      lastName: "Person",
      email: "test@example.com",
      phone: null,
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    const text = await pdfToText(saved[0]?.pdf ?? new Uint8Array());
    const lines = text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "");
    expect([run.kind === "tailored" && run.score.ats.pass, lines.slice(0, 2)]).toEqual([
      true,
      ["Test Person", "test@example.com"],
    ]);
  });

  it("hashes the contact block into the save, so a new email stores a new PDF (NS-333)", async () => {
    const { deps, saved } = fake();
    let email = "test@example.com";
    deps.readContact = async () => ({ firstName: "Test", lastName: "Person", email, phone: null });
    await tailorForJob(deps, JOB_ID, []);
    email = "new@example.com";
    await tailorForJob(deps, JOB_ID, []);
    const second = await pdfToText(saved[1]?.pdf ?? new Uint8Array());
    expect([
      saved.map((s) => s.contactSha256?.length),
      saved[0]?.contactSha256 === saved[1]?.contactSha256,
      second.includes("new@example.com"),
    ]).toEqual([[64, 64], false, true]);
  });

  it("passes no contact hash when Paul has no stored contact", async () => {
    const { deps, saved } = fake();
    await tailorForJob(deps, JOB_ID, []);
    expect("contactSha256" in (saved[0] ?? {})).toBe(false);
  });

  it("counts a skill dropped twice in different case once", async () => {
    const { deps, saved } = fake();
    await tailorForJob(deps, JOB_ID, ["Terraform", "terraform"]);
    expect([saved[0]?.droppedSkills, saved[0]?.summary.droppedSkills]).toEqual([["Terraform"], 1]);
  });

  it("refuses to turn off a skill the master lists, and saves nothing", async () => {
    const { deps, saved } = fake();
    expect([await tailorForJob(deps, JOB_ID, ["Postgres"]), saved]).toEqual([
      { kind: "bad_toggle", names: ["Postgres"] },
      [],
    ]);
  });

  it("refuses a resume that fails its own check and saves nothing (NS-374 R10)", async () => {
    const master = sampleMaster();
    // An atom whose quote uses another script's digit: the tailor copies the line verbatim,
    // so the page fails its own check ("uses digits other than 0-9").
    const atoms = master.atoms.map((a, i) =>
      i === 0 ? { ...a, sourceQuote: `${a.sourceQuote} \u0663` } : a,
    );
    const { deps, saved } = fake({
      ok: true,
      value: {
        profileSourceId: "source-1",
        master: { ...master, atoms },
        job: { id: JOB_ID, ...sampleJob() },
      },
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    expect([run.kind, run.kind === "invalid" && run.failures.length > 0, saved.length]).toEqual([
      "invalid",
      true,
      0,
    ]);
  });

  it('refuses a page whose PDF would print a name its font can\'t show as "?" (NS-424)', async () => {
    const { deps, saved } = fake();
    const refusals: number[] = [];
    deps.refused = async (r) => {
      refusals.push(r.failures);
    };
    deps.readContact = async () => ({
      firstName: "Łukasz",
      lastName: "王",
      email: "lukasz@example.com",
      phone: null,
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    expect([run.kind === "invalid" ? run.failures : run.kind, saved.length, refusals]).toEqual([
      [{ item: "pdf", problem: "1 character the PDF's font can't show would print as \"?\"" }],
      0,
      [1],
    ]);
  });

  it("refuses a page that still takes more pages than its budget (NS-424)", async () => {
    const { deps, saved } = fake();
    const actual = await vi.importActual<typeof import("./pdf.js")>("./pdf.js");
    vi.mocked(renderResumePdf).mockImplementation(async (resume, master) => ({
      ...(await actual.renderResumePdf(resume, master)),
      pages: 2,
    }));
    try {
      const run = await tailorForJob(deps, JOB_ID, []);
      expect([run.kind === "invalid" ? run.failures : run.kind, saved.length]).toEqual([
        [{ item: "pdf", problem: "it takes 2 pages, over the 1-page budget" }],
        0,
      ]);
    } finally {
      vi.mocked(renderResumePdf).mockImplementation(actual.renderResumePdf);
    }
  });

  it("refuses a page whose PDF a reader can't read back (NS-424)", async () => {
    const { deps, saved } = fake();
    const actual = await vi.importActual<typeof import("./pdf.js")>("./pdf.js");
    // A PDF with nothing on its page: the re-parse check gets none of the resume's words back.
    const blank = await actual.renderResumePdf(
      { ...tailorResume(sampleMaster(), sampleJob()), sections: [], skills: [], summary: [] },
      { ...sampleMaster(), roles: [], contact: null },
    );
    vi.mocked(renderResumePdf).mockImplementation(async () => blank);
    try {
      const run = await tailorForJob(deps, JOB_ID, []);
      const problems = run.kind === "invalid" ? run.failures.map((f) => f.problem) : [run.kind];
      expect([
        problems.length,
        problems[0]?.startsWith("a reader gets back only "),
        saved.length,
      ]).toEqual([1, true, 0]);
    } finally {
      vi.mocked(renderResumePdf).mockImplementation(actual.renderResumePdf);
    }
  });

  it("keeps the resume without the thesis when the thesis has a character the font can't show (NS-424)", async () => {
    const { deps, saved } = fake();
    deps.readThesis = async () => ({
      text: "Engineer who made payment retries idempotent in Go \u2192 fast.",
      atomIds: ["atom-1"],
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.resume.summary, saved.length]).toEqual([[], 1]);
  });

  it("records a refused page with its import and failure count only (NS-403)", async () => {
    const master = sampleMaster();
    const atoms = master.atoms.map((a, i) =>
      i === 0 ? { ...a, sourceQuote: `${a.sourceQuote} \u0663` } : a,
    );
    const { deps } = fake({
      ok: true,
      value: {
        profileSourceId: "source-1",
        master: { ...master, atoms },
        job: { id: JOB_ID, ...sampleJob() },
      },
    });
    const refusals: { profileSourceId: string; failures: number; hasPage: boolean }[] = [];
    const run = await tailorForJob(
      {
        ...deps,
        refused: async (r) => {
          refusals.push({
            profileSourceId: r.profileSourceId,
            failures: r.failures,
            hasPage: typeof r.page === "object" && r.page !== null,
          });
        },
      },
      JOB_ID,
      [],
    );
    const count = run.kind === "invalid" ? run.failures.length : -1;
    expect(refusals).toEqual([{ profileSourceId: "source-1", failures: count, hasPage: true }]);
  });

  it("records nothing when the page passes its check (NS-403)", async () => {
    const { deps } = fake();
    let calls = 0;
    await tailorForJob(
      {
        ...deps,
        refused: async () => {
          calls += 1;
        },
      },
      JOB_ID,
      [],
    );
    expect(calls).toBe(0);
  });

  it("passes on the reader's refusal and saves nothing", async () => {
    const { deps, saved } = fake({ ok: false, error: { kind: "JobNotReady" } });
    expect([await tailorForJob(deps, JOB_ID, []), saved]).toEqual([
      { kind: "refused", reason: "JobNotReady" },
      [],
    ]);
  });

  it("summarizes with counts and flags only", async () => {
    const { deps, saved } = fake();
    await tailorForJob(deps, JOB_ID, []);
    const summary = saved[0]?.summary ?? {};
    const types = Object.fromEntries(Object.entries(summary).map(([k, v]) => [k, typeof v]));
    expect(types).toEqual({
      lines: "number",
      atoms: "number",
      addedSkills: "number",
      droppedSkills: "number",
      notClaimed: "number",
      keywordsCovered: "number",
      keywordsTotal: "number",
      titleMatch: "string",
      atsPass: "boolean",
      valid: "boolean",
      failures: "number",
      workEntries: "number",
      workLines: "number",
    });
  });
});

// The model's rewording (NS-187): a fake reword port standing in for tailorWithModel.
describe("tailorForJob with the model's rewording", () => {
  // A call record as the gateway gives it; tailorForJob never reads it.
  const record = {} as CallRecord;
  const savedLines = (saved: Omit<SaveTailoredInput, "candidateId">[]): string[] =>
    (saved[0]?.resume as TailoredResume | undefined)?.sections.flatMap((s) =>
      s.lines.map((l) => l.text),
    ) ?? [];
  // The deterministic tailor at the budget asked for, one line's words changed as a model might.
  const reworded =
    (change: (text: string) => string): NonNullable<TailorRunDeps["reword"]> =>
    async (master, job, maxLines) => {
      const base = tailorResume(master, job, { maxLines });
      const [first, ...rest] = base.sections;
      if (!first) throw new Error("no section");
      const [line, ...others] = first.lines;
      if (!line) throw new Error("no line");
      return {
        kind: "model",
        resume: {
          ...base,
          sections: [
            { ...first, lines: [{ ...line, text: change(line.text) }, ...others] },
            ...rest,
          ],
        },
        record,
      };
    };

  it("saves the reworded resume when every check holds", async () => {
    const { deps, saved } = fake();
    deps.reword = reworded((t) => t.replace(" in Go and", " with Go and"));
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    const lines = savedLines(saved);
    expect([run.reword, lines.some((l) => l.includes("with Go and"))]).toEqual(["used", true]);
  });

  it("keeps the deterministic resume when the reworded one fails the provenance check", async () => {
    const { deps, saved } = fake();
    deps.reword = reworded((t) => `${t} Saved 999 hours.`);
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    const lines = savedLines(saved);
    expect([run.reword, lines.some((l) => l.includes("999"))]).toEqual(["invalid", false]);
  });

  it("keeps the deterministic resume when the reworded one has a character the font can't show (NS-424)", async () => {
    const { deps, saved } = fake();
    deps.reword = reworded((t) => t.replace(" in Go and", " in Go \u2192 and"));
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    const lines = savedLines(saved);
    expect([run.reword, lines.some((l) => l.includes("\u2192"))]).toEqual(["invalid", false]);
  });

  it("keeps the deterministic resume when the reworded line drops its atom's verb (NS-424)", async () => {
    const { deps, saved } = fake();
    deps.reword = reworded((t) => t.replace("Made payment retries", "Payment retries"));
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    const lines = savedLines(saved);
    expect([run.reword, lines.some((l) => l.startsWith("Payment retries"))]).toEqual([
      "invalid",
      false,
    ]);
  });

  it("keeps the deterministic resume when the model's lines are another selection", async () => {
    const { deps } = fake();
    deps.reword = async (master, job, maxLines) => ({
      kind: "model",
      resume: tailorResume(master, job, { maxLines: Math.max(1, maxLines - 1) }),
      record,
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect(run.reword).toBe("shape");
  });

  it("keeps the deterministic resume and still saves when the model call throws", async () => {
    const { deps, saved } = fake();
    deps.reword = async () => {
      throw new Error("held back");
    };
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, saved.length]).toEqual(["failed", 1]);
  });

  it("passes on why tailorWithModel kept the deterministic resume", async () => {
    const { deps } = fake();
    deps.reword = async (master, job, maxLines) => ({
      kind: "deterministic",
      resume: tailorResume(master, job, { maxLines }),
      reason: "refused",
      failures: [],
      record,
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect(run.reword).toBe("refused");
  });

  it("never asks the model to reword a resume with Paul's own toggles", async () => {
    const { deps } = fake();
    let asked = 0;
    deps.reword = async (...args) => {
      asked++;
      return reworded((t) => t)(...args);
    };
    const run = await tailorForJob(deps, JOB_ID, ["Terraform"]);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, asked]).toEqual(["toggles", 0]);
  });

  it("never asks the model to reword a resume Paul steered in the app (NS-413)", async () => {
    const { deps } = fake();
    let asked = 0;
    deps.reword = async (...args) => {
      asked++;
      return reworded((t) => t)(...args);
    };
    deps.readChoices = async () => ({ keep: ["atom-2"], leaveOut: [], dropSkillSha256: [] });
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, asked]).toEqual(["toggles", 0]);
  });

  it("keeps an approved thesis as the summary over the model's own", async () => {
    const { deps, saved } = fake();
    const thesis = {
      text: "Engineer who made payment retries idempotent in Go.",
      atomIds: ["atom-1"],
    };
    deps.readThesis = async () => thesis;
    deps.reword = async (master, job, maxLines) => ({
      kind: "model",
      resume: {
        ...tailorResume(master, job, { maxLines }),
        summary: [{ text: "Wrote the on-call runbook.", atomIds: ["atom-3"] }],
      },
      record,
    });
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, saved[0]?.resume.summary]).toEqual(["used", [thesis]]);
  });

  it("keeps the deterministic resume when a line adds a claim in words its atoms don't hold", async () => {
    const { deps, saved } = fake();
    deps.reword = reworded((t) => `${t} Holds an active security clearance.`);
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, savedLines(saved).some((l) => l.includes("clearance"))]).toEqual([
      "invalid",
      false,
    ]);
  });

  it("stamps a reworded save with its deterministic base and flags it for the feed", async () => {
    const { deps, saved } = fake();
    deps.reword = reworded((t) => t.replace(" in Go and", " with Go and"));
    await tailorForJob(deps, JOB_ID, []);
    const stamp = saved[0]?.resume.rewordedFrom;
    expect([typeof stamp, String(stamp).length, saved[0]?.summary.reworded]).toEqual([
      "string",
      64,
      true,
    ]);
  });

  it("stamps nothing and flags nothing when the deterministic resume is kept", async () => {
    const { deps, saved } = fake();
    deps.reword = reworded(() => "Holds an active security clearance.");
    await tailorForJob(deps, JOB_ID, []);
    expect([saved[0]?.resume.rewordedFrom, saved[0]?.summary.reworded]).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("reuses the stored rewording of the same page on a rerun, with no model call", async () => {
    const first = fake();
    first.deps.reword = reworded((t) => t.replace(" in Go and", " with Go and"));
    await tailorForJob(first.deps, JOB_ID, []);
    const stored = first.saved[0]?.resume ?? null;
    const again = fake();
    let calls = 0;
    again.deps.reword = async (...args) => {
      calls += 1;
      return reworded((t) => t)(...args);
    };
    again.deps.readLatest = async () => stored;
    const run = await tailorForJob(again.deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, calls, again.saved[0]?.resume]).toEqual(["reused", 0, stored]);
  });

  it("reuses a stored rewording whose not-claimed notes were stored without the posting's lines", async () => {
    const first = fake();
    first.deps.reword = reworded((t) => t.replace(" in Go and", " with Go and"));
    await tailorForJob(first.deps, JOB_ID, []);
    const original = first.saved[0]?.resume;
    if (!original) throw new Error("nothing saved");
    const notes = original.notClaimed as string[];
    // As packages/db stores a provider job's resume (NS-537): one fixed sentence per note.
    const stored = {
      ...original,
      notClaimed: notes.map(() => "not claimed: a requirement from this posting"),
    };
    const again = fake();
    let calls = 0;
    again.deps.reword = async (...args) => {
      calls += 1;
      return reworded((t) => t)(...args);
    };
    again.deps.readLatest = async () => stored;
    const run = await tailorForJob(again.deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([notes.length > 0, run.reword, calls, again.saved[0]?.resume]).toEqual([
      true,
      "reused",
      0,
      original,
    ]);
  });

  it("asks the model again when the stored rewording came from another page", async () => {
    const first = fake();
    first.deps.reword = reworded((t) => t.replace(" in Go and", " with Go and"));
    await tailorForJob(first.deps, JOB_ID, []);
    const stored = { ...(first.saved[0]?.resume ?? {}), rewordedFrom: "0".repeat(64) };
    const again = fake();
    let calls = 0;
    again.deps.reword = async (...args) => {
      calls += 1;
      return reworded((t) => t.replace(" in Go and", " with Go and"))(...args);
    };
    again.deps.readLatest = async () => stored;
    const run = await tailorForJob(again.deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, calls]).toEqual(["used", 1]);
  });

  it("checks a stored rewording again and asks anew when it no longer passes", async () => {
    const first = fake();
    first.deps.reword = reworded((t) => t.replace(" in Go and", " with Go and"));
    await tailorForJob(first.deps, JOB_ID, []);
    const good = first.saved[0]?.resume as TailoredResume & { rewordedFrom: string };
    const [section, ...rest] = good.sections;
    if (!section) throw new Error("no section");
    const [line, ...others] = section.lines;
    if (!line) throw new Error("no line");
    // The same stamp, but a line a stored row could hold that no atom backs.
    const tampered = {
      ...good,
      sections: [
        {
          ...section,
          lines: [{ ...line, text: "Holds an active security clearance." }, ...others],
        },
        ...rest,
      ],
    };
    const again = fake();
    let calls = 0;
    again.deps.reword = async (...args) => {
      calls += 1;
      return reworded((t) => t.replace(" in Go and", " with Go and"))(...args);
    };
    again.deps.readLatest = async () => tampered;
    const run = await tailorForJob(again.deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, calls]).toEqual(["used", 1]);
  });

  it("asks anew when a stored rewording claims a number its atoms don't hold", async () => {
    const first = fake();
    first.deps.reword = reworded((t) => t.replace(" in Go and", " with Go and"));
    await tailorForJob(first.deps, JOB_ID, []);
    const good = first.saved[0]?.resume as TailoredResume & { rewordedFrom: string };
    const [section, ...rest] = good.sections;
    if (!section) throw new Error("no section");
    const [line, ...others] = section.lines;
    if (!line) throw new Error("no line");
    const tampered = {
      ...good,
      sections: [
        { ...section, lines: [{ ...line, text: `${line.text} by 90%` }, ...others] },
        ...rest,
      ],
    };
    const again = fake();
    let calls = 0;
    again.deps.reword = async (...args) => {
      calls += 1;
      return reworded((t) => t.replace(" in Go and", " with Go and"))(...args);
    };
    again.deps.readLatest = async () => tampered;
    const run = await tailorForJob(again.deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, calls]).toEqual(["used", 1]);
  });

  it("asks anew when a stored rewording lists other skills than the page", async () => {
    const first = fake();
    first.deps.reword = reworded((t) => t.replace(" in Go and", " with Go and"));
    await tailorForJob(first.deps, JOB_ID, []);
    const good = first.saved[0]?.resume as TailoredResume & { rewordedFrom: string };
    const tampered = { ...good, skills: good.skills.slice(1) };
    const again = fake();
    let calls = 0;
    again.deps.reword = async (...args) => {
      calls += 1;
      return reworded((t) => t.replace(" in Go and", " with Go and"))(...args);
    };
    again.deps.readLatest = async () => tampered;
    const run = await tailorForJob(again.deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, calls]).toEqual(["used", 1]);
  });

  it("keeps the deterministic resume when the daily count is used up", async () => {
    const { deps, saved } = fake();
    deps.reword = async () => "capped";
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, saved.length, saved[0]?.resume.rewordedFrom]).toEqual([
      "capped",
      1,
      undefined,
    ]);
  });

  it("keeps the deterministic resume and saves it in the same attempt when the call is held back", async () => {
    const { deps, saved } = fake();
    // The pause on Status, the breaker or the spend cap: the gateway throws HeldBack, and the
    // tailor step neither fails nor waits for a retry (NS-187 slice 2's condition).
    deps.reword = async () => {
      throw new HeldBack("kill_switch", "agent:resume-tailor");
    };
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, saved.length, saved[0]?.resume.rewordedFrom]).toEqual([
      "failed",
      1,
      undefined,
    ]);
  });

  it("keeps the deterministic resume when the model takes too long, and saves it", async () => {
    const { deps, saved } = fake();
    deps.reword = () => new Promise<never>(() => {});
    deps.rewordTimeoutMs = 10;
    const run = await tailorForJob(deps, JOB_ID, []);
    if (run.kind !== "tailored") throw new Error(run.kind);
    expect([run.reword, saved.length]).toEqual(["timed_out", 1]);
  });
});
