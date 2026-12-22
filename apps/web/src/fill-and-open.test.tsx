import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { describe, expect, it } from "vitest";
import { deadProxy } from "./test/dead-proxy";

// "Fill it and open the site" (NS-602) in a real Chromium: it arms only from Paul's press
// (ADR-0080), opens the job's page only once the server says it is armed, and opens nothing on a
// refusal. The page's fetch and window.open are stand-ins that record calls; no network.
const HANDOFF = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const HREF = "https://careers.example.com/a";

type Seen = { fetches: { url: string; body: string | null }[]; opened: unknown[][] };

async function run(answer: { status: number; body: unknown }, press: boolean): Promise<Seen> {
  const root = resolve(import.meta.dirname, "..");
  const bundle = await build({
    stdin: {
      contents: `
      import { createRoot } from "react-dom/client";
      import { FillAndOpen } from "./app/prefill-code";
      createRoot(document.querySelector("main")).render(
        <FillAndOpen handoffId="${HANDOFF}" href="${HREF}" label="Fill it and open the site"
          ariaLabel="Fill it and open the site" className="primary" />);
    `,
      loader: "tsx",
      resolveDir: root,
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "out",
  });
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(4500);
    await page.setContent("<!doctype html><html><body><main></main></body></html>");
    await page.evaluate((reply) => {
      const seen = {
        fetches: [] as { url: string; body: string | null }[],
        opened: [] as unknown[][],
      };
      (window as unknown as { seen: typeof seen }).seen = seen;
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        seen.fetches.push({ url: String(input), body: (init?.body as string) ?? null });
        return new Response(JSON.stringify(reply.body), {
          status: reply.status,
          headers: { "content-type": "application/json" },
        });
      };
      window.open = (...args: unknown[]) => {
        seen.opened.push(args);
        return null;
      };
    }, answer);
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith(".js"))?.text,
    });
    const button = page.getByRole("button", { name: "Fill it and open the site" });
    await button.waitFor();
    if (press) {
      await button.click();
      await page.locator('[role="status"]').waitFor();
    }
    return await page.evaluate(() => (window as unknown as { seen: Seen }).seen);
  } finally {
    await browser.close();
  }
}

describe("Fill it and open the site (NS-602)", () => {
  it("asks nothing before it is pressed", async () => {
    const seen = await run({ status: 200, body: {} }, false);
    expect(seen).toEqual({ fetches: [], opened: [] });
  }, 30000);

  it("arms this handoff on the press, then opens the job's page in a new tab", async () => {
    const armed = {
      status: 200,
      body: {
        applicationId: "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e",
        expiresAt: "2026-12-22T12:10:00Z",
      },
    };
    const seen = await run(armed, true);
    expect([seen.fetches.map((f) => [f.url, f.body]), seen.opened]).toEqual([
      [["/api/applications/fill-arm", JSON.stringify({ handoffId: HANDOFF })]],
      [[HREF, "_blank", "noopener,noreferrer"]],
    ]);
  }, 30000);

  it.each([
    ["one-click filling is off", { status: 409, body: { error: "one_click_off" } }],
    ["the form may have gone", { status: 409, body: { error: "may_have_gone" } }],
    ["an answer that isn't an arm", { status: 200, body: { nope: true } }],
  ])(
    "opens nothing when %s",
    async (_name, answer) => {
      const seen = await run(answer, true);
      expect([seen.fetches.length, seen.opened]).toEqual([1, []]);
    },
    30000,
  );
});
