import { describe, expect, it, vi } from "vitest";
import type { FillDocument } from "./prefill.js";
import { fillForm, fillTarget } from "./prefill.js";
import {
  BAD_CODE_MESSAGE,
  type PrefillPorts,
  parsePrefillCode,
  runPrefill,
} from "./prefill-run.js";

// The popup's "Fill this form" (NS-192 slice 4) on fakes: no browser, no network. Invented ids,
// a made-up grant and example hosts only.

const HANDOFF = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const GRANT = "g".repeat(43);
const CODE = `${HANDOFF}.${GRANT}`;
const APPLY = "https://boards.greenhouse.io/example/jobs/123";

const PKG = {
  handoffId: HANDOFF,
  applicationId: "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e",
  ats: "greenhouse",
  applyUrl: APPLY,
  contact: { firstName: "Jo", lastName: "Example", email: "jo@example.com", phone: null },
  fields: { question_1: "Yes" },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function ports(over: Partial<PrefillPorts> = {}) {
  const base: PrefillPorts = {
    settings: async () => ({
      ok: true,
      settings: { apiOrigin: "http://127.0.0.1:8787", token: "test-token" },
    }),
    fetch: async () => json(200, PKG),
    activeTab: async () => ({ id: 7, url: `${APPLY}/` }),
    inject: async () => ({ filled: 4, skipped: 0 }),
    injectByLabel: async () => ({ filled: 3, skipped: 0 }),
  };
  const merged = { ...base, ...over };
  // Every port is a spy, so each test can check what was (and wasn't) called.
  return {
    settings: vi.fn(merged.settings),
    fetch: vi.fn(merged.fetch),
    activeTab: vi.fn(merged.activeTab),
    inject: vi.fn(merged.inject),
    injectByLabel: vi.fn(merged.injectByLabel),
  };
}

describe("parsePrefillCode", () => {
  it("reads the handoff id and grant from a pasted code, ignoring surrounding spaces", () => {
    expect(parsePrefillCode(`  ${CODE}\n`)).toEqual({ handoffId: HANDOFF, grant: GRANT });
  });

  it("refuses anything that isn't exactly a UUID, a dot and a 43-character grant", () => {
    expect(
      [
        "",
        GRANT,
        HANDOFF,
        `${HANDOFF}.${GRANT}x`,
        `${HANDOFF}.${"g".repeat(42)}`,
        `${HANDOFF}.${"g".repeat(42)}=`,
        `${HANDOFF} ${GRANT}`,
        `x${CODE}`,
      ].map(parsePrefillCode),
    ).toEqual([null, null, null, null, null, null, null, null]);
  });
});

describe("runPrefill", () => {
  it("sends nothing and says so when the code is malformed", async () => {
    const p = ports();
    expect(await runPrefill("not a code", p)).toBe(BAD_CODE_MESSAGE);
    expect([p.settings.mock.calls.length, p.fetch.mock.calls.length]).toEqual([0, 0]);
  });

  it("sends nothing when the extension's settings are missing", async () => {
    const p = ports({
      settings: async () => ({ ok: false, message: "Paste your extension key first." }),
    });
    expect(await runPrefill(CODE, p)).toBe(
      "Paste your extension key first. Open the extension's options.",
    );
    expect(p.fetch).not.toHaveBeenCalled();
  });

  it("sends the code's handoff id and grant once to the package endpoint", async () => {
    const p = ports();
    await runPrefill(CODE, p);
    expect(p.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = p.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.body]).toEqual([
      "http://127.0.0.1:8787/handoffs/package",
      JSON.stringify({ handoffId: HANDOFF, grant: GRANT }),
    ]);
  });

  it("shows the API's refusal in plain words and fills nothing", async () => {
    const p = ports({ fetch: async () => json(409, { error: "closed" }) });
    expect(await runPrefill(CODE, p)).toBe("That application is already done in Northstar.");
    expect(p.inject).not.toHaveBeenCalled();
  });

  it("fills nothing and says so when the API's answer isn't a package", async () => {
    const p = ports({ fetch: async () => json(200, { ats: "greenhouse", fields: {} }) });
    expect(await runPrefill(CODE, p)).toBe("Northstar couldn't pre-fill this form.");
    expect(p.inject).not.toHaveBeenCalled();
  });

  it("says the API is unreachable when the request fails", async () => {
    const p = ports({
      fetch: async () => {
        throw new TypeError("network");
      },
    });
    expect(await runPrefill(CODE, p)).toBe(
      "Northstar isn't running on this computer. Start it, then try again.",
    );
  });

  it("reads the tab after the package arrives and refuses a tab off the application's page", async () => {
    const p = ports({ activeTab: async () => ({ id: 7, url: "https://jobs.lever.co/example/1" }) });
    expect(await runPrefill(CODE, p)).toBe(
      "This tab isn't on the application's own site, so nothing was filled.",
    );
    expect(p.inject).not.toHaveBeenCalled();
  });

  it("says there is no form to fill, and injects nothing, when Chrome can't report the tab", async () => {
    const p = ports({
      activeTab: async () => {
        throw new Error("tabs unavailable");
      },
    });
    expect(await runPrefill(CODE, p)).toBe("There is no form open to fill.");
    expect(p.inject).not.toHaveBeenCalled();
  });

  it("refuses a tab whose URL Chrome didn't give", async () => {
    const p = ports({ activeTab: async () => ({ id: 7 }) });
    expect(await runPrefill(CODE, p)).toBe("There is no form open to fill.");
    expect(p.inject).not.toHaveBeenCalled();
  });

  it("injects the plan into the tab it checked, with that tab's host and path to re-check", async () => {
    const p = ports();
    expect(await runPrefill(CODE, p)).toBe(
      "Filled 4 fields. Check the form, then submit it yourself.",
    );
    expect(p.inject.mock.calls[0]).toEqual([
      7,
      [
        { name: "first_name", value: "Jo" },
        { name: "last_name", value: "Example" },
        { name: "email", value: "jo@example.com" },
        { name: "question_1", value: "Yes" },
      ],
      { hostname: "boards.greenhouse.io", path: "/example/jobs/123" },
    ]);
  });

  it("says nothing was filled when the page moved before the fill ran", async () => {
    const p = ports({ inject: async () => ({ filled: 0, skipped: 4, moved: true as const }) });
    expect(await runPrefill(CODE, p)).toBe(
      "This tab isn't the application's page, so nothing was filled.",
    );
  });

  it("says nothing was filled when Chrome refuses the injection", async () => {
    const p = ports({
      inject: async () => {
        throw new Error("Cannot access contents of the page");
      },
    });
    expect(await runPrefill(CODE, p)).toBe(
      "Chrome didn't let the extension fill this page, so nothing was filled.",
    );
  });
});

