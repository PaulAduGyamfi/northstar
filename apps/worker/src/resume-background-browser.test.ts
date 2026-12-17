import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import { createServer as createVite } from "vite";
import { expect, it } from "vitest";
import { CHROMIUM, IN_CI } from "./test/ats-pages.js";
import { deadProxy } from "./test/dead-proxy.js";

// NS-452, UX-015. Simulate the Next layout boundary: switching pages unmounts both the
// form and the page's status, but keeps the root upload provider alive.
const entry = `
import React, {useState, createElement as h} from 'react';
import {createRoot} from 'react-dom/client';
import {ResumeUploadProvider, ResumeUploadStatus} from 'background';
import {ResumeUpload} from 'form';
function Pages(){
  const [settings, setSettings] = useState(location.pathname === '/settings/resume');
  function go(next){
    history.pushState(null, '', next ? '/settings/resume' : '/jobs');
    setSettings(next);
  }
  return h('main', {key: location.pathname},
    h(ResumeUploadStatus, {onResumePage: settings}),
    h('button', {onClick: () => go(!settings)}, settings ? 'Browse jobs' : 'Open settings'),
    settings ? h(ResumeUpload) : h('input', {'aria-label':'Search jobs'}));
}
createRoot(document.getElementById('root')).render(
  h(React.StrictMode, null, h(ResumeUploadProvider, null, h(Pages))));
`;

