import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { expect, it } from "vitest";
import { deadProxy } from "./test/dead-proxy.js";

it("keeps application answers readable and editable on a narrow review card", async () => {
  const root = resolve(import.meta.dirname, "..");
  const bundle = await build({
    stdin: {
      contents: `
        import {createRoot} from "react-dom/client";
        import {ApprovalQueue} from "./app/approvals/approval-queue";
        const requestId = "11111111-1111-4111-8111-111111111111";
        const item = {requestId, kind:"application_package", subject:"application_package:"+requestId,
          requestedAt:"2026-11-29T00:00:00Z", edited:false, company:"Example", jobTitle:"Engineer"};
        createRoot(document.querySelector("main")).render(<ApprovalQueue items={[item]}/>);`,
      loader: "tsx",
      resolveDir: root,
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "out",
    format: "esm",
    plugins: [
      {
        name: "offline-router",
        setup(b) {
          b.onResolve({ filter: /^next\/(navigation|link)$/ }, ({ path }) => ({
            path,
            namespace: "mock",
          }));
          b.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({
            contents: path.endsWith("link")
              ? 'export default "a"'
              : "export const useRouter=()=>({refresh(){},replace(){}})",
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 860 } });
    page.setDefaultTimeout(5000);
    await page.setContent(
      '<!doctype html><html data-theme="light"><body><div class="top-bar"></div><main class="page"></main></body></html>',
    );
    const label = "Example: what did you build?";
    const value = `Project overview\nhttps://example.test/${"x".repeat(350)}`;
    await page.evaluate(
      ({ label, value }) => {
        window.fetch = async (url) =>
          String(url).startsWith("/api/approvals/package?")
            ? Response.json({
                answers: [
                  { fieldName: "project", label, value, editable: true },
                  {
                    fieldName: "location",
                    label: "Preferred office?",
                    value: "London",
                    editable: false,
                  },
                ],
              })
            : new Response(null, { status: 404 });
      },
      { label, value },
    );
    const css = ["globals.css", "workspace.css"]
      .map((n) => readFileSync(resolve(root, "app", n), "utf8"))
      .join("\n");
    await page.addStyleTag({
      content: `${css}\n${bundle.outputFiles.find((f) => f.path.endsWith(".css"))?.text}`,
    });
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith(".js"))?.text,
      type: "module",
    });

    const card = page.locator(".decision-card");
    const button = (name: string | RegExp) => card.getByRole("button", { name, exact: true });
    const show = button("Show the answers");
    const hide = button("Hide the answers");
    await show.click();
    await hide.waitFor();
    const width = () => page.evaluate(() => document.documentElement.scrollWidth);
    expect.soft(await width()).toBe(320);
    expect.soft(await card.locator("dt").allInnerTexts()).toContain(label);
    const answers = card.locator("dd");
    expect.soft(await answers.allInnerTexts()).toContain(value);
    expect.soft(await answers.filter({ hasText: "London" }).count()).toBe(1);
    expect
      .soft(
        await answers.evaluateAll((nodes) => nodes.every((n) => n.scrollWidth <= n.clientWidth)),
      )
      .toBe(true);

    await button("Edit").click();
    const input = card.getByRole("textbox");
    await input.waitFor();
    expect(await input.count()).toBe(1);
    expect(await input.inputValue()).toBe(value);
    await input.fill("Discard this edit");
    await button("Cancel").click();
    expect.soft(await answers.allInnerTexts()).toContain(value);
    await hide.click();
    await show.waitFor();
    await expect.poll(() => show.evaluate((el) => el === document.activeElement)).toBe(true);

    // Without a ready-made package the same action opens the job site's form.
    await page.evaluate(
      ({ label, value }) => {
        window.fetch = async (url) => {
          const path = String(url).split("?")[0];
          if (path === "/api/approvals/generic-package") {
            // The user moved to another field before the network response.
            document.body.appendChild(document.createElement("input")).focus();
            return Response.json({
              host: "careers.example.test",
              account: null,
              oracle: null,
              laterPages: [{ fill: { from: "value", value }, maxUses: 1 }],
              fields: [{ label, required: true, fill: { from: "value", value } }],
            });
          }
          if (path === "/api/approvals/generic-package/tickable")
            return Response.json({
              tickable: [{ id: "project", sha: "a".repeat(64), question: "Project link?", value }],
            });
          return new Response(null, { status: 404 });
        };
      },
      { label, value },
    );
    await show.click();
    const option = card.getByRole("checkbox", { name: /Project link/ });
    await option.waitFor();
    expect(await page.locator("body > input").evaluate((el) => el === document.activeElement)).toBe(
      true,
    );
    expect(await card.locator("li").allInnerTexts()).toContain(`${value} (once)`);
    expect(await card.locator("dt").allInnerTexts()).toContain(`"${label}"`);
    expect(await answers.allInnerTexts()).toContain(value);
    expect(await button("Edit").count()).toBe(0);
    expect(await option.isChecked()).toBe(false);
    await option.check();
    expect(await width()).toBe(320);
  } finally {
    await browser.close();
  }
}, 60000);
