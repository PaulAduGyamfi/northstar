import { inflateRawSync } from "node:zlib";
import mammoth from "mammoth";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { pdfToText } from "../text.js";
import { renderResumeDocx } from "./docx.js";
import { preSendScoreFromPdf, tailorToPages } from "./fit.js";
import { pageCounter, renderResumePdf } from "./pdf.js";
import { HEADERS, resumeTitle } from "./render.js";
import { tailorResume } from "./tailor.js";
import { redisMaster, sampleJob, sampleMaster } from "./test/master.js";
import type { MasterResume, TailoredResume } from "./types.js";

const master = sampleMaster();
const job = sampleJob();

// A synthetic master too long for one page: 60 invented bullets in one role, each long enough to
// wrap onto a second line.
const LONG = 60;
function longMaster(): MasterResume {
  const m = sampleMaster();
  m.atoms = Array.from({ length: LONG }, (_, i) => ({
    id: `long-${i + 1}`,
    roleId: "role-1",
    what: `Shipped billing feature ${i + 1}`,
    how: ["Go", "Postgres"],
    sourceQuote: `• Shipped billing feature ${i + 1} in Go and Postgres for the payments team, with integration tests, a staged rollout behind a flag, dashboards for its error rate and an on-call runbook.`,
  }));
  return m;
}
const lineCount = (r: TailoredResume) => r.sections.reduce((n, s) => n + s.lines.length, 0);

describe("renderResumePdf", () => {
  it("renders the sample resume to one page that re-parses with every header and 95% of the words", async () => {
    const resume = tailorResume(master, job);
    const pdf = await renderResumePdf(resume, master);
    const score = await preSendScoreFromPdf({ master, job, resume, pdf: pdf.bytes });
    expect([pdf.pages, score.ats.pass, score.ats.missingHeaders]).toEqual([1, true, []]);
    expect(score.ats.recovered).toBeGreaterThanOrEqual(0.95);
  });

  it("covers a requirement a printed line's own text names in the PDF's score (NS-589)", async () => {
    const redisJob = { title: null, requirements: ["Redis"], niceToHaves: [] };
    const resume = tailorResume(redisMaster(), redisJob);
    const pdf = await renderResumePdf(resume, redisMaster());
    const score = await preSendScoreFromPdf({
      master: redisMaster(),
      job: redisJob,
      resume,
      pdf: pdf.bytes,
    });
    expect(score.keywords).toEqual({ covered: 1, total: 1, missing: [] });
  });

  it("prints a name outside Helvetica's set as written and loses nothing (NS-424)", async () => {
    const m = {
      ...master,
      contact: {
        firstName: "Łukasz",
        lastName: "Nowak-Żółć",
        email: "lukasz@example.com",
        phone: null,
      },
    };
    const pdf = await renderResumePdf(tailorResume(m, job), m);
    const text = await pdfToText(pdf.bytes);
    expect([pdf.lost, text.includes("Łukasz Nowak-Żółć")]).toEqual([0, true]);
  });

  it("takes employer, title and dates from the master", async () => {
    const text = await pdfToText((await renderResumePdf(tailorResume(master, job), master)).bytes);
    expect(text).toContain("Senior Software Engineer, Example Payments · Mar 2021 – Present");
  });

  it("replaces a character Helvetica can't encode instead of throwing", async () => {
    const resume = tailorResume(master, job);
    const line = resume.sections[0]?.lines[0];
    if (line) line.text = "Made payment retries idempotent ✓ in Go and Postgres.";
    const text = await pdfToText((await renderResumePdf(resume, master)).bytes);
    expect(text).toContain("idempotent ? in Go");
  });

  it("wraps a long line instead of running off the page", async () => {
    const resume = tailorResume(longMaster(), job, { maxLines: 1 });
    const text = await pdfToText((await renderResumePdf(resume, longMaster())).bytes);
    expect(text).toContain("on-call runbook.");
  });

  it("breaks a word wider than the page so all of it is still read back", async () => {
    const resume = tailorResume(master, job);
    const line = resume.sections[0]?.lines[0];
    const token = "x".repeat(300);
    if (line) line.text = `Made payment retries idempotent ${token} in Go.`;
    const text = await pdfToText((await renderResumePdf(resume, master)).bytes);
    expect(text.replace(/\s/g, "")).toContain(token);
  });

  it("leaves the caller's PDF bytes intact after scoring them", async () => {
    const resume = tailorResume(master, job);
    const pdf = await renderResumePdf(resume, master);
    const before = pdf.bytes.byteLength;
    await preSendScoreFromPdf({ master, job, resume, pdf: pdf.bytes });
    expect([before > 0, pdf.bytes.byteLength]).toEqual([true, before]);
  });
});