describe("runPrefill on a site Paul applies to himself (NS-402)", () => {
  const GOOGLE_TAB = "https://www.google.com/about/careers/applications/apply/1";
  const VALUES = {
    applicationId: HANDOFF,
    site: "google",
    contact: { firstName: "Jo", lastName: "Example", email: "jo@example.com", phone: null },
    answers: [{ label: "Do you need sponsorship?", value: "No" }],
  };
  const byHandPorts = (over: Partial<PrefillPorts> = {}) =>
    ports({
      fetch: async () => json(200, VALUES),
      activeTab: async () => ({ id: 9, url: GOOGLE_TAB }),
      ...over,
    });

  it("sends the code to the by-hand read, never the package read", async () => {
    const p = byHandPorts();
    await runPrefill(CODE, p);
    const [url, init] = p.fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect([url, init.body]).toEqual([
      "http://127.0.0.1:8787/applications/by-hand-values",
      JSON.stringify({ applicationId: HANDOFF, grant: GRANT }),
    ]);
  });

  it("fills by label in the tab it checked, held to the careers path, and never the handoff fill", async () => {
    const p = byHandPorts();
    expect(await runPrefill(CODE, p)).toBe(
      "Filled 3 fields. Check the form, then submit it yourself.",
    );
    const call = p.injectByLabel.mock.calls[0] as unknown as [number, unknown[], unknown];
    expect([call[0], call[2], p.inject.mock.calls.length]).toEqual([
      9,
      { host: "www.google.com", pathPrefix: "/about/careers/applications" },
      0,
    ]);
  });

  it("passes the employment record to the fill for date fields, and none when the server sent none", async () => {
    const positions = [{ employer: "Example Corp", start: "2021-03", end: null }];
    const withRecord = byHandPorts({
      fetch: async () => json(200, { ...VALUES, positions }),
    });
    const without = byHandPorts();
    await runPrefill(CODE, withRecord);
    await runPrefill(CODE, without);
    expect([
      withRecord.injectByLabel.mock.calls[0]?.[3],
      without.injectByLabel.mock.calls[0]?.[3],
    ]).toEqual([positions, []]);
  });

  it("fills nothing on a by-hand site other than the job's", async () => {
    const p = byHandPorts({
      activeTab: async () => ({ id: 9, url: "https://apply.deloitte.com/careers/x" }),
    });
    expect(await runPrefill(CODE, p)).toBe(
      "This tab isn't on that job's site, so nothing was filled.",
    );
    expect(p.injectByLabel).not.toHaveBeenCalled();
  });

  it("shows the read's refusal in plain words and fills nothing", async () => {
    const p = byHandPorts({ fetch: async () => json(409, { error: "not_by_hand" }) });
    expect(await runPrefill(CODE, p)).toBe(
      "That application isn't waiting for you to apply on the job site.",
    );
    expect(p.injectByLabel).not.toHaveBeenCalled();
  });

  it("says nothing was filled when the page moved before the fill ran", async () => {
    const p = byHandPorts({
      injectByLabel: async () => ({ filled: 0, skipped: 0, moved: true as const }),
    });
    expect(await runPrefill(CODE, p)).toBe(
      "This tab moved to another site, so nothing was filled.",
    );
  });
});

