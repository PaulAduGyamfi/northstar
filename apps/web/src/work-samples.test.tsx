import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { WorkSamples } from "../app/career-dna/work-samples";
import { deadProxy } from "./test/dead-proxy";
import { sampleSkills, WorkSamplesBody } from "./work-samples";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

const item = {
  id: "11111111-1111-4111-8111-111111111111",
  sample: {
    kind: "case_study",
    title: "Clinic intake",
    contribution: "Redesigned triage",
    skills: ["Training"],
    url: null,
  },
};
it("displays private work and direct milestone links as user-selected examples", () => {
  const url = "https://github.com/example/clinic/pull/23";
  const { items } = WorkSamplesBody.parse({
    items: [
      item,
      {
        id: "22222222-2222-4222-8222-222222222222",
        sample: { ...item.sample, kind: "pull", url, title: "Referral form" },
      },
    ],
  });
  const html = renderToStaticMarkup(<WorkSamples items={items} />);
  for (const expected of [
    "Add a sample",
    "Case study",
    "Training",
    "Remove Clinic intake",
    "Added by you",
    "GitHub pull request",
    url,
  ]) {
    expect(html).toContain(expected);
  }
  expect(html.match(/href=/g)).toHaveLength(1);
});
it("never renders a script link", () => {
  expect(
    WorkSamplesBody.safeParse({
      items: [{ ...item, sample: { ...item.sample, url: "javascript:alert(1)" } }],
    }).success,
  ).toBe(false);
});

it("keeps hand-entered names and ignores empty or repeated skills", () => {
  expect(sampleSkills("Training, ,  SQL, training, Sql, Teaching")).toEqual([
    "Training",
    "SQL",
    "Teaching",
  ]);
});

it("saves only the skills chosen and edited after a local file and note preview", async () => {
  const root = resolve(import.meta.dirname, "..");
  const bundle = await build({
    stdin: {
      contents: `import {createRoot} from "react-dom/client";
        import {WorkSamples} from "./app/career-dna/work-samples";
        createRoot(document.querySelector("main")).render(<WorkSamples items={[]}/>);`,
      resolveDir: root,
      loader: "tsx",
    },
    jsx: "automatic",
    bundle: true,
    write: false,
    outdir: "out",
    plugins: [
      {
        name: "offline-router",
        setup(builder) {
          builder.onResolve({ filter: /^next\/navigation$/ }, ({ path }) => ({
            path,
            namespace: "mock",
          }));
          builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
            contents: "export const useRouter=()=>({refresh(){}})",
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 900 } });
    page.setDefaultTimeout(5000);
    await page.setContent(
      '<!doctype html><html data-theme="light"><body><main class="page"></main></body></html>',
    );
    await page.evaluate(() => {
      const calls: unknown[] = [];
      Object.assign(window, { calls });
      Object.defineProperty(crypto, "randomUUID", {
        value: () => "11111111-1111-4111-8111-111111111111",
      });
      window.fetch = async (url, init) => {
        const body = JSON.parse(String(init?.body));
        calls.push([String(url), body]);
        if (String(url).endsWith("/skills"))
          return Response.json({ skills: body.text ? ["SQL"] : ["Python", "Docker"] });
        return Response.json({ changed: true, careerDnaLater: false });
      };
    });
    const css = readFileSync(resolve(root, "app/globals.css"), "utf8");
    await page.addStyleTag({
      content: `${css}\n${bundle.outputFiles.find((f) => f.path.endsWith(".css"))?.text}`,
    });
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith(".js"))?.text,
    });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    const skills = page.getByLabel(/Skills used/);
    const note = "Taught SQL.";
    const bytes = Buffer.from("Private note about Python and Docker.");
    await button("Add a sample").click();
    await page.getByLabel("Title").fill("Workshop");
    await page.getByLabel("What did you do?").fill(note);
    await skills.fill("Training");
    const file = page.locator("[type=file]");
    await file.setInputFiles({ name: "private.zip", mimeType: "application/zip", buffer: bytes });
    await page.getByText("Choose a PDF, DOCX, TXT or Markdown file.").waitFor();
    expect(await page.evaluate("window.calls")).toEqual([]);
    await file.setInputFiles({ name: "private.txt", mimeType: "text/plain", buffer: bytes });
    const python = button("Python");
    expect(await python.getAttribute("aria-pressed")).toBe("false");
    expect(await skills.inputValue()).toBe("Training");
    await python.click();
    expect(await python.getAttribute("aria-pressed")).toBe("true");
    expect(await skills.inputValue()).toBe("Training, Python");
    await skills.fill("Training, Python, Go, Java, React, CSS, HTML, Git");
    expect(await button("Docker").isDisabled()).toBe(true);
    await python.click();
    expect(await skills.inputValue()).toBe("Training, Go, Java, React, CSS, HTML, Git");
    expect(await button("Docker").isDisabled()).toBe(false);
    await skills.fill("Training, Python scripting");
    await button("Use my note").click();
    await button("SQL").click();
    expect(await skills.inputValue()).toBe("Training, Python scripting, SQL");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
    const path = "/api/growth/work-samples";
    const previews = [
      [`${path}/skills`, { fileName: "sample.txt", contentBase64: bytes.toString("base64") }],
      [`${path}/skills`, { text: note }],
    ];
    expect(await page.evaluate("window.calls")).toEqual(previews);
    await button("Save sample").click();
    await page.getByText("Sample saved.").waitFor();
    expect(await page.evaluate("window.calls")).toEqual([
      ...previews,
      [
        path,
        {
          action: "add",
          requestId: item.id,
          sample: {
            kind: "sample",
            title: "Workshop",
            contribution: note,
            url: null,
            skills: ["Training", "Python scripting", "SQL"],
          },
        },
      ],
    ]);
  } finally {
    await browser.close();
  }
}, 30000);
