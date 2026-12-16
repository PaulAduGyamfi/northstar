import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import {
  type GenericBrowserLauncher,
  type GenericLaunchOptions,
  launchGenericDriver,
} from "@northstar/gateways";
import { chromium } from "playwright-core";

// A company's own career site for the general form filler's end-to-end test (#794 item 39): a
// plain HTML application form on 127.0.0.1, reached through a browser route registered on the
// general filler's own context, so the real proxy, WebRTC check, guard and driver all run and the
// browser never reaches the network. Every name and value is invented. Test code only.

export const CAREER_HOST = "careers.example.com";
export const APPLY_PATH = "/jobs/backend-engineer/apply";
export const APPLY_URL = `https://${CAREER_HOST}${APPLY_PATH}`;
const SUBMIT_PATH = `${APPLY_PATH}/submit`;

// The form: contact details, the resume and one factual question, posted to the same host. With
// `changed`, the same page asks one more required question the approved package never saw.
const formPage = (
  changed: boolean,
) => `<!doctype html><html><head><title>Backend Engineer at Globex</title></head><body>
<h1>Apply: Backend Engineer</h1>
<form method="post" action="${SUBMIT_PATH}" enctype="multipart/form-data">
  <label for="fname">First name</label><input id="fname" name="fname" type="text" required>
  <label for="lname">Last name</label><input id="lname" name="lname" type="text" required>
  <label for="mail">Email</label><input id="mail" name="mail" type="email" required>
  <label for="cv">Resume</label><input id="cv" name="cv" type="file" required>
  <label for="visa">Will you now or in the future require visa sponsorship?</label>
  <select id="visa" name="visa" required>
    <option value="">Select...</option><option value="yes">Yes</option><option value="no">No</option>
  </select>
  ${changed ? '<label for="notice">What is your notice period?</label><input id="notice" name="notice" type="text" required>' : ""}
  <button type="submit">Send application</button>
</form></body></html>`;

// What the site shows after a post: visible receipt words, no form, on a changed path.
const THANKS_PAGE = `<!doctype html><html><body><h1>Thanks for applying to Globex.</h1>
<p>We will be in touch.</p></body></html>`;

export function stubCareerSite() {
  // Every application the form posted, as the site received it.
  const received: Buffer[] = [];
  // Every request the browser made, as `protocol//host`: the test checks it asked for nothing but
  // the career site.
  const browserRequests: string[] = [];
  // Whether the page now asks one more question than when it was read before approval.
  const fault = { changed: false, unavailable: 0 };
  // Serve an invented hosted posting or a multi-hop career site on the same
  // loopback stub. No request can reach a real employer.
  const entry = {
    applyPath: APPLY_PATH,
    hosted: false,
    discover: false,
    getButton: false,
    gets: 0,
  };
  // Outgoing connections the checking proxy tried to make (it is given none to make).
  const state = { dials: 0 };
  const server = createServer((req: IncomingMessage, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const path = (req.url ?? "/").split("?")[0];
      res.setHeader("content-type", "text/html; charset=utf-8");
      const formPath = entry.discover ? `${APPLY_PATH}/application/start` : entry.applyPath;
      const action = entry.hosted ? formPath : SUBMIT_PATH;
      const receipt = formPath.replace(/apply\/?$/, "thanks");
      if (req.method === "GET" && path === entry.applyPath) entry.gets++;
      if (req.method === "GET" && path === entry.applyPath && fault.unavailable > 0) {
        fault.unavailable--;
        res.statusCode = 503;
        res.end("Unavailable");
      } else if (req.method === "GET" && entry.discover && path === APPLY_PATH) {
        res.end(
          entry.getButton
            ? `<form method="get" action="${APPLY_PATH}/application"><button>Apply to this position</button></form>`
            : `<a href="${APPLY_PATH}/application">Apply now</a>`,
        );
      } else if (req.method === "GET" && entry.discover && path === `${APPLY_PATH}/application`) {
        res.end(`<button data-apply-url="${formPath}">Start application</button>`);
      } else if (req.method === "GET" && entry.hosted && path === receipt) {
        res.end(THANKS_PAGE);
      } else if (req.method === "GET" && path === formPath) {
        res.end(formPage(fault.changed).replace(SUBMIT_PATH, action));
      } else if (req.method === "POST" && path === action) {
        received.push(Buffer.concat(chunks));
        if (entry.hosted) {
          // A server redirect would leave Playwright's network interception.
          // A fresh document navigation stays inside the loopback test site.
          res.end(`<!doctype html><script>location.replace(${JSON.stringify(receipt)})</script>`);
        } else res.end(THANKS_PAGE);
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
    entry,
    fault,
    get dials() {
      return state.dials;
    },
    set dials(n: number) {
      state.dials = n;
    },
    async start() {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    },
    async stop() {
      if (!server.listening) return;
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
    origin: () => origin,
  };
}

// The real Chromium, its context answering the career site from the stub and aborting every
// other request. Registered before the driver's guard, which runs its own checks first and then
// falls back to this route.
type RoutedSite = Pick<ReturnType<typeof stubCareerSite>, "origin" | "browserRequests" | "dials">;

function routedChromium(site: RoutedSite, host: string): GenericBrowserLauncher {
  return {
    async launch(options) {
      const browser = await chromium.launch(options);
      return {
        async newContext(contextOptions) {
          const context = await browser.newContext(contextOptions);
          await context.route("**/*", async (route) => {
            const request = route.request();
            const url = new URL(request.url());
            site.browserRequests.push(`${url.protocol}//${url.host}`);
            if (url.protocol !== "https:" || url.host !== host) {
              await route.abort();
              return;
            }
            const body = request.postDataBuffer();
            try {
              const answer = await fetch(`${site.origin()}${url.pathname}${url.search}`, {
                method: request.method(),
                redirect: "manual",
                headers: { "content-type": (await request.allHeaders())["content-type"] ?? "" },
                ...(body === null ? {} : { body }),
              });
              await route.fulfill({
                status: answer.status,
                contentType: answer.headers.get("content-type") ?? "text/html",
                body: Buffer.from(await answer.arrayBuffer()),
              });
            } catch {
              await route.abort().catch(() => {});
            }
          });
          // A real Playwright context has every member the general filler's guard uses
          // (`GuardContext`); the cast only bridges playwright-core's wider types to that port.
          return context as unknown as Awaited<
            ReturnType<Awaited<ReturnType<GenericBrowserLauncher["launch"]>>["newContext"]>
          >;
        },
        close: () => browser.close(),
      };
    },
  };
}

// The worker's general filler launcher on the routed Chromium. The worker's own address checks
// stay in force (`isPublicAddress`, the terms rule), except that the career site's name answers as
// public, as the fake ATS's `resolve` does for its hosts: DNS is the one stand-in.
export function routedGenericLaunch(
  site: RoutedSite,
  host = CAREER_HOST,
): typeof launchGenericDriver {
  return (options: GenericLaunchOptions) =>
    launchGenericDriver(
      {
        ...options,
        stepTimeoutMs: 15_000,
        // The checking proxy runs, but resolves and dials nothing: the route answers the career
        // site, and anything it doesn't catch (a browser's own background request) dies at the
        // proxy instead of reaching the network. A dial attempt is counted, so the test can show
        // none happened.
        proxyPorts: {
          lookup: async () => {
            throw new Error("no lookups in this test");
          },
          connect: () => {
            site.dials++;
            throw new Error("no outgoing connections in this test");
          },
        },
        checks: {
          ...options.checks,
          resolvesPublic: async (requested) => requested === host,
        },
      },
      routedChromium(site, host),
    );
}