describe("runPrefill on a job site the general filler opened (NS-411, ADR-0051)", () => {
  const SITE = "https://careers.example.com/jobs/42/apply";
  const LABELS = {
    fill: "by_label",
    handoffId: HANDOFF,
    applicationId: "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e",
    fillAt: { host: "careers.example.com", pathPrefix: "" },
    contact: { firstName: "Jo", lastName: "Example", email: "jo@example.com", phone: null },
    entries: [{ label: "Why this role?", value: "I build tools." }],
  };
  const labelPorts = (tabUrl = SITE, body: unknown = LABELS) =>
    ports({ fetch: async () => json(200, body), activeTab: async () => ({ id: 9, url: tabUrl }) });

  it("never says nothing was filled when the page moved partway through the fill", async () => {
    const p = ports({
      fetch: async () => json(200, LABELS),
      activeTab: async () => ({ id: 9, url: SITE }),
      injectByLabel: async () => ({ filled: 2, skipped: 0, moved: true as const }),
    });
    expect(await runPrefill(CODE, p)).toBe(
      "This tab moved to another page while Northstar was filling it, so it stopped. Check the form before you submit it.",
    );
  });

  it("passes no employment dates to a handoff's labelled fill", async () => {
    const p = labelPorts();
    await runPrefill(CODE, p);
    expect(p.injectByLabel.mock.calls[0]?.[3]).toEqual([]);
  });

  it("fills the approved answers by label on the site's own host, never through the handoff fill", async () => {
    const p = labelPorts();
    const message = await runPrefill(CODE, p);
    const call = p.injectByLabel.mock.calls[0] as unknown as [number, { label: string }[], unknown];
    expect([
      message,
      p.inject.mock.calls.length,
      call[0],
      call[1].some((e) => e.label === "Why this role?"),
      call[1].some((e) => e.label === "Email address"),
      call[2],
    ]).toEqual([
      "Filled 3 fields. Check the form, then submit it yourself.",
      0,
      9,
      true,
      true,
      { host: "careers.example.com", pathPrefix: "" },
    ]);
  });

  it("fills nothing on a tab off the site the server named", async () => {
    const results = [];
    for (const url of [
      "https://other.example.com/jobs/42/apply",
      "https://careers.example.com.evil.example/jobs",
      "http://careers.example.com/jobs/42/apply",
      "https://careers.example.com:8443/jobs/42/apply",
    ]) {
      const p = labelPorts(url);
      results.push([await runPrefill(CODE, p), p.injectByLabel.mock.calls.length]);
    }
    const wrong = "This tab isn't on that job's site, so nothing was filled.";
    expect(results).toEqual([
      [wrong, 0],
      [wrong, 0],
      [wrong, 0],
      [wrong, 0],
    ]);
  });

  it("holds an Ashby fill to the posting's own path on that shared host", async () => {
    const ashby = {
      ...LABELS,
      fillAt: {
        host: "jobs.ashbyhq.com",
        pathPrefix: "/acme/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d",
      },
    };
    const own = labelPorts(
      "https://jobs.ashbyhq.com/acme/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d/application",
      ashby,
    );
    const other = labelPorts(
      "https://jobs.ashbyhq.com/other/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d/application",
      ashby,
    );
    await runPrefill(CODE, own);
    await runPrefill(CODE, other);
    expect([own.injectByLabel.mock.calls.length, other.injectByLabel.mock.calls.length]).toEqual([
      1, 0,
    ]);
  });

  it("says nothing was filled when the page moved before the fill ran", async () => {
    const p = ports({
      fetch: async () => json(200, LABELS),
      activeTab: async () => ({ id: 9, url: SITE }),
      injectByLabel: async () => ({ filled: 0, skipped: 0, moved: true as const }),
    });
    expect(await runPrefill(CODE, p)).toBe(
      "This tab moved to another site, so nothing was filled.",
    );
  });

  it("fills nothing when the labelled answer is missing where to fill", async () => {
    const p = labelPorts(SITE, { ...LABELS, fillAt: { host: "", pathPrefix: "" } });
    expect([
      await runPrefill(CODE, p),
      p.injectByLabel.mock.calls.length,
      p.inject.mock.calls.length,
    ]).toEqual(["Northstar couldn't pre-fill this form.", 0, 0]);
  });
});

