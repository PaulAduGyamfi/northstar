import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApi, createSessions, typedAnswerEndpoints } from "@northstar/api";
import {
  type Db,
  fileTypedAnswer,
  readApplicationAnswerDrafts,
  readFieldAnswers,
  readSavedApplicationAnswers,
  reviewApplicationAnswer,
  saveApplicationAnswer,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId, genericChoiceAnswerId } from "@northstar/domain";
import { chromium } from "playwright-core";
import { createServer as createVite } from "vite";
import { describe, expect, it } from "vitest";
import { CHROMIUM, IN_CI } from "./test/ats-pages.js";
import { deadProxy } from "./test/dead-proxy.js";

// Actual React event handlers -> session HTTP API -> Gate transaction. Only the employer's
// question and Next router refresh are supplied by a harness; no model or employer is contacted.
const NOW = new Date("2026-12-12T12:00:00Z");
const FIELD = "question_1";
const CANONICAL = genericChoiceAnswerId(FIELD, "Preferred work style?", [
  "Collaborative",
  "Independent",
]);
const root = fileURLToPath(new URL("../", import.meta.url));
const form = fileURLToPath(
  new URL("../../web/app/pipeline/[id]/answers/typed-answer-form.tsx", import.meta.url),
);

async function harness(db: Db, candidateId: CandidateId, applicationId: string) {
  const sessions = createSessions(() => Date.now());
  const token = sessions.open().token;
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  const api = createApi({
    config: { signinKeySha256: "test-only", port, webOrigin: origin },
    sessions,
    extra: typedAnswerEndpoints({
      saved: async () => readSavedApplicationAnswers(db, candidateId, applicationId),
      saveNow: async (input) => saveApplicationAnswer(db, { ...input, candidateId }),
      wake: async () => true,
      questions: async () => [
        {
          fieldName: FIELD,
          canonicalId: CANONICAL,
          question: "Preferred work style?",
          kind: "this_application",
          confidence: 1,
          maxLength: null,
          options: ["Collaborative", "Independent"],
        },
      ],
      waiting: async () => new Set([CANONICAL]),
      drafts: async () => readApplicationAnswerDrafts(db, candidateId, applicationId),
      company: async () => null,
      review: async (input) => reviewApplicationAnswer(db, { ...input, candidateId }),
      file: async (input) => {
        const result = await fileTypedAnswer(db, { ...input, candidateId });
        return result.ok ? { ok: true } : { ok: false, code: result.error.kind };
      },
    }),
  });
  const entry = `import React,{useEffect,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {TypedAnswerForm} from 'answer-form';
function App(){const [q,setQ]=useState(null); useEffect(()=>{const load=()=>fetch('/api/applications/questions?id=${applicationId}').then(r=>r.json()).then(r=>setQ(r.questions[0]));load();window.addEventListener('refresh',load);return()=>window.removeEventListener('refresh',load)},[]);return q?React.createElement(TypedAnswerForm,{applicationId:'${applicationId}',question:q,inline:true}):null}
createRoot(document.getElementById('root')).render(React.createElement(App));`;
  const cache = await mkdtemp(join(tmpdir(), "answer-vite-"));
  const vite = await createVite({
    cacheDir: cache,
    root,
    configFile: false,
    optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] },
    server: {
      middlewareMode: true,
      hmr: false,
      ws: false,
      fs: { allow: [fileURLToPath(new URL("../../../", import.meta.url))] },
    },
    resolve: {
      alias: { "answer-form": form, "next/navigation": "virtual:router" },
      dedupe: ["react", "react-dom"],
    },
    plugins: [
      {
        name: "answer-test",
        resolveId(id) {
          if (id === "virtual:router" || id === "/entry.js") return `\0${id}`;
        },
        load(id) {
          if (id === "\0virtual:router")
            return "export const useRouter=()=>({refresh:()=>window.dispatchEvent(new Event('refresh'))});";
          if (id === "\0/entry.js") return entry;
        },
      },
    ],
  }).catch(async (error) => {
    await rm(cache, { recursive: true, force: true });
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw error;
  });
  server.on("request", (req, res) => {
    if (req.url?.startsWith("/api/")) {
      req.url = req.url.slice(4);
      void api(req, res);
    } else if (req.url === "/") {
      res.setHeader("content-type", "text/html");
      res.end('<div id="root"></div><script type="module" src="/entry.js"></script>');
    } else vite.middlewares(req, res);
  });
  return {
    origin,
    token,
    stop: async () => {
      await vite.close();
      await rm(cache, { recursive: true, force: true });
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const browserTest = it.runIf(CHROMIUM !== null || IN_CI);
describe("confirmed application answer in a real browser", () => {
  for (const fault of ["none", "lost-response", "unexpected-success", "stale"] as const) {
    browserTest(
      `reconciles the exact saved dropdown input (${fault})`,
      async () => {
        if (!CHROMIUM) throw new Error("Chromium required in CI");
        const { db, close } = await createTestDb();
        const seeded = await seedApplication(db, "queued");
        const candidateId = CandidateId.parse(seeded.candidateId);
        await setGateClock(db, NOW);
        const filed = await fileTypedAnswer(db, {
          candidateId,
          applicationId: seeded.applicationId,
          fieldName: FIELD,
          canonicalId: CANONICAL,
          kind: "this_application",
          confidence: 1,
          text: "Collaborative",
          question: "Preferred work style?",
        });
        if (!filed.ok) throw new Error("fixture refused");
        const app = await harness(db, candidateId, seeded.applicationId).catch(async (error) => {
          await close();
          throw error;
        });
        const proxy = await deadProxy();
        const browser = await chromium
          .launch({
            // The app is on 127.0.0.1, which Playwright otherwise sends to the proxy too.
            proxy: { server: proxy, bypass: "127.0.0.1" },
            executablePath: CHROMIUM,
            headless: true,
            args: ["--no-sandbox"],
          })
          .catch(async (error) => {
            await app.stop();
            await close();
            throw error;
          });
        try {
          const context = await browser.newContext();
          await context.addCookies([{ name: "ns_session", value: app.token, url: app.origin }]);
          await context.route("**/*", (route) =>
            route.request().url().startsWith(app.origin) ? route.continue() : route.abort(),
          );
          const page = await context.newPage();
          page.setDefaultTimeout(10000);
          page.on("pageerror", (error) => console.error(error.message));

          await page.goto(app.origin);
          await page.getByRole("button", { name: "Save and use this answer" }).waitFor();
          expect(await page.getByRole("combobox").inputValue()).toBe("Collaborative");
          if (fault !== "none")
            await page.route("**/api/applications/answer", async (route) => {
              if (fault === "unexpected-success")
                await route.fulfill({
                  status: 200,
                  contentType: "application/json",
                  body: '{"ok":true}',
                });
              else if (fault === "lost-response") {
                await route.fetch();
                await route.abort();
              } else
                await route.continue({
                  postData: JSON.stringify({
                    ...route.request().postDataJSON(),
                    requestId: "11111111-1111-4111-8111-111111111111",
                  }),
                });
            });
          await page.getByRole("button", { name: "Save and use this answer" }).click();
          if (fault === "unexpected-success" || fault === "stale") {
            await page.getByRole("button", { name: "Load latest answer" }).waitFor();
            expect(
              (await readApplicationAnswerDrafts(db, candidateId, seeded.applicationId))[0]
                ?.approved,
            ).toBe(false);
            await page.unroute("**/api/applications/answer");
            await page.getByRole("button", { name: "Load latest answer" }).click();
            await page.getByRole("button", { name: "Save and use this answer" }).click();
          }
          await page
            .getByText("Saved for this job. Northstar can use this answer now.", { exact: true })
            .waitFor();
          const [saved] = await readSavedApplicationAnswers(db, candidateId, seeded.applicationId);
          expect(saved).toMatchObject({ canonicalId: CANONICAL, text: "Collaborative" });
          expect(await readFieldAnswers(db, candidateId, seeded.applicationId)).toEqual([saved]);
          expect(await readApplicationAnswerDrafts(db, candidateId, seeded.applicationId)).toEqual(
            [],
          );
          await page.reload();
          await page
            .getByText("Saved for this job. Northstar can use this answer now.", { exact: true })
            .waitFor();
          expect(
            (await readSavedApplicationAnswers(db, candidateId, seeded.applicationId))[0]?.answerId,
          ).toBe(saved?.answerId);
        } finally {
          await browser.close();
          await app.stop();
          await close();
        }
      },
      30000,
    );
  }
});