async function harness(cacheDir: string) {
  const web = (path: string) => fileURLToPath(new URL(`../../web/${path}`, import.meta.url));
  const vite = await createVite({
    cacheDir,
    root: web(""),
    configFile: false,
    // Prebundle every dependency up front so Vite never reloads mid-selection.
    optimizeDeps: {
      include: ["react", "react-dom/client", "react/jsx-dev-runtime", "lucide-react", "zod"],
    },
    server: {
      middlewareMode: true,
      hmr: false,
      ws: false,
      fs: { allow: [fileURLToPath(new URL("../../../", import.meta.url))] },
    },
    resolve: {
      alias: {
        background: web("src/resume-background.tsx"),
        form: web("app/settings/resume/resume-upload.tsx"),
        "next/navigation": "virtual:router",
        "next/link": "virtual:link",
      },
      dedupe: ["react", "react-dom"],
    },
    plugins: [
      {
        name: "resume-test",
        resolveId(id) {
          if (["virtual:router", "virtual:link", "/entry.js"].includes(id)) return `\0${id}`;
        },
        load(id) {
          if (id === "\0virtual:router")
            return "const router={refresh(){}};export const useRouter=()=>router;export const usePathname=()=>location.pathname;";
          if (id === "\0virtual:link") return "export default 'a';";
          if (id === "\0/entry.js") return entry;
        },
      },
    ],
  });
  const server = createServer((req, res) => {
    if (req.url === "/settings/resume" || req.url === "/jobs") {
      res.setHeader("content-type", "text/html");
      res.end('<div id="root"></div><script type="module" src="/entry.js"></script>');
    } else vite.middlewares(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    stop: async () => {
      await vite.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

it.runIf(CHROMIUM !== null || IN_CI)(
  "keeps a reviewed resume in flight across navigation and restores only its status after reload",
  async () => {
    if (!CHROMIUM) throw new Error("Chromium required in CI");
    const cache = await mkdtemp(join(tmpdir(), "resume-vite-"));
    const app = await harness(cache);
    const browser = await chromium.launch({
      // The app is on 127.0.0.1, which Playwright otherwise sends to the proxy too.
      proxy: { server: await deadProxy(), bypass: "127.0.0.1" },
      executablePath: CHROMIUM,
      headless: true,
      args: ["--no-sandbox"],
    });
    const inspection = Promise.withResolvers<void>();
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const pageErrors: string[] = [];
      page.on("pageerror", (error) => pageErrors.push(error.name));
      page.setDefaultTimeout(15000);
      const file = {
        name: "sample.docx",
        mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        buffer: Buffer.from("Synthetic resume"),
      };
      const uploads: string[] = [];
      const polls: string[] = [];
      const contents: string[] = [];
      let complete = false;
      let offline = false;
      let originalOnly = false;
      let loseSave = false;
      await page.route("**/*", async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== app.origin) return route.abort();
        if (!url.pathname.startsWith("/api/")) return route.continue();
        switch (url.pathname) {
          case "/api/profile/resume/mode":
            if (request.method() === "POST") {
              originalOnly = request.postDataJSON().originalOnly;
              if (loseSave) return route.abort();
            }
            return route.fulfill({ json: { originalOnly } });
          case "/api/profile/resume":
            if (request.method() === "GET") return route.fulfill({ json: { resume: null } });
            break;
          case "/api/profile/resume-inspect":
            await inspection.promise;
            return route.fulfill({
              json: { checked: true, comments: true, metadata: false, hiddenText: false },
            });
          case "/api/profile/resume-start": {
            const body = request.postDataJSON();
            uploads.push(body.uploadId);
            contents.push(body.contentBase64);
            // On retry the API took the file but its acknowledgement was lost.
            // Only a status check can establish the outcome.
            if (uploads.length === 2) return route.abort();
            return route.fulfill({ json: { state: "working" } });
          }
          case "/api/profile/resume-status": {
            polls.push(url.searchParams.get("uploadId") ?? "");
            if (offline) return route.abort();
            if (uploads.length === 1)
              return route.fulfill({
                json: { state: "failed", status: 503, error: "unavailable" },
              });
            return route.fulfill({
              json: complete
                ? {
                    state: "done",
                    result: { outcome: "added", jobs: 1, lines: 2, skippedDetails: 1 },
                  }
                : { state: "working" },
            });
          }
        }
        return route.abort();
      });
      await page.goto(`${app.origin}/settings/resume`);
      const button = (name: string) => page.getByRole("button", { name, exact: true });
      const status = (hasText: RegExp) => page.getByRole("status").filter({ hasText }).first();
      const toggle = page.getByRole("switch", { name: "Use my file without tailoring" });
      await toggle.check();
      await status(/Tailoring is off/).waitFor();
      expect(originalOnly).toBe(true);
      await page.locator('input[type="file"]').setInputFiles(file);
      await button("Add").click();
      await button("Browse jobs").click();
      const search = page.getByRole("textbox", { name: "Search jobs" });
      await search.fill("Teacher");
      inspection.resolve();
      await status(/resume needs review/i).waitFor();
      expect(await page.getByRole("link", { name: "Review file" }).getAttribute("href")).toBe(
        "/settings/resume",
      );
      expect(uploads).toEqual([]);
      expect(await search.inputValue()).toBe("Teacher");
      await button("Open settings").click();
      expect(await toggle.isChecked()).toBe(true);
      loseSave = true;
      await toggle.click();
      await button("Reload preference").click();
      expect(await toggle.isChecked()).toBe(false);
      await button("Add reviewed file").click();
      await button("Try again").waitFor();
      await status(/resume upload needs attention/i).waitFor();
      expect(uploads).toHaveLength(1);
      expect(polls).toEqual([uploads[0]]);
      const polling = page.waitForRequest((request) => request.url().includes("/resume-status?"));
      await button("Try again").click();
      await button("Browse jobs").click();
      await polling;
      await status(/resume/i).waitFor();
      expect(await status(/resume saved/i).count()).toBe(0);
      expect(uploads).toHaveLength(2);
      expect(uploads[1]).not.toBe(uploads[0]);
      expect(await page.evaluate("Object.values(sessionStorage)")).toEqual([uploads[1]]);
      expect(await page.evaluate("Object.keys(localStorage)")).toEqual([]);
      const resumed = page.waitForRequest((request) => request.url().includes("/resume-status?"));
      offline = true;
      await page.reload();
      await resumed;
      await status(/Waiting to hear back/i).waitFor();
      await search.fill("Nurse");
      offline = false;
      complete = true;
      await status(/resume saved/i).waitFor();
      await status(/details it couldn’t verify from 1 entry/).waitFor();
      expect(await search.inputValue()).toBe("Nurse");
      expect(await page.evaluate("Object.keys(sessionStorage)")).toEqual([]);
      expect(uploads).toHaveLength(2);
      expect([...new Set(polls.slice(1))]).toEqual([uploads[1]]);
      expect(contents).toEqual([file.buffer.toString("base64"), file.buffer.toString("base64")]);
      expect(pageErrors).toEqual([]);
    } finally {
      inspection.resolve();
      await browser.close();
      await app.stop();
      await rm(cache, { recursive: true, force: true });
    }
  },
  60000,
);
