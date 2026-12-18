import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { type AttachResult, attachFiles, type FillFile } from "./attach.js";
import { deadProxy } from "./test/dead-proxy.js";

// The file attach (NS-523, ADR-0083) in a real Chromium, run from its own source text as Chrome
// runs it (`executeScript` serialises the function), on offline synthetic forms. The pages are set
// from strings (`setContent`), and the browser's proxy is a closed loopback port: nothing reaches
// the network. Every name and file is invented.

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch({ proxy: { server: await deadProxy() } });
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

// Every page a test opened, closed after it.
const opened: Page[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((p) => p.close()));
});

const PDF = "%PDF-1.7 synthetic";
const RESUME: FillFile = {
  role: "resume",
  fileName: "Jo-Example-resume.pdf",
  sha256: "a".repeat(64),
  byteSize: PDF.length,
  contentType: "application/pdf",
  base64: Buffer.from(PDF).toString("base64"),
};
const LETTER: FillFile = {
  ...RESUME,
  role: "cover_letter",
  fileName: "Jo-Example-cover-letter.pdf",
  sha256: "c".repeat(64),
};

// Every page counts presses and file-input events, so a test can show what fired.
const LOG = `<script>
  window.presses = [];
  window.changes = [];
  document.addEventListener("click", (e) => window.presses.push(e.target.tagName), true);
  document.addEventListener("change", (e) => window.changes.push(e.target.id), true);
</script>`;

async function run(
  html: string,
  files: FillFile[],
  at: { host: string; path: string | null; pathPrefix: string } | null = null,
  names: string[] = [],
): Promise<{ page: Page; result: AttachResult; presses: string[]; changes: string[] }> {
  const page = await browser.newPage();
  opened.push(page);
  await page.setContent(`<!doctype html><html><body>${LOG}${html}</body></html>`);
  // As Chrome does: the function's own text, called with JSON arguments.
  const result = (await page.evaluate(
    `(${attachFiles.toString()})(${JSON.stringify(files)}, ${JSON.stringify(at)}, ${JSON.stringify(names)})`,
  )) as AttachResult;
  const presses = (await page.evaluate("window.presses")) as string[];
  const changes = (await page.evaluate("window.changes")) as string[];
  return { page, result, presses, changes };
}

// The name and size of the file an input holds now, or null.
const held = (page: Page, sel: string) =>
  page.evaluate((s) => {
    const f = (document.querySelector(s) as HTMLInputElement).files?.[0];
    return f ? { name: f.name, size: f.size, type: f.type } : null;
  }, sel);

