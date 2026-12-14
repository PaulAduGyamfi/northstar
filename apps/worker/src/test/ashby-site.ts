import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

// Synthetic Ashby-shaped SPA. The real browser's routes map this host to loopback; the proxy
// cannot dial out. Responses are fixture evidence only, never an actual employer receipt.
export const ASHBY_HOST = "jobs.ashbyhq.com";
export const ASHBY_PATH = "/globex/00000000-0000-4000-8000-000000000001/application";
export const ASHBY_URL = `https://${ASHBY_HOST}${ASHBY_PATH}`;
export type AshbyOutcome = "receipt" | "validation" | "ambiguous";

const title = (label: string, id: string) =>
  `<label class="ashby-application-form-question-title _required_fixture_1" for="${id}">${label}</label>`;
const entry = (id: string, body: string) =>
  `<div class="ashby-application-form-field-entry" data-field-path="${id}">${body}</div>`;
const fields =
  entry(
    "_systemfield_name",
    `${title("Name", "name")}<input id="name" name="_systemfield_name" required>`,
  ) +
  entry(
    "_systemfield_email",
    `${title("Email", "email")}<input id="email" name="_systemfield_email" type="email" required>`,
  ) +
  entry(
    "_systemfield_resume",
    `${title("Resume", "_systemfield_resume")}<input id="_systemfield_resume" type="file"><button class="ashby-application-form-input-file-dropzone-upload">Upload File</button>`,
  ) +
  entry(
    "sponsor",
    `${title("Will you now or in the future require visa sponsorship?", "sponsor")}<div id="sponsor" class="ashby-application-form-input-yesno"><button aria-pressed="false">Yes</button><button aria-pressed="false">No</button><input type="checkbox" name="sponsor" style="display:none"></div>`,
  );

function page(outcome: AshbyOutcome): string {
  const app = `<div class="ashby-application-form-container"><div class="ashby-application-form-section-container">${fields}</div></div><button class="ashby-application-form-submit-button">Submit Application</button>`;
  return `<!doctype html><html><body><main id="app">Loading application…</main><script>
  setTimeout(() => {
    document.getElementById("app").innerHTML = ${JSON.stringify(app)};
    const [yes, no] = document.querySelectorAll("#sponsor button");
    const tick = document.querySelector('#sponsor input');
    for (const button of [yes, no]) button.addEventListener("click", () => {
      yes.setAttribute("aria-pressed", String(button === yes));
      no.setAttribute("aria-pressed", String(button === no));
      tick.checked = button === yes;
    });
    const resume = document.getElementById("_systemfield_resume");
    resume.addEventListener("change", async () => {
      await fetch("/api/non-user-graphql?op=ApiCreateFileUploadHandle", {method:"POST", body:"{}"});
      await fetch("/api/non-user-graphql?op=ApiSetFormValueToFile", {method:"POST", body:"{}"});
    });
    document.querySelector(".ashby-application-form-submit-button").addEventListener("click", async () => {
      const body = {name: document.getElementById("name").value,
        email: document.getElementById("email").value,
        sponsor: no.getAttribute("aria-pressed") === "true" ? "no" : yes.getAttribute("aria-pressed") === "true" ? "yes" : null,
        resume: resume.files[0]?.name ?? null};
      await fetch("/api/non-user-graphql?op=ApiSubmitMultipleFormsAction", {method:"POST", body:JSON.stringify(body)});
      if (${JSON.stringify(outcome)} === "receipt") setTimeout(() => {
        document.getElementById("app").innerHTML = "<h1>Success</h1><p>Your application was successfully submitted. We'll contact you if there are next steps.</p>";
      }, 1250);
      if (${JSON.stringify(outcome)} === "validation") {
        document.getElementById("sponsor").setAttribute("aria-invalid", "true");
        document.getElementById("sponsor").after(Object.assign(document.createElement("p"), {textContent:"Please check this answer."}));
      }
    });
  }, 300);
  </script></body></html>`;
}

export function stubAshbySite(outcome: AshbyOutcome) {
  const received: { name: string; email: string; sponsor: string; resume: string | null }[] = [];
  const browserRequests: string[] = [];
  const uploads: string[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const path = req.url ?? "";
      if (req.method === "GET" && path === ASHBY_PATH) {
        res.setHeader("content-type", "text/html");
        res.end(page(outcome));
      } else if (req.method === "POST" && path.startsWith("/api/non-user-graphql?op=")) {
        if (path.endsWith("ApiSubmitMultipleFormsAction"))
          received.push(JSON.parse(Buffer.concat(chunks).toString()));
        else uploads.push(path);
        res.setHeader("content-type", "application/json");
        // Even 200 is never proof: ambiguous mode deliberately leaves the form unchanged.
        res.end(JSON.stringify({ success: true, data: { ok: true } }));
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
  });
  let origin = "";
  return {
    received,
    browserRequests,
    uploads,
    dials: 0,
    origin: () => origin,
    async start() {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    async stop() {
      if (!server.listening) return;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
