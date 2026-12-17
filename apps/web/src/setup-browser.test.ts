import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { it } from "vitest";
import { deadProxy } from "./test/dead-proxy.js";

// Synthetic data and a fast refresh to reproduce an upload finishing in the same render
// as the new profile facts. No requests leave the browser.
it("confirms each step on Activity, keeps prior choices, and resumes skipped questions", async () => {
  const root = resolve(import.meta.dirname, "..");
  const bundle = await build({
    stdin: {
      contents: `
import {createRoot} from "react-dom/client";
import {useState} from "react";
import {ActivitySetup} from "./app/activity-setup";
import {ResumeUploadProvider} from "./src/resume-background";
const basics={claudeKey:true,resume:false,contact:false,preferences:false,factualAnswers:false};
function Fixture(){
 const [facts,setFacts]=useState(basics);
 window.refresh=()=>setFacts({...basics,...window.saved});
 return <ResumeUploadProvider><ActivitySetup facts={facts} mode={{label:"Automatic sending on",detail:"Applications that meet your saved rule can go out on their own."}} manual={false} returning={false} later={false} questions={false} match={null}><p>Activity</p></ActivitySetup></ResumeUploadProvider>;
}
createRoot(document.querySelector("main")).render(<Fixture/>);`,
      loader: "tsx",
      resolveDir: root,
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "out",
    format: "esm",
    logLevel: "error",
    plugins: [
      {
        name: "mocks",
        setup(b) {
          b.onResolve({ filter: /^next\/(navigation|link)$/ }, (args) => ({
            path: args.path,
            namespace: "mock",
          }));
          b.onLoad({ filter: /.*/, namespace: "mock" }, (args) => ({
            contents: args.path.endsWith("navigation")
              ? "export const useRouter=()=>({ refresh(){ window.refresh(); } })"
              : 'export default "a"',
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 860 } });
    page.setDefaultTimeout(10000);

    await page.route("**/*", (r) =>
      r.request().url() === "https://example.test/"
        ? r.fulfill({
            contentType: "text/html",
            body: '<!doctype html><html data-theme="light"><head><meta name="viewport" content="width=device-width, initial-scale=1.0"></head><body><header class="top-bar"></header><main class="page"></main></body></html>',
          })
        : r.abort(),
    );
    await page.goto("https://example.test/");
    await page.evaluate(() => {
      const saved: Record<string, boolean> = {};
      const calls: { path: string; body: unknown }[] = [];
      let contactErrors = 0;
      Object.assign(window, { saved, calls });
      window.fetch = async (url, opts: RequestInit = {}) => {
        const path = String(url).split("?")[0] ?? "";
        const body = opts.body && JSON.parse(String(opts.body));
        const ok = Response.json;
        calls.push({ path, body });
        if (path.endsWith("/resume-start")) return ok({ working: true });
        if (path.endsWith("/resume-status")) {
          saved.resume = true;
          return ok({ state: "done", result: { outcome: "added", jobs: 1, lines: 3 } });
        }
        if (path.endsWith("/contact")) {
          if (!body) {
            if (!contactErrors++) return ok({});
            return ok({
              contact: null,
              suggestion: { firstName: "Jane", lastName: "Smith", email: "jane@example.net" },
            });
          }
          if (!body.phone) return ok({ error: "invalid:phone" }, { status: 400 });
          saved.contact = true;
          return ok({ saved: true });
        }
        if (path.endsWith("/jobs")) {
          if (!body)
            return ok({
              set: false,
              values: {
                titles: [],
                locations: [],
                seniority: ["Lead"],
                remote: [],
                compFloor: 200000,
                compTarget: null,
                currency: "USD",
                dealbreakers: ["onsite"],
              },
            });
          saved.preferences = true;
          return ok({ saved: true, rescored: 1 });
        }
        if (path.endsWith("/eligibility")) {
          saved.factualAnswers = true;
          return ok({ saved: true });
        }
        if (path.endsWith("/answers")) {
          if (!body) return ok({ answers: [] });
          saved.factualAnswers = true;
          return ok({ saved: true });
        }
        return ok({}, { status: 503 });
      };
    });
    const css =
      ["globals.css", "workspace.css"]
        .map((n) => readFileSync(resolve(root, "app", n), "utf8"))
        .join("\n") +
      bundle.outputFiles.find((f) => f.path.endsWith(".css"))?.text +
      ":root{--font-body:Arial,sans-serif;--font-display:Arial,sans-serif}";
    await page.addStyleTag({ content: css });
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith(".js"))?.text,
      type: "module",
    });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const checkWidth = async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320);
    };
    await page.locator('[type="file"]').waitFor();
    await checkWidth();
    await page.locator('[type="file"]').setInputFiles({
      name: "sample.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("This is a synthetic test of the resume upload."),
    });
    await button("Add resume").click();
    await button("Try again").waitFor();
    assert.equal(await page.locator("#contact-first").count(), 0);
    await button("Try again").click();
    await page.locator("#contact-email").waitFor();
    assert.equal(await page.locator("#contact-email").inputValue(), "jane@example.net");
    await checkWidth();
    await button("Save and continue").click();
    await page.getByRole("alert").waitFor();
    await page.locator("#contact-phone").fill("555-0130");
    await button("Save and continue").click();
    await page.locator("#jobs-titles").waitFor();
    await checkWidth();
    await button("Save and continue").click();
    await page.getByRole("alert").waitFor();
    await page.locator("#jobs-titles").fill("Software Engineer");
    await button("Save and continue").click();
    await page.locator("#work-country").waitFor();
    await checkWidth();
    const data = await page.evaluate<Record<string, unknown>>(
      'window.calls.find(call=>call.path==="/api/settings/jobs"&&call.body).body',
    );
    assert.deepEqual(data.titles, ["Software Engineer"]);
    assert.deepEqual(data.dealbreakers, ["onsite"]);
    assert.equal(data.compFloor, "200000");
    assert.deepEqual(data.seniority, ["Lead"]);
    await button("Skip for now").click();
    await button("Skip story").click();
    await button("Continue with Work eligibility").waitFor();
    await button("Continue with Work eligibility").click();
    await page.locator("#work-country").fill("United States");
    assert.equal(await page.locator("input[type=radio]:checked").count(), 0);
    await page.locator("input[name=answer-work_authorization][value=yes]").check();
    await button("Save and continue").click();
    await page.getByText(/answer all three questions/).waitFor();
    assert.equal(
      await page.evaluate(
        'window.calls.filter(call=>call.path==="/api/settings/eligibility").length',
      ),
      0,
    );
    await page.locator("input[name=answer-needs_sponsorship_now][value=no]").check();
    await page.locator("input[name=answer-needs_sponsorship_future][value=no]").check();
    await button("Save and continue").click();
    await button("Skip story").click();
    await page.getByText("Your profile basics are ready").waitFor();
    await button("Close").click();
    await page.getByText("Activity").waitFor();
    assert.equal(await page.evaluate(() => document.cookie), "ns_setup_later=1");
  } finally {
    await browser.close();
  }
}, 60000);
