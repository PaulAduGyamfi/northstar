import { describe, expect, it, vi } from "vitest";
import {
  aboutPrefix,
  MATCH_TIMEOUT_MS,
  matchRequest,
  NOT_READY_MESSAGE,
  type OneClickPorts,
  runOneClick,
} from "./one-click.js";

// The popup's "Fill this application" (NS-522, ADR-0080 option 1) on fakes: no browser, no network.
// Invented ids and example hosts only.

const APPLY = "https://boards.greenhouse.io/example/jobs/123";
const APP = "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e";
const CONTACT = { firstName: "Jo", lastName: "Example", email: "jo@example.com", phone: null };
const ABOUT = { jobTitle: "Platform Engineer", company: "Acme" };

const PKG = {
  fill: "package",
  handoffId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
  applicationId: APP,
  ats: "greenhouse",
  applyUrl: APPLY,
  contact: CONTACT,
  fields: { question_1: "Yes" },
  about: ABOUT,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

// A served resume, as the match sends it (NS-523): synthetic bytes.
const RESUME_FILE = {
  role: "resume",
  fileName: "Jo-Example-resume.pdf",
  sha256: "a".repeat(64),
  byteSize: 8,
  contentType: "application/pdf",
  base64: btoa("%PDF-1.7"),
};
const LETTER_FILE = {
  ...RESUME_FILE,
  role: "cover_letter",
  fileName: "Jo-Example-cover-letter.pdf",
  sha256: "c".repeat(64),
};

function ports(over: Partial<OneClickPorts> = {}) {
  const base: OneClickPorts = {
    settings: async () => ({
      ok: true,
      settings: { apiOrigin: "http://127.0.0.1:8787", token: "test-token" },
    }),
    fetch: async () => json(200, PKG),
    activeTab: async () => ({ id: 7, url: APPLY }),
    inject: async () => ({ filled: 4, skipped: 0 }),
    injectByLabel: async () => ({ filled: 3, skipped: 0 }),
    injectFiles: async () => ({ moved: false, results: [] }),
  };
  const merged = { ...base, ...over };
  return {
    settings: vi.fn(merged.settings),
    fetch: vi.fn(merged.fetch),
    activeTab: vi.fn(merged.activeTab),
    inject: vi.fn(merged.inject),
    injectByLabel: vi.fn(merged.injectByLabel),
    injectFiles: vi.fn(merged.injectFiles),
  };
}

describe("matchRequest (NS-522)", () => {
  it("sends only the tab's address to the local Northstar with the extension key and a time limit", () => {
    const { url, init } = matchRequest(
      { apiOrigin: "http://127.0.0.1:8787", token: "test-token" },
      APPLY,
    );
    expect([
      url,
      init.method,
      (init.headers as Record<string, string>).authorization,
      init.body,
      init.signal instanceof AbortSignal,
      MATCH_TIMEOUT_MS,
    ]).toEqual([
      "http://127.0.0.1:8787/extension/handoff-match",
      "POST",
      "Bearer test-token",
      JSON.stringify({ url: APPLY }),
      true,
      30_000,
    ]);
  });
});

describe("runOneClick (NS-522)", () => {
  it("fills an armed handoff's package on its page and names the job", async () => {
    const p = ports();
    const { message } = await runOneClick(p);
    expect([
      message.startsWith("For Platform Engineer at Acme: "),
      p.inject.mock.calls.length,
    ]).toEqual([true, 1]);
  });

  it("fills nothing and says how to get ready when Northstar answers no match", async () => {
    const p = ports({ fetch: async () => json(404, { error: "no_match" }) });
    expect([
      await runOneClick(p),
      p.inject.mock.calls.length,
      p.injectByLabel.mock.calls.length,
    ]).toEqual([{ message: NOT_READY_MESSAGE, downloads: [] }, 0, 0]);
  });

  it("fills nothing when the tab moved to another page before the fill", async () => {
    let reads = 0;
    const p = ports({
      activeTab: async () => ({
        id: 7,
        url: reads++ === 0 ? APPLY : "https://boards.greenhouse.io/example/jobs/124",
      }),
    });
    const { message } = await runOneClick(p);
    expect([
      p.fetch.mock.calls.length,
      p.inject.mock.calls.length,
      message.includes("Acme"),
    ]).toEqual([1, 0, true]);
  });

  it("fills a by-hand site's values by label on that site", async () => {
    const values = {
      fill: "by_hand",
      applicationId: APP,
      site: "google",
      fillAt: null,
      contact: CONTACT,
      answers: [{ label: "Do you need sponsorship?", value: "No" }],
    };
    const page = "https://www.google.com/about/careers/applications/apply/1";
    const p = ports({
      fetch: async () => json(200, values),
      activeTab: async () => ({ id: 7, url: page }),
    });
    await runOneClick(p);
    expect([p.injectByLabel.mock.calls.length, p.inject.mock.calls.length]).toEqual([1, 0]);
  });

  it("fills a handoff's approved answers by label on the page the server named", async () => {
    const labels = {
      fill: "by_label",
      handoffId: "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01",
      applicationId: APP,
      fillAt: { host: "careers.example.com", pathPrefix: "" },
      contact: CONTACT,
      entries: [{ label: "Do you need sponsorship?", value: "No" }],
    };
    const p = ports({
      fetch: async () => json(200, labels),
      activeTab: async () => ({ id: 7, url: "https://careers.example.com/jobs/7/apply" }),
    });
    await runOneClick(p);
    expect([p.injectByLabel.mock.calls.length, p.inject.mock.calls.length]).toEqual([1, 0]);
  });

  it("sends nothing without a tab, and says so", async () => {
    const p = ports({ activeTab: async () => undefined });
    expect([await runOneClick(p), p.fetch.mock.calls.length]).toEqual([
      { message: "There is no form open to fill.", downloads: [] },
      0,
    ]);
  });

  it("asks for the options when the extension key is refused", async () => {
    const p = ports({ fetch: async () => json(401, { error: "unauthenticated" }) });
    expect(await runOneClick(p)).toEqual({
      message: "Northstar doesn't know this extension key. Open the extension's options.",
      downloads: [],
    });
  });

  it("fills nothing for an answer of an unknown kind", async () => {
    const p = ports({ fetch: async () => json(200, { fill: "other" }) });
    expect([await runOneClick(p), p.inject.mock.calls.length]).toEqual([
      { message: NOT_READY_MESSAGE, downloads: [] },
      0,
    ]);
  });
});

describe("the approved files on a one-click fill (NS-523, ADR-0083)", () => {
  it("attaches a served resume on the fill's own page with the adapter's file field names", async () => {
    const p = ports({
      fetch: async () => json(200, { ...PKG, files: [RESUME_FILE] }),
      injectFiles: async () => ({
        moved: false,
        results: [{ role: "resume", outcome: "attached" }],
      }),
    });
    const result = await runOneClick(p);
    expect([
      p.injectFiles.mock.calls,
      result.downloads,
      result.message.endsWith(" Your resume is attached: check before you submit."),
    ]).toEqual([
      [
        [
          7,
          [RESUME_FILE],
          { host: "boards.greenhouse.io", path: "/example/jobs/123", pathPrefix: "" },
          ["resume", "cover_letter"],
        ],
      ],
      [],
      true,
    ]);
  });

  it("offers each file the page didn't take as a download", async () => {
    const p = ports({
      fetch: async () => json(200, { ...PKG, files: [RESUME_FILE, LETTER_FILE] }),
      injectFiles: async () => ({
        moved: false,
        results: [
          { role: "resume", outcome: "attached" },
          { role: "cover_letter", outcome: "no_input" },
        ],
      }),
    });
    const result = await runOneClick(p);
    expect([
      result.downloads,
      result.message.endsWith(
        " Your resume is attached: check before you submit. Northstar couldn't add your cover letter here: download it below and add it yourself.",
      ),
    ]).toEqual([[LETTER_FILE], true]);
  });

  it("attaches nothing and offers every file when the tab left the page before the attach", async () => {
    let reads = 0;
    const p = ports({
      fetch: async () => json(200, { ...PKG, files: [RESUME_FILE] }),
      // The match and the fill see the apply page; the attach's own read sees another.
      activeTab: async () => ({
        id: 7,
        url: reads++ < 2 ? APPLY : "https://boards.greenhouse.io/example/jobs/124",
      }),
    });
    const result = await runOneClick(p);
    expect([p.injectFiles.mock.calls.length, result.downloads]).toEqual([0, [RESUME_FILE]]);
  });

  it("offers every file when Chrome refuses the attach", async () => {
    const p = ports({
      fetch: async () => json(200, { ...PKG, files: [RESUME_FILE] }),
      injectFiles: async () => null,
    });
    expect((await runOneClick(p)).downloads).toEqual([RESUME_FILE]);
  });

  it("attaches on a by-hand site under its own path prefix, with no field names", async () => {
    const page = "https://www.google.com/about/careers/applications/apply/1";
    const p = ports({
      fetch: async () =>
        json(200, {
          fill: "by_hand",
          applicationId: APP,
          site: "google",
          fillAt: null,
          contact: CONTACT,
          answers: [],
          files: [RESUME_FILE],
        }),
      activeTab: async () => ({ id: 7, url: page }),
    });
    await runOneClick(p);
    expect(p.injectFiles.mock.calls[0]?.slice(2)).toEqual([
      { host: "www.google.com", path: null, pathPrefix: "/about/careers/applications" },
      [],
    ]);
  });

  // An Apple page's rule is the host alone: another job's page there passes it (security review).
  const APPLE_A = "https://jobs.apple.com/en-us/details/111/apply";
  const APPLE_B = "https://jobs.apple.com/en-us/details/222/apply";
  const appleValues = {
    fill: "by_hand",
    applicationId: APP,
    site: "apple",
    fillAt: null,
    contact: CONTACT,
    answers: [],
    files: [RESUME_FILE],
  };

  it("attaches nothing to another job's page on the same site, and offers the download", async () => {
    let reads = 0;
    const p = ports({
      fetch: async () => json(200, appleValues),
      // Asked on job A; by the attach, the same tab shows job B.
      activeTab: async () => ({ id: 7, url: reads++ < 2 ? APPLE_A : APPLE_B }),
    });
    const result = await runOneClick(p);
    expect([p.injectFiles.mock.calls.length, result.downloads]).toEqual([0, [RESUME_FILE]]);
  });

  it("attaches nothing to another tab, even on the same address", async () => {
    let reads = 0;
    const p = ports({
      fetch: async () => json(200, appleValues),
      activeTab: async () => ({ id: reads++ < 2 ? 7 : 8, url: APPLE_A }),
    });
    const result = await runOneClick(p);
    expect([p.injectFiles.mock.calls.length, result.downloads]).toEqual([0, [RESUME_FILE]]);
  });

  it("attaches on the very tab and address the match was asked for", async () => {
    const p = ports({
      fetch: async () => json(200, appleValues),
      activeTab: async () => ({ id: 7, url: APPLE_A }),
    });
    await runOneClick(p);
    expect(p.injectFiles.mock.calls.map((c) => c[0])).toEqual([7]);
  });

  it("sends Paul to Northstar when the server had files it couldn't send", async () => {
    const p = ports({ fetch: async () => json(200, { ...PKG, filesUnavailable: true }) });
    const result = await runOneClick(p);
    expect([
      p.injectFiles.mock.calls.length,
      result.downloads,
      result.message.endsWith(
        " Northstar couldn't send your resume here: download it from the application's page in Northstar.",
      ),
    ]).toEqual([0, [], true]);
  });

  it("injects nothing when the match carries no files", async () => {
    const p = ports();
    expect([(await runOneClick(p)).downloads, p.injectFiles.mock.calls.length]).toEqual([[], 0]);
  });
});

describe("aboutPrefix (NS-522)", () => {
  it("names the job when known, either part alone, or nothing", () => {
    expect([
      aboutPrefix({ about: ABOUT }),
      aboutPrefix({ about: { jobTitle: "Platform Engineer", company: null } }),
      aboutPrefix({ about: { jobTitle: null, company: null } }),
      aboutPrefix({}),
    ]).toEqual(["For Platform Engineer at Acme: ", "For Platform Engineer: ", "", ""]);
  });
});

// ADR-0080 and .claude/rules/extension.md: the match is asked for only from the popup's own click
// handler, never from the service worker or because a content script sent a message. This reads
// the sources: only one-click.ts names the endpoint, and only popup.ts uses one-click.ts.
describe("where the one-click match can be asked for (NS-522)", () => {
  it("names the match endpoint in one-click.ts only, used by popup.ts only", async () => {
    const { readdir, readFile } = await import("node:fs/promises");
    const dir = new URL("./", import.meta.url);
    const files = (await readdir(dir)).filter(
      (f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && !f.endsWith(".d.ts"),
    );
    const naming: string[] = [];
    const using: string[] = [];
    for (const file of files) {
      const text = await readFile(new URL(file, dir), "utf8");
      if (text.includes("handoff-match")) naming.push(file);
      if (/from "\.\/one-click\.js"/.test(text)) using.push(file);
    }
    expect([naming, using]).toEqual([["one-click.ts"], ["popup.ts"]]);
  });
});