describe("attachFiles", () => {
  it("attaches the resume to the one input its label names, fires change there, presses nothing", async () => {
    const { page, result, presses, changes } = await run(
      `<label for="cv">Resume/CV *</label><input id="cv" type="file">
       <label for="other">Portfolio</label><input id="other" type="file">`,
      [RESUME],
    );
    expect([result, await held(page, "#cv"), await held(page, "#other"), presses, changes]).toEqual(
      [
        { moved: false, results: [{ role: "resume", outcome: "attached" }] },
        { name: RESUME.fileName, size: PDF.length, type: "application/pdf" },
        null,
        [],
        ["cv"],
      ],
    );
  });

  it("puts each file in its own role's input", async () => {
    const { page, result } = await run(
      `<input id="r" type="file" aria-label="Upload your CV">
       <span id="lt">Cover Letter</span><input id="l" type="file" aria-labelledby="lt">`,
      [RESUME, LETTER],
    );
    expect([
      result.results,
      (await held(page, "#r"))?.name,
      (await held(page, "#l"))?.name,
    ]).toEqual([
      [
        { role: "resume", outcome: "attached" },
        { role: "cover_letter", outcome: "attached" },
      ],
      RESUME.fileName,
      LETTER.fileName,
    ]);
  });

  it("never attaches to a file input without a label naming its role", async () => {
    const { page, result } = await run(
      `<input id="lone" type="file"><label for="t">Transcript</label><input id="t" type="file">`,
      [RESUME],
    );
    expect([result.results, await held(page, "#lone"), await held(page, "#t")]).toEqual([
      [{ role: "resume", outcome: "no_input" }],
      null,
      null,
    ]);
  });

  it("attaches nothing when two inputs fit the same role", async () => {
    const { page, result } = await run(
      `<label for="a">Resume</label><input id="a" type="file">
       <label for="b">Resume (optional)</label><input id="b" type="file">`,
      [RESUME],
    );
    expect([result.results, await held(page, "#a"), await held(page, "#b")]).toEqual([
      [{ role: "resume", outcome: "no_input" }],
      null,
      null,
    ]);
  });

  it("never attaches to an input labelled for both roles", async () => {
    const { result } = await run(
      `<label for="x">Resume or cover letter</label><input id="x" type="file">`,
      [RESUME, LETTER],
    );
    expect(result.results).toEqual([
      { role: "resume", outcome: "no_input" },
      { role: "cover_letter", outcome: "no_input" },
    ]);
  });

  it.each([
    ["hidden", `<label for="x">Resume</label><input id="x" type="file" style="display:none">`],
    ["disabled", `<label for="x">Resume</label><input id="x" type="file" disabled>`],
    ["refusing PDFs", `<label for="x">Resume</label><input id="x" type="file" accept=".docx">`],
  ])("skips an input that is %s", async (_kind, html) => {
    const { page, result } = await run(html, [RESUME]);
    expect([result.results, await held(page, "#x")]).toEqual([
      [{ role: "resume", outcome: "no_input" }],
      null,
    ]);
  });

  it("takes an input whose accept names the file's type", async () => {
    const { result } = await run(
      `<label for="x">Resume</label><input id="x" type="file" accept=".pdf,.doc">`,
      [RESUME],
    );
    expect(result.results).toEqual([{ role: "resume", outcome: "attached" }]);
  });

  it("never replaces a file Paul already chose", async () => {
    const page = await browser.newPage();
    opened.push(page);
    await page.setContent(`<!doctype html><label for="x">Resume</label><input id="x" type="file">`);
    await page.setInputFiles("#x", {
      name: "his-own.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF his"),
    });
    const result = (await page.evaluate(
      `(${attachFiles.toString()})(${JSON.stringify([RESUME])}, null, [])`,
    )) as AttachResult;
    expect([result.results, (await held(page, "#x"))?.name]).toEqual([
      [{ role: "resume", outcome: "no_input" }],
      "his-own.pdf",
    ]);
  });

  it("reads a package form's file field by its ATS adapter's name", async () => {
    const { page, result } = await run(
      `<input id="x" type="file" name="_systemfield_resume">`,
      [RESUME],
      null,
      ["_systemfield_resume"],
    );
    expect([result.results, (await held(page, "#x"))?.name]).toEqual([
      [{ role: "resume", outcome: "attached" }],
      RESUME.fileName,
    ]);
  });

  it("counts a page that drops the file as a refusal, and never tries again", async () => {
    const { result, changes } = await run(
      `<label for="x">Resume</label><input id="x" type="file">
       <script>document.getElementById("x").addEventListener("change", (e) => { e.target.value = ""; });</script>`,
      [RESUME],
    );
    expect([result.results, changes]).toEqual([[{ role: "resume", outcome: "refused" }], ["x"]]);
  });

  it("touches nothing in an embedded frame", async () => {
    const { result } = await run(
      `<iframe srcdoc='<label for="x">Resume</label><input id="x" type="file">'></iframe>`,
      [RESUME],
    );
    expect(result.results).toEqual([{ role: "resume", outcome: "no_input" }]);
  });

  it("touches nothing once the page is no longer the checked one", async () => {
    const { page, result } = await run(
      `<label for="x">Resume</label><input id="x" type="file">`,
      [RESUME],
      { host: "boards.greenhouse.io", path: "/example/jobs/123", pathPrefix: "" },
    );
    expect([result, await held(page, "#x")]).toEqual([{ moved: true, results: [] }, null]);
  });

  it("reads Résumé and resumé as the resume", async () => {
    const { result } = await run(`<label for="a">Résumé</label><input id="a" type="file">`, [
      RESUME,
    ]);
    expect(result.results).toEqual([{ role: "resume", outcome: "attached" }]);
  });
});

// A real https page, served offline by a route on the context (nothing reaches the network), so
// the attach's own page check runs as it does on a job site.
describe("attachFiles on a job site's page", () => {
  const FORM = `<!doctype html><label for="x">Resume</label><input id="x" type="file">`;

  async function onPage(
    url: string,
    at: { host: string; path: string | null; pathPrefix: string },
  ) {
    const context = await browser.newContext();
    await context.route("**/*", (route) =>
      route.fulfill({ status: 200, contentType: "text/html", body: FORM }),
    );
    const page = await context.newPage();
    opened.push(page);
    await page.goto(url);
    const result = (await page.evaluate(
      `(${attachFiles.toString()})(${JSON.stringify([RESUME])}, ${JSON.stringify(at)}, [])`,
    )) as AttachResult;
    return { result, file: (await held(page, "#x"))?.name ?? null };
  }

  const AT = { host: "boards.greenhouse.io", path: "/example/jobs/123", pathPrefix: "" };

  it("attaches on exactly the checked host and path", async () => {
    expect(await onPage("https://boards.greenhouse.io/example/jobs/123", AT)).toEqual({
      result: { moved: false, results: [{ role: "resume", outcome: "attached" }] },
      file: RESUME.fileName,
    });
  });

  it("touches nothing on another path of the same host", async () => {
    expect(await onPage("https://boards.greenhouse.io/example/jobs/124", AT)).toEqual({
      result: { moved: true, results: [] },
      file: null,
    });
  });

  it("touches nothing outside the path prefix it was given", async () => {
    const at = { host: "jobs.ashbyhq.com", path: null, pathPrefix: "/example" };
    expect(await onPage("https://jobs.ashbyhq.com/other/123", at)).toEqual({
      result: { moved: true, results: [] },
      file: null,
    });
  });

  it("touches nothing on another port of the same host", async () => {
    expect(await onPage("https://boards.greenhouse.io:8443/example/jobs/123", AT)).toEqual({
      result: { moved: true, results: [] },
      file: null,
    });
  });
});
