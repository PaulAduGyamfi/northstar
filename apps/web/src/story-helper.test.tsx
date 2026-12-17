import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { expect, it } from "vitest";
import { canUseStory } from "../app/settings/stories/story-helper";
import { deadProxy } from "./test/dead-proxy.js";

it("offers help for writing prompts but leaves facts and choices alone", () => {
  const ask = (question: string) => canUseStory({ question, maxLength: null });
  expect(ask("Tell us about a difficult project.")).toBe(true);
  expect(ask("Why do you want to work with us?")).toBe(true);
  expect(ask("Why Example Logistics?")).toBe(true);
  expect(ask("Describe your visa status.")).toBe(false);
  expect(ask("What is your phone number?")).toBe(false);
  expect(
    canUseStory({
      question: "Describe your work style",
      options: ["Alone", "Team"],
      maxLength: null,
    }),
  ).toBe(false);
});

it("keeps the source and notes separate from the edited answer and waits for consent", async () => {
  const bundle = await build({
    stdin: {
      contents: `import {createRoot} from "react-dom/client";
      import {StoryHelper} from "./app/settings/stories/story-helper";
      createRoot(document.body).render(<form onSubmit={event=>{event.preventDefault();window.submitted=true}}>
        <StoryHelper question="Describe a hard task" maxLength={200} onUse={text=>window.used=text} /></form>);`,
      loader: "tsx",
      resolveDir: resolve(import.meta.dirname, ".."),
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "out",
  });
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 850 } });
    page.setDefaultTimeout(12000);
    await page.addStyleTag({
      content: readFileSync(resolve(import.meta.dirname, "../app/globals.css"), "utf8"),
    });
    await page.addStyleTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith(".css"))?.text,
    });
    await page.evaluate(() => {
      const saves: unknown[] = [];
      Object.assign(window, { saves });
      window.fetch = async (url, init) => {
        const path = String(url);
        if (path.endsWith("/sources"))
          return Response.json({
            sources: [
              {
                id: "6f1c3b9e-1d2a-4c3b-8a4e-0f1e2d3c4b5a",
                kind: "story",
                text: "I kept the trains running.",
              },
              {
                id: "6f1c3b9e-1d2a-4c3b-8a4e-0f1e2d3c4b5b",
                kind: "atom",
                text: "Revised the route for the repair team that supported several towns.",
              },
            ],
          });
        if (path.endsWith("/suggest"))
          return Response.json({ kind: "draft", text: "A draft for review." });
        if (path.endsWith("/remember")) saves.push(JSON.parse(String(init?.body)));
        return Response.json({ status: "saved" });
      };
    });
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith(".js"))?.text,
    });
    const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
    await click("Help me write this");
    await click("Use for this job");
    expect(await page.evaluate("window.saves")).toEqual([]);
    expect(await page.evaluate("window.used")).toBe("I kept the trains running.");
    await click("Help me write this");
    await page.getByRole("combobox").selectOption({ index: 1 });
    await click("I worked with others.");
    await page.getByLabel(/What did you do/).fill("I tested the route.");
    await page.getByLabel(/What changed/).fill("Fewer delays.");
    await click("Draft with AI");
    await page.getByText(/AI draft ready/).waitFor();
    const answer = page.getByLabel("Suggested answer");
    expect(await answer.inputValue()).toBe("A draft for review.");
    await answer.fill("An edit for this job.");
    expect(await page.getByRole("checkbox").isChecked()).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await page.getByRole("checkbox").check();
    await click("Use for this job");
    await page.getByRole("button", { name: "Help me write this" }).waitFor();
    expect(await page.evaluate("window.used")).toBe("An edit for this job.");
    expect(await page.evaluate("window.submitted")).toBeUndefined();
    expect(await page.evaluate("window.saves")).toEqual([
      {
        sourceId: "6f1c3b9e-1d2a-4c3b-8a4e-0f1e2d3c4b5b",
        role: "collaboration",
        contribution: "I tested the route.",
        outcome: "Fewer delays.",
        remember: true,
      },
    ]);
  } finally {
    await browser.close();
  }
}, 90000);