describe("the contact block in the files (NS-333)", () => {
  const withContact = (): MasterResume => ({
    ...sampleMaster(),
    contact: { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null },
  });

  it("puts Paul's name and email first in the PDF an ATS reads back", async () => {
    const m = withContact();
    const text = await pdfToText((await renderResumePdf(tailorResume(m, job), m)).bytes);
    const lines = text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l !== "");
    expect(lines.slice(0, 3)).toEqual(["Test Person", "test@example.com", "EXPERIENCE"]);
  });

  it("puts Paul's name and email first in the DOCX", async () => {
    const m = withContact();
    const buffer = await renderResumeDocx(tailorResume(m, job), m);
    const text = (await mammoth.extractRawText({ buffer })).value;
    const lines = text.split("\n").filter((l) => l.trim() !== "");
    expect(lines.slice(0, 3)).toEqual(["Test Person", "test@example.com", "EXPERIENCE"]);
  });

  it("scores the title and keywords without the contact block's words", async () => {
    const m = withContact();
    const resume = tailorResume(m, job);
    const titled = { ...job, title: "Person Test" };
    const plain = { ...m, contact: null };
    const [withIt, without] = await Promise.all([
      preSendScoreFromPdf({
        master: m,
        job: titled,
        resume,
        pdf: (await renderResumePdf(resume, m)).bytes,
      }),
      preSendScoreFromPdf({
        master: plain,
        job: titled,
        resume,
        pdf: (await renderResumePdf(resume, plain)).bytes,
      }),
    ]);
    expect([withIt.title, withIt.keywords, withIt.ats.pass]).toEqual([
      without.title,
      without.keywords,
      true,
    ]);
  });

  it("still fits a long resume on one page with the contact block counted", async () => {
    const long = { ...longMaster(), contact: withContact().contact };
    const fitted = await tailorToPages(long, job);
    const text = await pdfToText(fitted.pdf.bytes);
    expect([fitted.pdf.pages, text.trimStart().startsWith("Test Person")]).toEqual([1, true]);
  });
});

// One file's text from a DOCX (a zip), read by hand: mammoth reads only the body. Enough of the
// zip format for what docx writes: local headers, stored or deflated.
function zipEntry(buffer: Buffer, name: string): string {
  let at = 0;
  while (buffer.readUInt32LE(at) === 0x04034b50) {
    const method = buffer.readUInt16LE(at + 8);
    const size = buffer.readUInt32LE(at + 18);
    const nameLength = buffer.readUInt16LE(at + 26);
    const extra = buffer.readUInt16LE(at + 28);
    const start = at + 30 + nameLength + extra;
    const data = buffer.subarray(start, start + size);
    if (buffer.toString("utf8", at + 30, at + 30 + nameLength) === name)
      return (method === 8 ? inflateRawSync(data) : data).toString("utf8");
    at = start + size;
  }
  throw new Error(`no ${name} in the file`);
}

describe("the file's title (NS-334)", () => {
  const withContact = (): MasterResume => ({
    ...sampleMaster(),
    contact: { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null },
  });

  it("titles a resume with Paul's name and no company or job", () => {
    expect(resumeTitle(withContact())).toBe("Test Person resume");
  });

  it("titles a resume plainly when no contact is stored", () => {
    expect([resumeTitle(master), resumeTitle({ ...master, contact: null })]).toEqual([
      "Resume",
      "Resume",
    ]);
  });

  it("sets the PDF's title and asks viewers to show it in place of the file's name", async () => {
    const m = withContact();
    const pdf = await PDFDocument.load((await renderResumePdf(tailorResume(m, job), m)).bytes);
    const shows = pdf.catalog.getViewerPreferences()?.getDisplayDocTitle();
    expect([pdf.getTitle(), shows]).toEqual(["Test Person resume", true]);
  });

  it("gives every job's PDF the same title, so nothing about one employer reaches another", async () => {
    const m = withContact();
    const other = { ...job, title: "Staff Data Engineer at Globex" };
    const titles = await Promise.all(
      [job, other].map(async (j) =>
        (await PDFDocument.load((await renderResumePdf(tailorResume(m, j), m)).bytes)).getTitle(),
      ),
    );
    expect(titles).toEqual(["Test Person resume", "Test Person resume"]);
  });

  it("sets the same title on the DOCX", async () => {
    const m = withContact();
    const buffer = await renderResumeDocx(tailorResume(m, job), m);
    expect(zipEntry(buffer, "docProps/core.xml")).toContain(
      "<dc:title>Test Person resume</dc:title>",
    );
  });

  it("writes a name with a character XML forbids as ? so the DOCX still opens", async () => {
    const m = { ...withContact() };
    if (m.contact) m.contact = { ...m.contact, firstName: "Te\u0001st" };
    const buffer = await renderResumeDocx(tailorResume(m, job), m);
    expect(zipEntry(buffer, "docProps/core.xml")).toContain(
      "<dc:title>Te?st Person resume</dc:title>",
    );
  });
});

