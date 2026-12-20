import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { expect, it } from "vitest";
import { deadProxy } from "./test/dead-proxy.js";

it("confirms only the selected skill and removes the course across screen sizes", async () => {
  const root = resolve(import.meta.dirname, "..");
  const bundle = await build({
    stdin: {
      contents: `import {createRoot} from "react-dom/client";import {Learning} from "./app/grow/learning";createRoot(document.querySelector("main")).render(<Learning/>);`,
      loader: "tsx",
      resolveDir: root,
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "out",
    loader: { ".module.css": "local-css" },
    plugins: [
      {
        name: "offline-router",
        setup(b) {
          b.onResolve({ filter: /^next[/]navigation$/ }, () => ({
            path: "router",
            namespace: "mock",
          }));
          b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
            contents: "export const useRouter=()=>({refresh(){}})",
          }));
        },
      },
    ],
  });
  const compiled = (suffix: string) =>
    bundle.outputFiles.find((f) => f.path.endsWith(suffix))?.text ?? "";
  const global = readFileSync(resolve(root, "app/globals.css"), "utf8");
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 820 } });
    const writes: unknown[] = [];
    const id = "00000000-0000-4000-8000-000000000001";
    const body = {
      sourceKind: "college",
      title: "Data skills",
      metadata: {},
      skills: ["SQL", "Excel"],
      confirmedSkills: [] as string[],
      attributionMode: "self_reported",
      confirmationState: "pending",
      evidenceTier: "coursework",
    };
    let saved = false;
    await page.route("https://example.com/grow", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><style>${global}\n${compiled(".css")}</style><main class="page"></main>`,
      }),
    );
    await page.route("https://example.com/api/growth/evidence", async (route) => {
      if (route.request().method() === "GET") {
        await route.fulfill({ json: { items: saved ? [{ id, body }] : [], support: [] } });
        return;
      }
      const data = route.request().postDataJSON();
      writes.push(data);
      saved = data.action !== "remove";
      if (data.action === "review") {
        body.confirmationState = "confirmed";
        body.confirmedSkills = data.skills;
      }
      await route.fulfill({ json: { changed: true, later: false, skipped: 0 } });
    });
    await page.goto("https://example.com/grow");
    await page.addScriptTag({ content: compiled(".js") });
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
    await click("Course or PDF");
    await page.getByLabel("School").fill("Example College");
    await page.getByLabel("Course title").fill("Data skills");
    await page.getByLabel("Skills, separated").fill("SQL, Excel");
    await click("Save completed course");
    await page.getByRole("checkbox", { name: "Excel" }).uncheck();
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 820 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
    await click("Confirm skills");
    await page.getByText("SQL", { exact: true }).waitFor();
    await click("Remove");
    await page.locator("article").waitFor({ state: "detached" });
    expect(writes).toEqual([
      {
        action: "academic",
        course: { institution: "Example College", title: "Data skills" },
        skills: ["SQL", "Excel"],
      },
      { action: "review", id, skills: ["SQL"] },
      { action: "remove", id },
    ]);
  } finally {
    await browser.close();
  }
}, 30000);
