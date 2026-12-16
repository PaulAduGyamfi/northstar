import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwind from "@tailwindcss/postcss";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import postcss from "postcss";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { ApplicationsView } from "../app/pipeline/applications-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

it("keeps every Applications switch inside the phone without sideways scrolling", async () => {
  const app = resolve(import.meta.dirname, "../app");
  const css = (file: string) => readFileSync(resolve(app, file), "utf8");
  const utilities = await postcss([tailwind({ base: app })]).process(css("tailwind.css"), {
    from: resolve(app, "tailwind.css"),
  });
  const styles =
    ["globals.css", "workspace.css", "applications.css", "job-grade.css"].map(css).join("\n") +
    utilities.css;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true });
    for (const view of ["live", "queue", "list"] as const) {
      const html = renderToStaticMarkup(
        <ApplicationsView
          initial={[]}
          initialView={view}
          initialChip="all"
          pollPath="/api/applications"
        />,
      );
      await page.setContent(
        `<!doctype html><style>${styles}</style><main style="padding: 16px">${html}</main>`,
      );
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 840 });
        const sizes = await page.locator(".segmented").evaluate((el) => ({
          total: document.documentElement.scrollWidth,
          switchWidth: el.scrollWidth,
          available: el.clientWidth,
          end: el.getBoundingClientRect().right,
          buttons: el.querySelectorAll("button").length,
        }));
        expect(sizes.buttons).toBe(3);
        expect(sizes.total).toBeLessThanOrEqual(width);
        expect(sizes.end).toBeLessThanOrEqual(width);
        expect(sizes.switchWidth).toBeLessThanOrEqual(sizes.available);
      }
    }
  } finally {
    await browser.close();
  }
}, 30000);

it("stars, cancels removal, removes and restores one queue item", async () => {
  const bundle = await build({
    stdin: {
      contents: `import {createRoot} from "react-dom/client";
        import {QueueActions} from "./app/queue-actions";
        createRoot(document.body).render(<QueueActions applicationId="test" kept={false} canStar />);`,
      loader: "tsx",
      resolveDir: resolve(import.meta.dirname, ".."),
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    plugins: [
      {
        name: "offline-router",
        setup(builder) {
          builder.onResolve({ filter: /^next\/navigation$/ }, () => ({
            path: "router",
            namespace: "mock",
          }));
          builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
            contents: "export const useRouter=()=>({refresh(){}})",
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(2500);
    await page.evaluate(() => {
      const calls: unknown[] = [];
      Object.assign(window, { calls });
      window.fetch = async (url, init) => {
        const path = String(url);
        calls.push([path, init?.method, JSON.parse(String(init?.body))]);
        return Response.json(
          path.endsWith("/keep")
            ? { kept: true }
            : { result: path.endsWith("/remove") ? "removed" : "put_back" },
        );
      };
    });
    await page.addScriptTag({ content: bundle.outputFiles[0]?.text });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Star it").click();
    expect(await button("Take the star off").getAttribute("aria-pressed")).toBe("true");
    await button("Remove from queue").click();
    await button("Not now").click();
    await button("Remove from queue").click();
    await button("Yes, remove it").click();
    await button("Put it back").click();
    await page.getByText(/Back in your queue/).waitFor();
    expect(await page.getByText(/^Removed\./).count()).toBe(0);
    const id = { applicationId: "test" };
    expect(await page.evaluate("window.calls")).toEqual([
      ["/api/applications/keep", "POST", { ...id, kept: true }],
      ["/api/applications/remove", "POST", id],
      ["/api/applications/put-back", "POST", id],
    ]);
  } finally {
    await browser.close();
  }
}, 15000);