it("orders generated roles by recency and bounds extra skills without editing the source", async () => {
  const m = sampleMaster();
  m.roles.reverse();
  m.skills.push(...Array.from({ length: 35 }, (_, i) => `Extra skill ${i}`));
  const resume = tailorResume(m, job);
  expect(resume.skills).toHaveLength(20);
  expect(m.skills.length).toBeGreaterThan(35);
  const buffer = await renderResumeDocx(resume, m);
  const xml = zipEntry(buffer, "word/document.xml");
  expect(xml.indexOf("Example Payments")).toBeLessThan(xml.indexOf("Sample Logistics"));
  expect(xml).toContain('w:hanging="120"');
});

describe("renderResumeDocx", () => {
  it("replaces a control character XML forbids instead of writing a broken file", async () => {
    const resume = tailorResume(master, job);
    const line = resume.sections[0]?.lines[0];
    if (line) line.text = "Made payment retries\u0001 idempotent in Go and Postgres.";
    const buffer = await renderResumeDocx(resume, master);
    const text = (await mammoth.extractRawText({ buffer })).value;
    expect(text).toContain("- Made payment retries? idempotent in Go and Postgres.");
  });

  it("writes every header and bullet line as plain paragraphs", async () => {
    const resume = tailorResume(master, job);
    const buffer = await renderResumeDocx(resume, master);
    const text = (await mammoth.extractRawText({ buffer })).value;
    const lines = text.split("\n").filter((l) => l.trim() !== "");
    for (const h of HEADERS.filter((h) => h !== "SUMMARY")) expect(lines).toContain(h);
    for (const l of resume.sections.flatMap((s) => s.lines)) expect(lines).toContain(`- ${l.text}`);
  });
});

describe("tailorToPages (TLR-001)", () => {
  it("brings a resume that runs over one page back to one page", async () => {
    const long = longMaster();
    const all = await renderResumePdf(tailorResume(long, job, { maxLines: LONG }), long);
    const fitted = await tailorToPages(long, job);
    expect([all.pages > 1, fitted.pdf.pages]).toEqual([true, 1]);
    expect(lineCount(fitted.resume)).toBeLessThan(
      lineCount(tailorResume(long, job, { maxLines: LONG })),
    );
  });

  it("keeps more lines when two pages are allowed", async () => {
    const long = longMaster();
    const one = await tailorToPages(long, job);
    const two = await tailorToPages(long, job, { maxPages: 2 });
    expect(two.pdf.pages).toBeLessThanOrEqual(2);
    expect(lineCount(two.resume)).toBeGreaterThan(lineCount(one.resume));
  });

  it("counts the same pages as the rendered PDF on each side of a page break (NS-482)", async () => {
    const long = longMaster();
    const pages = await pageCounter(long, tailorResume(long, job, { maxLines: LONG }));
    const counted: number[] = [];
    for (const maxLines of [20, 21, 45, 46]) {
      const resume = tailorResume(long, job, { maxLines });
      counted.push(pages(resume));
      expect([maxLines, pages(resume)]).toEqual([
        maxLines,
        (await renderResumePdf(resume, long)).pages,
      ]);
    }
    // The budgets sit on the fixture's page breaks, so a counter off by a line would show.
    expect(counted).toEqual([1, 2, 2, 3]);
  });

  it("comes back as one line with its rendered page count when even that overflows", async () => {
    const long = longMaster();
    const fitted = await tailorToPages(long, job, { maxPages: 0 });
    expect([lineCount(fitted.resume), fitted.pdf.pages]).toEqual([
      1,
      (await renderResumePdf(tailorResume(long, job, { maxLines: 1 }), long)).pages,
    ]);
  });

  it("keeps every line when the whole resume already fits", async () => {
    const fitted = await tailorToPages(master, job);
    expect(lineCount(fitted.resume)).toBe(master.atoms.length);
  });
});