describe("fillForm's page check", () => {
  const input = () => ({
    tagName: "INPUT",
    type: "text",
    value: "",
    offsetParent: {},
    dispatchEvent: () => true,
  });
  const page = (href: string, el = input()): FillDocument & { el: typeof el } => ({
    el,
    location: { href },
    querySelectorAll: () => [el],
  });
  const at = fillTarget(APPLY);

  it("fills when the page is still the planned host and path", () => {
    const doc = page(`${APPLY}/?gh_src=x`);
    expect(fillForm([{ name: "first_name", value: "Jo" }], doc, at)).toEqual({
      filled: 1,
      skipped: 0,
    });
    expect(doc.el.value).toBe("Jo");
  });

  it("touches nothing when the page has moved to another path or host", () => {
    const moved = [
      page("https://boards.greenhouse.io/example/jobs/999"),
      page("https://evil.example.com/example/jobs/123"),
      page("http://boards.greenhouse.io/example/jobs/123"),
      page("https://boards.greenhouse.io:8443/example/jobs/123"),
    ];
    expect(moved.map((doc) => fillForm([{ name: "first_name", value: "Jo" }], doc, at))).toEqual([
      { filled: 0, skipped: 1, moved: true },
      { filled: 0, skipped: 1, moved: true },
      { filled: 0, skipped: 1, moved: true },
      { filled: 0, skipped: 1, moved: true },
    ]);
    expect(moved.map((doc) => doc.el.value)).toEqual(["", "", "", ""]);
  });
});

describe("runPrefill on a Copilot page (NS-477)", () => {
  const CAREERS = "https://careers.example.com/jobs/7/apply";
  const VALUES = {
    applicationId: HANDOFF,
    site: "employer",
    fillAt: { host: "careers.example.com", pathPrefix: "" },
    contact: PKG.contact,
    answers: [{ label: "Do you need sponsorship?", value: "No" }],
  };
  // The handoff read doesn't know a Copilot application's grant, then the by-hand read serves it.
  const copilotFetch = async (url: string) =>
    url.endsWith("/handoffs/package") ? json(403, { error: "grant_invalid" }) : json(200, VALUES);

  it("falls back to the by-hand read when the handoff read doesn't know the code", async () => {
    const p = ports({ fetch: copilotFetch, activeTab: async () => ({ id: 7, url: CAREERS }) });
    await runPrefill(CODE, p);
    expect(p.fetch.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      "/handoffs/package",
      "/applications/by-hand-values",
    ]);
  });

  it("fills by label only on the host the server named, never through the handoff fill", async () => {
    const p = ports({ fetch: copilotFetch, activeTab: async () => ({ id: 7, url: CAREERS }) });
    await runPrefill(CODE, p);
    expect([p.injectByLabel.mock.calls[0]?.[2], p.inject.mock.calls.length]).toEqual([
      { host: "careers.example.com", pathPrefix: "" },
      0,
    ]);
  });

  it("fills nothing on a tab off the Copilot page's site", async () => {
    const p = ports({
      fetch: copilotFetch,
      activeTab: async () => ({ id: 7, url: "https://elsewhere.example.org/apply" }),
    });
    expect(await runPrefill(CODE, p)).toBe(
      "This tab isn't on that job's site, so nothing was filled.",
    );
    expect(p.injectByLabel).not.toHaveBeenCalled();
  });

  it("fills nothing when a Copilot answer doesn't say where to fill", async () => {
    const p = ports({
      fetch: async (url: string) =>
        url.endsWith("/handoffs/package")
          ? json(403, { error: "grant_invalid" })
          : json(200, { ...VALUES, fillAt: null }),
      activeTab: async () => ({ id: 7, url: CAREERS }),
    });
    await runPrefill(CODE, p);
    expect(p.injectByLabel).not.toHaveBeenCalled();
  });
});
