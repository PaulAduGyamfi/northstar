import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApi, createSessions, jobPreferenceEndpoints } from "@northstar/api";
import { type Db, readPreferences, savePreferences } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { chromium } from "playwright-core";
import { createServer as createVite } from "vite";
import { expect, it } from "vitest";
import { CHROMIUM, IN_CI } from "./test/ats-pages.js";
import { deadProxy } from "./test/dead-proxy.js";

// Actual React -> session API -> append-only preferences, with synthetic data and no network.
async function harness(db: Db, candidateId: CandidateId) {
  const sessions = createSessions(() => Date.now());
  const token = sessions.open().token;
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;
  const api = createApi({
    config: { signinKeySha256: "test-only", port, webOrigin: origin },
    sessions,
    extra: jobPreferenceEndpoints({
      read: () => readPreferences(db, candidateId),
      save: (values) => savePreferences(db, { candidateId, values, now: new Date() }),
      rescore: async () => 0,
    }),
  });
  const fonts = fileURLToPath(new URL("../../web/app/fonts/", import.meta.url));
  const fontCss = `@font-face{font-family:TestInter;src:url('/@fs/${fonts}inter-latin-wght-normal.woff2');font-weight:100 900}@font-face{font-family:TestJakarta;src:url('/@fs/${fonts}jakarta.woff2');font-weight:200 800}:root{--font-inter:TestInter;--font-jakarta:TestJakarta}`;
  const cache = await mkdtemp(join(tmpdir(), "preference-vite-"));
  const vite = await createVite({
    cacheDir: cache,
    root: fileURLToPath(new URL("../", import.meta.url)),
    configFile: false,
    optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] },
    server: {
      middlewareMode: true,
      hmr: false,
      ws: false,
      fs: { allow: [fileURLToPath(new URL("../../../", import.meta.url))] },
    },
    resolve: {
      alias: {
        "job-form": fileURLToPath(
          new URL("../../web/app/settings/jobs/job-form.tsx", import.meta.url),
        ),
        "app-css": fileURLToPath(new URL("../../web/app/globals.css", import.meta.url)),
        "next/navigation": "virtual:router",
      },
      dedupe: ["react", "react-dom"],
    },
    plugins: [
      {
        name: "preference-test",
        resolveId(id) {
          if (id === "virtual:router" || id === "/entry.js") return `\0${id}`;
        },
        load(id) {
          if (id === "\0virtual:router") return "export const useRouter=()=>({refresh:()=>{}});";
          if (id === "\0/entry.js")
            return `import React,{useEffect,useState} from 'react';import {createRoot} from 'react-dom/client';import {JobForm} from 'job-form';import 'app-css';function App(){const [v,setV]=useState(null);useEffect(()=>{fetch('/api/settings/jobs').then(r=>r.json()).then(r=>setV(r.values))},[]);return v?React.createElement('main',{className:'card',style:{maxWidth:760,margin:'16px auto',padding:20}},React.createElement('h1',null,'What jobs you want'),React.createElement(JobForm,{values:v})):null}createRoot(document.getElementById('root')).render(React.createElement(App));`;
        },
      },
    ],
  });
  server.on("request", (req, res) => {
    if (req.url?.startsWith("/api/")) {
      req.url = req.url.slice(4);
      void api(req, res);
    } else if (req.url === "/") {
      res.setHeader("content-type", "text/html");
      res.end(
        `<meta name="viewport" content="width=device-width, initial-scale=1"><style>${fontCss}</style><div id="root"></div><script type="module" src="/entry.js"></script>`,
      );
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

it.runIf(CHROMIUM !== null || IN_CI)(
  "adds, removes and saves profession and place chips through the real API on mobile and keyboard",
  async () => {
    if (!CHROMIUM) throw new Error("Chromium required in CI");
    const { db, close } = await createTestDb();
    const candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    const app = await harness(db, candidateId);
    const browser = await chromium.launch({
      // The app is on 127.0.0.1, which Playwright otherwise sends to the proxy too.
      proxy: { server: await deadProxy(), bypass: "127.0.0.1" },
      executablePath: CHROMIUM,
      headless: true,
      args: ["--no-sandbox"],
    });
    try {
      const context = await browser.newContext({
        viewport: { width: 375, height: 812 },
        isMobile: true,
        hasTouch: true,
      });
      await context.addCookies([{ name: "ns_session", value: app.token, url: app.origin }]);
      await context.route("**/*", (route) =>
        route.request().url().startsWith(app.origin) ? route.continue() : route.abort(),
      );
      const page = await context.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(app.origin);
      const title = page.getByRole("combobox", { name: "Job titles you want" });
      const place = page.getByRole("combobox", { name: "Places you'd work" });
      await title.fill("看護師");
      await title.dispatchEvent("keydown", { key: "Enter", isComposing: true });
      expect(await title.inputValue()).toBe("看護師");
      expect(await page.getByRole("button", { name: "Remove 看護師" }).count()).toBe(0);
      await title.fill("nurse");
      await title.press("ArrowDown");
      expect(await title.getAttribute("aria-activedescendant")).toBe("jobs-titles-option-0");
      await title.press("Enter");
      await page.getByRole("button", { name: "Remove Registered Nurse" }).waitFor();
      expect(await readPreferences(db, candidateId)).toBeNull();
      await title.fill("REGISTERED   NURSE");
      await title.press("Enter");
      expect(await page.getByRole("button", { name: /Remove Registered Nurse/i }).count()).toBe(1);
      await title.fill("Conservateur de musée");
      await title.press("Enter");
      await place.fill("Portland");
      expect(await page.getByRole("option").allTextContents()).toContain(
        "Portland, ORCity · United States",
      );
      await page.getByRole("option", { name: "Portland, OR City · United States" }).tap();
      await place.fill("London");
      await place.press("Escape");
      expect(await place.getAttribute("aria-expanded")).toBe("false");
      await place.fill("");
      await page.getByRole("checkbox", { name: "Hybrid" }).check();
      await title.fill("Teacher");
      await title.press("Tab");
      // Pending input is saved too, even without pressing Add. A server failure keeps every chip.
      await page.route("**/api/settings/jobs", (route) =>
        route.request().method() === "POST"
          ? route.fulfill({ status: 503, contentType: "application/json", body: "{}" })
          : route.continue(),
      );
      await page.getByRole("button", { name: "Save choices" }).click();
      await page.getByRole("alert").waitFor();
      await page.getByRole("button", { name: "Remove Teacher" }).waitFor();
      expect(await readPreferences(db, candidateId)).toBeNull();
      await page.unroute("**/api/settings/jobs");
      let release: (() => void) | undefined;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route("**/api/settings/jobs", async (route) => {
        if (route.request().method() === "POST") await hold;
        await route.continue();
      });
      await page.getByRole("button", { name: "Save choices" }).click();
      await page.getByText("Saving your choices…").waitFor();
      expect(await title.isDisabled()).toBe(true);
      release?.();
      await page.getByText("Saved. 0 jobs checked again against your new choices.").waitFor();
      expect(await readPreferences(db, candidateId)).toMatchObject({
        titles: ["Registered Nurse", "Conservateur de musée", "Teacher"],
        locations: ["Portland, OR"],
        remote: ["hybrid"],
      });
      await page.reload();
      await page.getByRole("button", { name: "Remove Conservateur de musée" }).click();
      await page.getByRole("button", { name: "Save choices" }).click();
      await page.getByText("Saved. 0 jobs checked again against your new choices.").waitFor();
      await page.reload();
      await page.getByRole("button", { name: "Remove Teacher" }).waitFor();
      expect(await page.getByRole("button", { name: "Remove Conservateur de musée" }).count()).toBe(
        0,
      );
      // Exercise both the immediate results and the full local search in Chromium.
      await title.fill("forward deploy engineering");
      await page.getByRole("option", { name: /^Forward Deployed Engineer / }).tap();
      await title.fill("ai engineering");
      await page.getByRole("option", { name: /^AI Engineer / }).tap();
      await title.fill("underwater wel");
      await page.getByRole("option", { name: /^Underwater Welder / }).waitFor();
      await title.press("ArrowDown");
      await title.press("Enter");
      for (const [query, label] of [
        ["dallas texas", "Dallas, TX"],
        ["Austin, Texas", "Austin, TX"],
        ["bronx new york", "Bronx, NY"],
        ["la canada flintridge california", "La Cañada Flintridge, CA"],
      ] as const) {
        await place.fill(query);
        await page
          .getByRole("option")
          .filter({ has: page.getByText(label, { exact: true }) })
          .tap();
      }
      await page.getByRole("button", { name: "Save choices" }).click();
      await page.getByText("Saved. 0 jobs checked again against your new choices.").waitFor();
      expect(await readPreferences(db, candidateId)).toMatchObject({
        titles: [
          "Registered Nurse",
          "Teacher",
          "Forward Deployed Engineer",
          "AI Engineer",
          "Underwater Welder",
        ],
        locations: [
          "Portland, OR",
          "Dallas, TX",
          "Austin, TX",
          "Bronx, NY",
          "La Cañada Flintridge, CA",
        ],
        remote: ["hybrid"],
      });
      await page.reload();
      await page.getByRole("button", { name: "Remove Bronx, NY" }).waitFor();
      await title.fill("engineer");
      await title.press("ArrowUp");
      const option = page.locator(`#${await title.getAttribute("aria-activedescendant")}`);
      const optionBox = await option.boundingBox();
      const listBox = await page.getByRole("listbox").boundingBox();
      expect(
        optionBox &&
          listBox &&
          optionBox.y >= listBox.y &&
          optionBox.y + optionBox.height <= listBox.y + listBox.height + 1,
      ).toBe(true);
      const screenshotDir = process.env.NORTHSTAR_TEST_SCREENSHOT_DIR;
      if (screenshotDir)
        await page.screenshot({ path: join(screenshotDir, "ns451-mobile.png"), fullPage: true });
      await page.setViewportSize({ width: 320, height: 812 });
      await title.fill("Community Health Education and Patient Advocacy Program Coordinator");
      await title.press("Enter");
      expect(
        await page.locator("html").evaluate((element) => element.scrollWidth),
      ).toBeLessThanOrEqual(320);
      const remove = page.getByRole("button", {
        name: "Remove Community Health Education and Patient Advocacy Program Coordinator",
      });
      expect((await remove.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      await remove.click();
      await title.fill("engineer");
      await page.setViewportSize({ width: 1280, height: 900 });
      if (screenshotDir)
        await page.screenshot({ path: join(screenshotDir, "ns451-desktop.png"), fullPage: true });
    } finally {
      await browser.close();
      await app.stop();
      await close();
    }
  },
  60000,
);
