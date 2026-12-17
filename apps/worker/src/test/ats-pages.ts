import { existsSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type BrowserLauncher,
  type launchFormDriver,
  launchFormDriver as launchReal,
} from "@northstar/gateways";
import { chromium } from "playwright-core";
import { deadProxy } from "./dead-proxy.js";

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
// approved package never saw. `questions` matches the harness's form (`FormQuestions`).
function formPage(changed: boolean, questions: PageFault["questions"]): string {
  return `<!doctype html><html><head><title>Backend Engineer at Globex</title></head><body>
<h1>Backend Engineer</h1>
<form id="application_form" method="post" action="${POSTING_PATH}/confirmation" enctype="multipart/form-data">
  ${field("first_name", "First Name")}
  ${field("last_name", "Last Name")}
  ${field("email", "Email", "email")}
  ${field("resume", "Resume/CV", "file")}
  ${
    questions === "sponsorship"
      ? `<label for="question_1">Will you now or in the future require visa sponsorship?</label>
  <select id="question_1" name="question_1" required>
    <option value="">Select...</option><option value="1">Yes</option><option value="0">No</option>
  </select>`
      : questions === "project"
        ? `<label for="question_2">Describe a challenging project you worked on.</label>
  <textarea id="question_2" name="question_2" required></textarea>`
        : ""
  }
  ${changed ? field("question_2", "What is your notice period?") : ""}
  <button type="submit">Submit application</button>
</form></body></html>`;
}
// Greenhouse's current board (#794 item 8), built on the 2026-12-02 recording's structure
// (`packages/gateways/src/apply/test/recorded.ts`, `greenhouseBoard2026`):
// - fields with ids and no names, and the resume input hidden by class;
// - a react-select dropdown whose list renders only after typing, followed by its own button and
//   its required stand-in input (`tabindex="-1"`, no id, name or type);
// - a `method="get"` form that the page's own script sends.
// The labels, the script, and where and how the option list renders are invented. Sending is a small script that stands in for
// Greenhouse's: it posts the answers, then opens the confirmation page.
const idField = (id: string, label: string, type = "text") =>
  `<label for="${id}">${label}</label><input type="${type}" id="${id}" aria-required="true">`;
function currentBoardPage(scriptSends: boolean, confirmEmail: boolean): string {
  return `<!doctype html><html><head><title>Backend Engineer at Globex</title></head><body>
<h1>Backend Engineer</h1>
<form id="application-form" method="get" action="${POSTING_PATH}">
  ${idField("first_name", "First Name")}
  ${idField("last_name", "Last Name")}
  ${idField("email", "Email")}
  ${confirmEmail ? idField("question_3", "Confirm e-mail address") : ""}
  <label for="resume">Resume/CV</label><input type="file" id="resume" class="hidden">
  <label id="question_1-label" for="question_1">Will you now or in the future require visa sponsorship?</label>
  <div class="select__control">
    <div class="select__single-value" id="question_1-shown"></div>
    <input type="text" id="question_1" role="combobox" aria-required="true" aria-expanded="false"
      aria-controls="react-select-question_1-listbox" aria-labelledby="question_1-label">
  </div>
  <button type="button" tabindex="-1" aria-label="Toggle flyout"></button>
  <input tabindex="-1" aria-hidden="true" required class="stand-in">
  <button type="submit">Submit application</button>
</form>
<script>
  const combo = document.getElementById("question_1");
  const shown = document.getElementById("question_1-shown");
  let picked = "";
  // The list renders only once something is typed, as react-select's does.
  combo.addEventListener("input", () => {
    document.getElementById("react-select-question_1-listbox")?.remove();
    const list = document.createElement("div");
    list.id = "react-select-question_1-listbox";
    list.setAttribute("role", "listbox");
    for (const label of ["Yes", "No"]) {
      if (!label.toLowerCase().startsWith(combo.value.toLowerCase())) continue;
      const option = document.createElement("div");
      option.setAttribute("role", "option");
      option.textContent = label;
      option.addEventListener("click", () => {
        picked = label;
        shown.textContent = label;
        combo.value = "";
        list.remove();
        // A picked dropdown drops its stand-in, as react-select's RequiredInput renders only
        // while empty. The recording opened no dropdown, so this follows the library, not a page.
        document.querySelector(".stand-in")?.remove();
      });
      list.append(option);
    }
    combo.parentElement.append(list);
  });
  // The page's own script sends the form: never the browser's native get submit.
  if (${scriptSends}) document.getElementById("application-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    // The script's own work before it posts (checking the answers, fetching a token): the page is
    // still idle when the click returns.
    await new Promise((resolve) => setTimeout(resolve, 300));
    const body = new FormData();
    for (const id of ["first_name", "last_name", "email"]) {
      body.append(id, document.getElementById(id).value);
    }
    const resume = document.getElementById("resume").files[0];
    if (resume) body.append("resume", resume);
    if (${confirmEmail}) body.append("question_3", document.getElementById("question_3").value);
    body.append("question_1", picked);
    const answer = await fetch("${POSTING_PATH}/applications", { method: "POST", body });
    if (answer.ok) location.assign("${POSTING_PATH}/confirmation");
  });
</script></body></html>`;
}
const CONFIRMATION_PAGE = `<!doctype html><html><body><h1>Thank you for applying.</h1>
<p>Your application has been submitted.</p></body></html>`;

// What a step does: answer normally, answer with an HTTP status, or never answer (a timeout).
export type PageFault = {
  // Which form the posting shows: the older form, or Greenhouse's current board (#794 item 8).
  board: "classic" | "current";
  // Whether the current board's own script sends the form. Without it, pressing submit is the
  // browser's native get submit, which only reloads the posting: its fields have no names.
  scriptSends: boolean;
  confirmEmail?: boolean;
  form: "approved" | "changed";
  // The classic form's questions beyond contact and the resume (NS-418): the harness's
  // `FormQuestions`, so the page asks what the stored form does.
  questions: "sponsorship" | "none" | "project";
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
  const fault: PageFault = {
    board: "classic",
    scriptSends: true,
    form: "approved",
    questions: "sponsorship",
    open: "ok",
    submit: "ok",
  };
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
        res.end(
          fault.board === "current"
            ? currentBoardPage(fault.scriptSends, fault.confirmEmail ?? false)
            : formPage(fault.form === "changed", fault.questions),
        );
      } else if (
        req.method === "POST" &&
        path === `${POSTING_PATH}/${fault.board === "current" ? "applications" : "confirmation"}`
      ) {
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
        if (fault.board === "current") {
          // A real server takes a moment to take an application: the page stays idle meanwhile,
          // and its script opens the confirmation page only once this answers (#794 item 8).
          setTimeout(() => res.end("{}"), 500);
          return;
        }
        res.end(CONFIRMATION_PAGE);
      } else if (
        req.method === "GET" &&
        fault.board === "current" &&
        path === `${POSTING_PATH}/confirmation`
      ) {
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
      // A dead loopback proxy too (NS-491): the route answers first, and anything it misses
      // (the browser's own background requests) goes nowhere.
      const browser = await chromium.launch({ ...options, proxy: { server: await deadProxy() } });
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
