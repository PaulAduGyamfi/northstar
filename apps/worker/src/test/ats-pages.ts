import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type BrowserLauncher,
  type launchFormDriver,
  launchFormDriver as launchReal,
} from "@northstar/gateways";
import { chromium } from "playwright-core";

// The ATS's web pages for the fault-injection test's browser slice (NS-372 slice 2), as the beta
// test serves them (`beta-e2e.test.ts`): a Greenhouse-shaped form on 127.0.0.1 behind a browser
// route that hands Greenhouse's own hosts to it and aborts every other request, so the real
// Chromium never reaches the network. Each step has a fault a test sets. Test code only.

// NORTHSTAR_E2E_CHROMIUM, else the pre-installed one, else playwright-core's own (what CI installs).
export const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
export const IN_CI = process.env.CI === "true";

export const GREENHOUSE_HOSTS = ["boards.greenhouse.io", "job-boards.greenhouse.io"];
const POSTING_PATH = "/globex/jobs/4012345";

const field = (name: string, label: string, type = "text") =>
  `<label for="${name}">${label}</label><input id="${name}" name="${name}" type="${type}" required>`;

// The approved form, or (`changed`) the same posting asking one more required question the
// approved package never saw.
function formPage(changed: boolean): string {
  return `<!doctype html><html><head><title>Backend Engineer at Globex</title></head><body>
<h1>Backend Engineer</h1>
<form id="application_form" method="post" action="${POSTING_PATH}/confirmation" enctype="multipart/form-data">
  ${field("first_name", "First Name")}
  ${field("last_name", "Last Name")}
  ${field("email", "Email", "email")}
  ${field("resume", "Resume/CV", "file")}
  <label for="question_1">Will you now or in the future require visa sponsorship?</label>
  <select id="question_1" name="question_1" required>
    <option value="">Select...</option><option value="1">Yes</option><option value="0">No</option>
  </select>
  ${changed ? field("question_2", "What is your notice period?") : ""}
  <button type="submit">Submit application</button>
</form></body></html>`;
}
const CONFIRMATION_PAGE = `<!doctype html><html><body><h1>Thank you for applying.</h1>
<p>Your application has been submitted.</p></body></html>`;

// What a step does: answer normally, answer with an HTTP status, or never answer (a timeout).
export type PageFault = {
  form: "approved" | "changed";
  open: "ok" | "hang";
  submit: "ok" | number | "hang";
};

// The stub ATS. `received` counts every application the form posted, so "sent once" is counted at
// the ATS, as the issue asks. Held responses are released when the test ends.
export function stubAtsPages() {
  const received: Buffer[] = [];
  // Every request the browser made, as `protocol//host`, aborted or not: the test checks it asked
  // for nothing but the ATS's own pages.
  const browserRequests: string[] = [];
  const held: ServerResponse[] = [];
  const fault: PageFault = { form: "approved", open: "ok", submit: "ok" };
  const server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = (req.url ?? "/").split("?")[0];
      res.setHeader("content-type", "text/html; charset=utf-8");
      if (req.method === "GET" && path === POSTING_PATH) {
        if (fault.open === "hang") {
          held.push(res);
          return;
        }
        res.end(formPage(fault.form === "changed"));
      } else if (req.method === "POST" && path === `${POSTING_PATH}/confirmation`) {
        received.push(Buffer.concat(chunks));
        if (fault.submit === "hang") {
          held.push(res);
          return;
        }
        if (typeof fault.submit === "number") {
          res.statusCode = fault.submit;
          res.end("<!doctype html><html><body><h1>Something went wrong.</h1></body></html>");
          return;
        }
        res.end(CONFIRMATION_PAGE);
      } else {
        res.statusCode = 404;
        res.end("not found");
      }
    });
  });
  let origin = "";
  return {
    received,
    browserRequests,
    fault,
    origin: () => origin,
    async start() {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    // Drops every held request (as a dead worker's browser would) and stops the server.
    async stop() {
      for (const res of held.splice(0)) res.destroy();
      if (!server.listening) return;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

// The real Chromium, with Greenhouse's hosts routed to the stub and every other request aborted.
function routedChromium(stubOrigin: () => string, requests: string[]): BrowserLauncher {
  return {
    async launch(options) {
      const browser = await chromium.launch(options);
      return {
        async newContext(contextOptions) {
          const context = await browser.newContext(contextOptions);
          await context.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            requests.push(`${url.protocol}//${url.host}`);
            if (url.protocol !== "https:" || !GREENHOUSE_HOSTS.includes(url.host)) {
              await route.abort();
              return;
            }
            const body = request.postDataBuffer();
            try {
              const answer = await fetch(`${stubOrigin()}${url.pathname}${url.search}`, {
                method: request.method(),
                headers: { "content-type": (await request.allHeaders())["content-type"] ?? "" },
                ...(body === null ? {} : { body }),
              });
              await route.fulfill({
                status: answer.status,
                contentType: answer.headers.get("content-type") ?? "text/html",
                body: Buffer.from(await answer.arrayBuffer()),
              });
            } catch {
              // The stub dropped the request (stop): the browser sees a failed load.
              await route.abort().catch(() => {});
            }
          });
          return context;
        },
        close: () => browser.close(),
      };
    },
  };
}

// The worker's form driver launcher on the routed Chromium, with a short step limit so a page that
// never answers times out in seconds (the gateway's own limits are minutes).
export function routedLaunch(
  stub: ReturnType<typeof stubAtsPages>,
  stepTimeoutMs = 3_000,
): typeof launchFormDriver {
  return (options) =>
    launchReal({ ...options, stepTimeoutMs }, routedChromium(stub.origin, stub.browserRequests));
}
