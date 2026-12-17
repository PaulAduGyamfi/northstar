import { resolve } from "node:path";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { expect, it } from "vitest";
import { deadProxy } from "./test/dead-proxy.js";

// The actual answer forms and fetch adapter, with a fake employer and a local, offline browser.
it("keeps another draft through a job-only save, and remembers only after explicit consent", async () => {
  const bundle = await build({
    stdin: {
      contents: `import {createRoot} from "react-dom/client";
        import {useState} from "react";
        import {TypedAnswerForm} from "./app/pipeline/[id]/answers/typed-answer-form";
        import {AnswerUpdates} from "./app/pipeline/remember-answer";
        function Example(){
          const [saved,setSaved]=useState([]);
          return <AnswerUpdates>{["First","Second"].map(name=>saved.includes(name)?null:
            <TypedAnswerForm key={name} applicationId="job" inline onRefresh={()=>setSaved(prev=>[...prev,name])}
            question={{fieldName:name, question:name, maxLength:null, waiting:false,
            confirmationVersion:name,reuse:{id:name,scope:"Your city",count:2}}}/>)}</AnswerUpdates>;
        }
        createRoot(document.body).render(<Example/>);`,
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
          builder.onResolve({ filter: /^next\/navigation$|\.module\.css$/ }, ({ path }) => ({
            path,
            namespace: "mock",
          }));
          builder.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({
            contents: path.endsWith(".css")
              ? "export default {}"
              : "export const useRouter=()=>({refresh(){}})",
          }));
        },
      },
    ],
  });
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 900 } });
    page.setDefaultTimeout(4500);
    await page.evaluate(() => {
      const calls: unknown[] = [];
      Object.assign(window, { calls });
      window.fetch = async (url, init) => {
        const body = JSON.parse(String(init?.body));
        calls.push([String(url), body]);
        if (String(url).endsWith("/common-answer")) {
          return Response.json({ saved: true, matched: 2, started: 1, stillWaiting: 1 });
        }
        return Response.json({
          status: "saved",
          startedNow: false,
          answer: {
            answerId: "40000000-0000-4000-8000-000000000001",
            fieldName: body.fieldName,
            canonicalId: body.confirmationVersion,
            question: body.fieldName,
            text: body.text,
          },
        });
      };
    });
    await page.addScriptTag({ content: bundle.outputFiles[0]?.text });
    await page.getByLabel("First").fill("Durham");
    await page.getByLabel("Second").fill("Raleigh");
    await page.getByRole("button", { name: "Save and use this answer" }).first().click();
    await page.getByLabel("First").waitFor({ state: "detached" });
    expect(await page.getByLabel("Second").inputValue()).toBe("Raleigh");
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Save and remember this answer" }).click();
    await page.getByText(/1 job still needs answers/).waitFor();
    expect(await page.evaluate("window.calls")).toEqual([
      [
        "/api/applications/answer",
        {
          applicationId: "job",
          fieldName: "First",
          text: "Durham",
          confirmationVersion: "First",
          saveNow: true,
        },
      ],
      ["/api/applications/common-answer", { id: "Second", text: "Raleigh", remember: true }],
    ]);
  } finally {
    await browser.close();
  }
}, 20000);
