import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { createServer } from "node:net";
import { type Span, trace } from "@opentelemetry/api";
import { type Browser, chromium, type Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { listVerifications, verificationAction } from "../../verification.js";
import { isGenericConfirmation } from "../generic-confirmation.js";
import type { DriverPage } from "./driver.js";
import { invalidKinds, readInvalid } from "./form-validity.js";
import { createGenericDriver, type GuardContext } from "./generic-browser.js";
import { livePuzzle, liveVerification } from "./launch.js";

const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const RUNS = CHROMIUM !== null || process.env.CI === "true";
const HOST = "careers.example.com";
const APPLY = `https://${HOST}/jobs/42/apply`;
const HTML = `<!doctype html><html><body>
<form id="application" method="post">
  <label for="first">First name</label><input id="first" name="first" required>
  <button type="submit">Submit application</button>
</form>
<script>
document.getElementById('application').addEventListener('submit', (event) => {
  event.preventDefault();
  history.pushState({}, '', '/jobs/42/thanks');
  document.body.innerHTML = '<h1>Thank you for applying. We received your application.</h1>';
});
</script></body></html>`;

let browser: Browser;
beforeAll(async () => {
  if (!RUNS) return;
  if (CHROMIUM === null) throw new Error("no Chromium for the generic receipt test");
  const probe = createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = (probe.address() as AddressInfo).port;
  await new Promise<void>((resolve) => probe.close(() => resolve()));
  browser = await chromium.launch({
    executablePath: CHROMIUM,
    proxy: { server: `http://127.0.0.1:${port}` },
  });
}, 60_000);
afterAll(async () => browser?.close());

describe.runIf(RUNS)("generic receipt on a real Chromium page", () => {
  it("captures the before and after evidence and recognizes one submit", async () => {
    const context = await browser.newContext();
    try {
      await context.route("**/*", (route) =>
        route.request().url() === APPLY
          ? route.fulfill({ status: 200, contentType: "text/html", body: HTML })
          : route.abort(),
      );
      const page = await context.newPage();
      const driver = createGenericDriver({
        page: page as unknown as DriverPage,
        context: context as unknown as GuardContext,
        host: HOST,
        checks: {
          isPublicAddress: () => true,
          resolvesPublic: async () => true,
          prohibited: () => false,
        },
        stepTimeoutMs: 15_000,
        onClose: async () => {},
      });
      const opened = await driver.open(APPLY);
      expect(opened.kind).toBe("form");
      const after = await driver.fillAndSubmit(
        [{ locator: "first", kind: "text", value: "Ada", optionIndex: null }],
        [],
      );
      expect(after.kind === "page" && after.shown?.wordsBefore).toContain("Submit application");
      expect(after.kind === "page" && after.shown?.formGone).toBe(true);
      expect(isGenericConfirmation(APPLY, after)).toBe(true);
    } finally {
      await context.close();
    }
  }, 30_000);
});

// Lever's survey (NS-520, recorded 2026-12-18): an optional signature section drawn only once the
// question above it is answered.
describe.runIf(RUNS)("a form with a hidden optional section on a real Chromium page", () => {
  const SURVEY = `<!doctype html><html><head><style>.away, .list > select { display: none }</style></head><body>
<form id="application" method="post">
  <label for="first">First name</label><input id="first" name="first" required>
  <label for="status">Disability status</label>
  <select id="status" name="status"><option value="">Select</option><option>Yes</option></select>
  <div class="away" id="signature">
    <label>Name<input name="signature" type="text"></label>
    <label>Date<input name="signed" type="text"></label>
  </div>
  <div style="visibility: hidden"><label>City<input name="city" type="text"></label></div>
  <details><summary>More</summary><label>Nickname<input name="nick" type="text"></label></details>
  <div class="away"><label>Team<select name="team"><option>One</option></select></label></div>
  <div class="list">Level <button type="button">Choose</button>
    <select name="level" aria-label="Level"><option>Senior</option></select></div>
  <button type="submit">Submit application</button>
</form>
<script>
let sent = 0;
document.getElementById('status').addEventListener('change', () => {
  document.getElementById('signature').className = '';
});
document.getElementById('application').addEventListener('submit', (event) => {
  event.preventDefault();
  document.title = 'sent ' + ++sent;
  history.pushState({}, '', '/jobs/42/thanks');
  document.body.innerHTML = '<h1>Thank you for applying. We received your application.</h1>';
});
</script></body></html>`;
  const first = { locator: "first", kind: "text", value: "Ada", optionIndex: null } as const;

  async function survey(
    run: (
      driver: ReturnType<typeof createGenericDriver>,
      title: () => Promise<string>,
    ) => Promise<void>,
  ) {
    const context = await browser.newContext();
    try {
      await context.route("**/*", (route) =>
        route.request().url() === APPLY
          ? route.fulfill({ status: 200, contentType: "text/html", body: SURVEY })
          : route.abort(),
      );
      const page = await context.newPage();
      const driver = createGenericDriver({
        page: page as unknown as DriverPage,
        context: context as unknown as GuardContext,
        host: HOST,
        checks: {
          isPublicAddress: () => true,
          resolvesPublic: async () => true,
          prohibited: () => false,
        },
        stepTimeoutMs: 15_000,
        onClose: async () => {},
      });
      await run(driver, () => page.title());
    } finally {
      await context.close();
    }
  }

  it(
    "doesn't list the fields nobody can see, and sends the form without them",
    () =>
      survey(async (driver, title) => {
        // The read before approval says how many were left out, never which.
        const setAttribute = vi.fn();
        const active = vi
          .spyOn(trace, "getActiveSpan")
          .mockReturnValue({ setAttribute } as unknown as Span);
        const opened = await driver.open(APPLY).finally(() => active.mockRestore());
        expect(setAttribute).toHaveBeenCalledWith("northstar.apply.undrawn_fields", 5);
        expect(opened.kind === "form" && opened.page.fields.map((f) => f.locator)).toEqual([
          "first",
          "status",
          // The page draws its own list over this one, so a person is asked it.
          "level",
        ]);
        await driver.fillAndSubmit([first], []);
        expect(await title()).toBe("sent 1");
      }),
    30_000,
  );

  it(
    "stops before the press when an answer brings up fields nobody approved",
    () =>
      survey(async (driver, title) => {
        expect((await driver.open(APPLY)).kind).toBe("form");
        await expect(
          driver.fillAndSubmit(
            [first, { locator: "status", kind: "select", value: "Yes", optionIndex: 0 }],
            [],
          ),
        ).rejects.toThrow("the form changed since it was opened");
        expect(await title()).toBe("");
      }),
    30_000,
  );
});

describe.runIf(RUNS)("discovering application forms on a real Chromium page", () => {
  const posting = `https://${HOST}/jobs/42`;
  const submitted = [{ locator: "first", kind: "text", value: "Ada", optionIndex: null }] as const;

  async function fixture(
    pages: Record<string, string>,
    run: (driver: ReturnType<typeof createGenericDriver>, visits: string[]) => Promise<void>,
    host = HOST,
  ) {
    const context = await browser.newContext();
    const visits: string[] = [];
    try {
      await context.route("**/*", (route) => {
        const request = route.request();
        if (request.isNavigationRequest()) visits.push(`${request.method()} ${request.url()}`);
        const body = pages[request.url()];
        return body === undefined
          ? route.abort()
          : route.fulfill({ status: 200, contentType: "text/html", body });
      });
      const page = await context.newPage();
      const driver = createGenericDriver({
        page: page as unknown as DriverPage,
        context: context as unknown as GuardContext,
        host,
        checks: {
          isPublicAddress: () => true,
          resolvesPublic: async () => true,
          prohibited: () => false,
        },
        stepTimeoutMs: 5000,
        onClose: async () => {},
      });
      await run(driver, visits);
    } finally {
      await context.close();
    }
  }
  it.each([
    "this.action=this.action.replace('globex','other')",
    "this.method='get';this.action=this.action.replace('/apply','/thanks')",
    "event.preventDefault();history.pushState({},'',location.pathname.replace('/apply','/thanks'));document.body.innerHTML='<h1>Thanks for applying.</h1>'",
    // Lever's own receipt words (NS-521) prove nothing either while no POST went out.
    "event.preventDefault();history.pushState({},'',location.pathname.replace('/apply','/thanks'));document.body.innerHTML='<h3>Application submitted!</h3>'",
  ])(
    "refuses an altered or missing hosted POST %#",
    async (script) => {
      const host = "jobs.lever.co";
      const apply = `https://${host}/globex/00000000-0000-4000-8000-000000000011/apply`;
      const html =
        HTML.split("<script>")[0] +
        `<script>document.forms[0].onsubmit=function(event){${script}}</script>`;
      await fixture(
        { [apply]: html },
        async (driver, visits) => {
          expect((await driver.open(apply)).kind).toBe("form");
          const after = await driver.fillAndSubmit(submitted, []).catch(() => null);
          expect(after && isGenericConfirmation(apply, after)).toBeFalsy();
          expect(visits).toEqual([`GET ${apply}`]);
        },
        host,
      );
    },
    30000,
  );

  // Lever's receipt page as recorded 2026-12-18: its words, and its cookie notice's buttons.
  const NOTICE = `<div class="message"><button class="button button-sm cc-btn cc-dismiss">Dismiss</button>
    <button class="button cc-btn cc-allow">Accept</button>
    <button class="button cc-btn cc-deny">Deny</button></div>`;
  it.each([
    ["the receipt page", "/thanks", "<h3>Application submitted!</h3>", true],
    ["the form again", "/apply", `${HTML.split("<script>")[0]}`, false],
    [
      "its words with another button",
      "/thanks",
      "<h3>Application submitted!</h3><button>Send</button>",
      false,
    ],
    ["its words with a form", "/thanks", "<h3>Application submitted!</h3><form></form>", false],
    ["no receipt words", "/thanks", "<h3>Backend Engineer</h3>", false],
  ])(
    "after Lever's one POST goes out, judges %s",
    async (_name, path, shown, sent) => {
      const host = "jobs.lever.co";
      const posting = `https://${host}/globex/00000000-0000-4000-8000-000000000011`;
      const context = await browser.newContext();
      let posts = 0;
      try {
        await context.route("**/*", (route) => {
          const request = route.request();
          if (request.url() !== `${posting}/apply`) return route.abort();
          const post = request.method() === "POST";
          if (post) posts++;
          // Lever redirects; the answer moves itself, since a redirect hop isn't routed here.
          const body = post
            ? `<script>history.replaceState({}, "", "/globex/00000000-0000-4000-8000-000000000011${path}")</script>${NOTICE}${shown}`
            : HTML.split("<script>")[0] + NOTICE;
          return route.fulfill({ status: 200, contentType: "text/html", body });
        });
        const page = await context.newPage();
        const driver = createGenericDriver({
          page: page as unknown as DriverPage,
          context: context as unknown as GuardContext,
          host,
          checks: {
            isPublicAddress: () => true,
            resolvesPublic: async () => true,
            prohibited: () => false,
          },
          stepTimeoutMs: 15_000,
          onClose: async () => {},
        });
        expect((await driver.open(`${posting}/apply`)).kind).toBe("form");
        const after = await driver.fillAndSubmit(submitted, []);
        expect(posts).toBe(1);
        expect(isGenericConfirmation(`${posting}/apply`, after)).toBe(sent);
      } finally {
        await context.close();
      }
    },
    30_000,
  );

  // Lever's own page (NS-480's recording): the shown button starts an invisible check, and its
  // script sends the form only once that has answered, well after the press returned.
  it.each([
    ["send the form after its invisible check answers", "", "form.submit()", "receipt"],
    [
      "send the form, though a frame's own form was refused first",
      "widget.submit()",
      "form.submit()",
      "receipt",
    ],
    ["show a puzzle, which is a person's", "", "frame.style.display = 'block'", "challenge"],
    [
      "send the form to another posting, which is refused without the full wait",
      "",
      "form.action = '/globex/other/apply'; form.submit()",
      "refused",
    ],
  ])(
    "waits for Lever's script to %s",
    async (_name, first, then, end) => {
      const sent = end === "receipt" ? 1 : 0;
      const host = "jobs.lever.co";
      const path = "/globex/00000000-0000-4000-8000-000000000011";
      const posting = `https://${host}${path}`;
      const lever = `<!doctype html><html><body><form id="application" method="post">
      <label for="first">First name</label><input id="first" name="first" required>
      <button type="button" id="btn-submit">Submit application</button>
      <button type="submit" class="h-captcha" style="display:none" data-sitekey="x">Send</button>
      </form><iframe src="https://newassets.hcaptcha.com/captcha" style="display:none"></iframe>
      <iframe name="widget" style="display:none"></iframe><script>
      document.getElementById("btn-submit").onclick = () => {
        const form = document.getElementById("application");
        const frame = document.querySelector("iframe");
        const widget = document.createElement("form");
        Object.assign(widget, { method: "post", action: "https://widget.example.com/", target: "widget" });
        setTimeout(() => {
          document.body.append(widget);
          ${first};
          widget.remove();
        }, 1000);
        setTimeout(() => {
          ${then};
        }, 3000);
      };
      </script></body></html>`;
      const context = await browser.newContext();
      let posts = 0;
      const recorded: unknown[] = [];
      const span = {
        setAttribute: (key: string, value: unknown) => {
          if (key === "northstar.apply.form_posted") recorded.push(value);
        },
      };
      const active = vi.spyOn(trace, "getActiveSpan").mockReturnValue(span as unknown as Span);
      try {
        await context.route("**/*", (route) => {
          const request = route.request();
          if (request.url() !== `${posting}/apply`) return route.abort();
          const post = request.method() === "POST";
          if (post) posts++;
          const body = post
            ? `<script>history.replaceState({}, "", "${path}/thanks")</script>${NOTICE}<h3>Application submitted!</h3>`
            : lever;
          return route.fulfill({ status: 200, contentType: "text/html", body });
        });
        const page = await context.newPage();
        const driver = createGenericDriver({
          page: page as unknown as DriverPage,
          context: context as unknown as GuardContext,
          host,
          checks: {
            isPublicAddress: () => true,
            resolvesPublic: async () => true,
            prohibited: () => false,
          },
          stepTimeoutMs: 15_000,
          onClose: async () => {},
        });
        expect((await driver.open(`${posting}/apply`)).kind).toBe("form");
        const began = Date.now();
        const after = await driver.fillAndSubmit(submitted, []).catch(() => null);
        expect(posts).toBe(sent);
        expect(recorded).toEqual(sent === 1 ? [false, true] : [false]);
        if (end === "refused") expect(Date.now() - began).toBeLessThan(12_000);
        if (after === null) {
          // The browser may show its own error page for a refused send: a handoff, never a receipt.
          expect(end).toBe("refused");
          return;
        }
        expect(isGenericConfirmation(`${posting}/apply`, after)).toBe(sent === 1);
        expect(after.kind).toBe(end === "challenge" ? "challenge" : "page");
      } finally {
        active.mockRestore();
        await context.close();
      }
    },
    30_000,
  );

  // NS-533: Lever's press shows a puzzle. It sits beside hCaptcha's own hidden checkbox frame, and
  // a click inside it answers: the puzzle goes and the site's script sends the form a second later.
  // `rounds` is how many puzzles come one after the other.
  async function leverPuzzle(
    rounds: number,
    solve: (page: Page) => Parameters<typeof createGenericDriver>[0]["verifyChallenge"],
    check: (
      after: unknown,
      seen: { posts: number; presses: number; picture: unknown; receipt: boolean },
    ) => void,
    during: () => Promise<void> = async () => {},
    // How long a passed puzzle stays, and whether the site answers the form with no new page and
    // another puzzle.
    // `quiet`: the first check passes by itself, so the press sends the form with no puzzle first.
    // `slow`: the site answers with no new page, shows a puzzle, and says it took the form 3 s
    // later on the same page (a made-up page: Lever's own answer is a new page).
    // `nested` (NS-563): the live page's shape. hCaptcha keeps its frames in two "enclave" frames
    // of its own, each holding a puzzle frame, and shows a puzzle by showing one enclave.
    // `refused` (NS-595): the site answers the form with status 400 and an error page, with no
    // puzzle on it ("plain") or with a puzzle shown again ("puzzle").
    {
      stays = 0,
      again = false,
      quiet = false,
      slow = false,
      nested = false,
      refused = "" as "" | "plain" | "puzzle" | "enclave",
    } = {},
  ) {
    const host = "jobs.lever.co";
    const path = "/globex/00000000-0000-4000-8000-000000000012";
    const apply = `https://${host}${path}/apply`;
    const puzzle = "https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha.html";
    const enclave = "https://newassets.hcaptcha.com/captcha/v1/x/static/hcaptcha-enclave.html";
    const whole = "position:fixed;top:0;left:0;width:100vw;height:100vh;border:0;visibility:hidden";
    const frames = nested
      ? `<iframe id="box" src="${enclave}#frame=enclave&n=1" style="${whole}"></iframe>
      <iframe id="twin" src="${enclave}#frame=enclave&n=2" style="${whole}"></iframe>`
      : `<iframe src="${puzzle}#frame=checkbox-invisible" style="display:none"></iframe>
      <div id="box" style="position:fixed;top:40px;left:40px;visibility:hidden">
      <iframe src="${puzzle}#frame=challenge" style="border:0;width:400px;height:500px"></iframe></div>`;
    const lever = `<!doctype html><html><body><form id="application" method="post">
      <label for="first">First name</label><input id="first" name="first" required>
      <button type="button" id="btn-submit">Submit application</button>
      <button type="submit" class="h-captcha" style="display:none" data-sitekey="x">Send</button>
      </form>${frames}
      <script>
      const box = document.getElementById("box");
      let left = ${rounds};
      document.getElementById("btn-submit").onclick = () => {
        console.log("pressed");
        if (${quiet}) postMessage(123, "*");
        else setTimeout(() => { box.style.visibility = "visible"; }, 500);
      };
      onmessage = (event) => {
        if (event.data !== 123) return;
        left -= 1;
        setTimeout(() => { box.style.visibility = "hidden"; }, ${stays});
        setTimeout(() => {
          if (left > 0) box.style.visibility = "visible";
          else {
            document.getElementById("application").submit();
            if (${again || slow}) setTimeout(() => { box.style.visibility = "visible"; }, 500);
            if (${slow}) setTimeout(() => {
              history.replaceState({}, "", "${path}/thanks");
              document.body.innerHTML = "<h3>Application submitted!</h3>";
            }, 3000);
          }
        }, ${stays} + 1000);
      };
      </script></body></html>`;
    const context = await browser.newContext();
    let posts = 0;
    let presses = 0;
    try {
      await context.route("**/*", (route) => {
        const request = route.request();
        const url = request.url();
        if (url.startsWith(puzzle))
          return route.fulfill({
            contentType: "text/html",
            body: `<body style="height:100vh;margin:0;background:white" onclick="top.postMessage(123, '*')">Synthetic puzzle</body>`,
          });
        if (url.startsWith(enclave))
          return route.fulfill({
            contentType: "text/html",
            body: `<body style="margin:0"><iframe src="${puzzle}#frame=checkbox-invisible" style="display:none"></iframe>
              <div style="position:absolute;top:40px;left:40px">
              <iframe src="${puzzle}#frame=challenge" style="border:0;width:400px;height:500px"></iframe></div></body>`,
          });
        if (url !== apply) return route.abort();
        const post = request.method() === "POST";
        if (post) posts++;
        if (post && (again || slow)) return route.fulfill({ status: 204 });
        if (post && refused)
          return route.fulfill({
            status: 400,
            contentType: "text/html",
            body: `<h3>There was a problem with your application</h3>${
              refused === "puzzle"
                ? `<iframe src="${puzzle}#frame=challenge" style="width:400px;height:500px"></iframe>`
                : refused === "enclave"
                  ? `<iframe src="${enclave}#frame=enclave" style="width:500px;height:600px"></iframe>`
                  : ""
            }`,
          });
        const body = post
          ? `<script>history.replaceState({}, "", "${path}/thanks")</script><h3>Application submitted!</h3><p>Private words</p>`
          : lever;
        return route.fulfill({ contentType: "text/html", body });
      });
      const page = await context.newPage();
      page.on("console", (message) => {
        if (message.text() === "pressed") presses++;
      });
      const verifyChallenge = solve(page);
      const driver = createGenericDriver({
        page: page as unknown as DriverPage,
        context: context as unknown as GuardContext,
        host,
        checks: {
          isPublicAddress: () => true,
          resolvesPublic: async () => true,
          prohibited: () => false,
        },
        stepTimeoutMs: 8000,
        onClose: async () => {},
        ...(verifyChallenge && { verifyChallenge }),
      });
      expect((await driver.open(apply)).kind).toBe("form");
      const lines: unknown[] = [];
      const log = vi.spyOn(console, "log").mockImplementation((line) => {
        lines.push(line);
      });
      const [after] = await Promise.all([driver.fillAndSubmit(submitted, []), during()]).finally(
        () => log.mockRestore(),
      );
      // NS-553: one line says whether the form went out, and nothing else.
      // NS-569: with the check's fixed values (this page has no answer field to read).
      // NS-575: and, for a form that went out, how the site answered, from fixed words alone.
      expect(lines).toHaveLength(1);
      const { endedOn, answer, status, ...rest } = JSON.parse(String(lines[0]));
      expect(rest).toEqual({
        msg: "Lever post-click form",
        posted: posts === 1,
        checkAsked: 0,
        checkAnswered: "unread",
        sendRefused: 0,
      });
      if (posts === 1) {
        expect(["form", "receipt"]).toContain(endedOn);
        expect(["new_page", "same_page", "waiting"]).toContain(answer);
        // A refused send (NS-595) is answered with its own status.
        expect(refused ? [400] : [null, 200]).toContain(status);
      } else expect([endedOn, answer, status]).toEqual([undefined, undefined, undefined]);
      check(after, {
        posts,
        presses,
        picture: await driver.screenshot?.(),
        receipt: isGenericConfirmation(apply, after),
      });
    } finally {
      await context.close();
    }
  }
  // The puzzle frame of the page, or of the first enclave (the one the synthetic page shows).
  const puzzleFrame = (page: Page) =>
    page.frames().find((frame) => {
      const holder = frame.parentFrame();
      return (
        frame.url().endsWith("#frame=challenge") &&
        (holder === page.mainFrame() || holder?.url().endsWith("&n=1") === true)
      );
    });
  const clickPuzzle = (page: Page) =>
    puzzleFrame(page)?.locator("html").click({ noWaitAfter: true });

  it("finds the one puzzle shown inside hCaptcha's enclave frames, and never guesses", async () => {
    const seen: unknown[] = [];
    await leverPuzzle(
      1,
      (page) => async () => {
        const puzzle = livePuzzle(page, "jobs.lever.co");
        const show = (id: string, on: boolean) =>
          page.evaluate(
            ([id, on]) => {
              const frame = (
                globalThis as unknown as {
                  document: {
                    getElementById(id: string): { style: { visibility: string } } | null;
                  };
                }
              ).document.getElementById(id as string);
              if (frame) frame.style.visibility = on ? "visible" : "hidden";
            },
            [id, on] as const,
          );
        // Two puzzle frames, one in each enclave; only the shown enclave's is the puzzle.
        seen.push(puzzle.frames().length, (await puzzle.one()) === puzzleFrame(page));
        // The twin shown over it: the covered puzzle is never the one, the one in front is.
        await show("twin", true);
        const front = await puzzle.one();
        seen.push(front !== null && front !== puzzleFrame(page));
        // Both shown side by side: which is the person's can't be known. Both hidden: none.
        await page.evaluate(() => {
          const twin = (
            globalThis as unknown as {
              document: {
                getElementById(id: string): { style: { left: string; width: string } } | null;
              };
            }
          ).document.getElementById("twin");
          if (twin) Object.assign(twin.style, { left: "640px", width: "640px" });
        });
        seen.push(await puzzle.one());
        await show("twin", false);
        await show("box", false);
        seen.push(await puzzle.one());
        await show("box", true);
        seen.push((await puzzle.one()) === puzzleFrame(page));
        await clickPuzzle(page);
      },
      (_after, got) => {
        expect(seen).toEqual([2, true, true, null, null, true]);
        expect(got).toEqual({ posts: 1, presses: 1, picture: null, receipt: true });
      },
      undefined,
      { nested: true },
    );
  }, 30_000);

  // NS-563: where a puzzle frame may sit. Each page is the site's own apply page holding `body`;
  // every other address answers with `frames[address]`, or a blank puzzle.
  async function puzzlesOn(
    host: "jobs.lever.co" | "jobs.ashbyhq.com",
    body: string,
    frames: Record<string, string> = {},
  ) {
    const apply = `https://${host}/globex/00000000-0000-4000-8000-000000000013/application`;
    const context = await browser.newContext();
    try {
      await context.route("**/*", (route) => {
        const url = route.request().url().split("#")[0] ?? "";
        const html = url === apply ? body : (frames[url] ?? "<body>Synthetic puzzle</body>");
        return route.fulfill({ contentType: "text/html", body: `<!doctype html>${html}` });
      });
      const page = await context.newPage();
      await page.goto(apply);
      await page.waitForLoadState("networkidle");
      const puzzle = livePuzzle(page, host);
      return { count: puzzle.frames().length, shown: (await puzzle.one()) !== null };
    } finally {
      await context.close();
    }
  }
  const H = "https://newassets.hcaptcha.com/captcha/v1/x/static";
  const BFRAME = "https://www.google.com/recaptcha/api2/bframe";
  const sized = "border:0;width:400px;height:500px";
  const filling = "position:fixed;top:0;left:0;width:100vw;height:100vh;border:0";
  const inEnclave = `<body style="margin:0"><iframe src="${H}/hcaptcha.html#frame=challenge" style="${sized}"></iframe></body>`;

  it("takes a Lever puzzle only on the page or in hCaptcha's enclave on the page", async () => {
    const enclave = (src: string, more = "") =>
      `<iframe src="${src}" style="${filling};${more}"></iframe>`;
    // An enclave the page padded or scaled: its puzzle's place can't be trusted, so it isn't shown.
    for (const more of ["padding:20px;box-sizing:border-box", "transform:scale(0.9)"])
      expect(
        await puzzlesOn("jobs.lever.co", enclave(`${H}/enclave.html#frame=enclave`, more), {
          [`${H}/enclave.html`]: inEnclave,
        }),
      ).toEqual({ count: 1, shown: false });
    // In hCaptcha's enclave on the page: the live shape.
    expect(
      await puzzlesOn("jobs.lever.co", enclave(`${H}/enclave.html#frame=enclave`), {
        [`${H}/enclave.html`]: inEnclave,
      }),
    ).toEqual({ count: 1, shown: true });
    // In another site's frame, even one that calls itself an enclave.
    expect(
      await puzzlesOn("jobs.lever.co", enclave("https://frames.example.com/x#frame=enclave"), {
        "https://frames.example.com/x": inEnclave,
      }),
    ).toEqual({ count: 0, shown: false });
    // In an hCaptcha frame that is not its enclave.
    expect(
      await puzzlesOn("jobs.lever.co", enclave(`${H}/enclave.html#frame=checkbox`), {
        [`${H}/enclave.html`]: inEnclave,
      }),
    ).toEqual({ count: 0, shown: false });
    // In an enclave that is itself inside another frame.
    expect(
      await puzzlesOn("jobs.lever.co", enclave(`${H}/outer.html#frame=enclave`), {
        [`${H}/outer.html`]: `<body style="margin:0">${enclave(`${H}/enclave.html#frame=enclave`)}</body>`,
        [`${H}/enclave.html`]: inEnclave,
      }),
    ).toEqual({ count: 0, shown: false });
    // Two directly on the page, only one of them shown: still never guessed at.
    expect(
      await puzzlesOn(
        "jobs.lever.co",
        `<body style="margin:0"><iframe src="${H}/hcaptcha.html#frame=challenge" style="${sized}"></iframe>
        <iframe src="${H}/hcaptcha.html#frame=challenge" style="${sized};visibility:hidden"></iframe></body>`,
      ),
    ).toEqual({ count: 2, shown: false });
  }, 30_000);

  it("keeps Ashby's puzzle to exactly one frame directly on the page", async () => {
    const bframe = (style = "") => `<iframe src="${BFRAME}" style="${sized};${style}"></iframe>`;
    expect(
      await puzzlesOn("jobs.ashbyhq.com", `<body style="margin:0">${bframe()}</body>`),
    ).toEqual({ count: 1, shown: true });
    expect(
      await puzzlesOn(
        "jobs.ashbyhq.com",
        `<body style="margin:0">${bframe()}${bframe("visibility:hidden")}</body>`,
      ),
    ).toEqual({ count: 2, shown: false });
    // Nested in any frame, hCaptcha's enclave included, it is no puzzle there.
    expect(
      await puzzlesOn(
        "jobs.ashbyhq.com",
        `<iframe src="${H}/enclave.html#frame=enclave" style="${filling}"></iframe>`,
        { [`${H}/enclave.html`]: `<body style="margin:0">${bframe()}</body>` },
      ),
    ).toEqual({ count: 0, shown: false });
  }, 30_000);

  it("finds no puzzle under something drawn over the enclave", async () => {
    let found: unknown = "unread";
    await leverPuzzle(
      1,
      (page) => async () => {
        await page.evaluate(() => {
          const { document } = globalThis as unknown as {
            document: { body: { insertAdjacentHTML(where: string, html: string): void } };
          };
          document.body.insertAdjacentHTML(
            "beforeend",
            '<div style="position:fixed;top:100px;left:100px;width:50px;height:50px;background:red"></div>',
          );
        });
        found = await livePuzzle(page, "jobs.lever.co").one();
      },
      (after, got) => {
        expect(found).toBeNull();
        expect(after).toEqual({ kind: "challenge", challenge: "captcha" });
        expect(got).toMatchObject({ posts: 0, presses: 1 });
      },
      undefined,
      { nested: true },
    );
  }, 30_000);

  it.each([1, 2])(
    "sends the form from the one press after a person passes %i of Lever's puzzles",
    async (rounds) => {
      const verify = vi.fn();
      await leverPuzzle(
        rounds,
        (page) => async (active, kind, deadline) => {
          verify(active(), kind);
          // Two minutes from the press at most, for every puzzle together.
          const left = deadline - Date.now();
          expect(left > 60_000 && left <= 120_000).toBe(true);
          await clickPuzzle(page);
        },
        (after, seen) => {
          expect(verify.mock.calls).toEqual(Array(rounds).fill([true, "captcha"]));
          // Only the receipt's own words are kept, and no picture.
          expect(after).toMatchObject({ kind: "page", shown: { html: "application submitted!" } });
          expect(seen).toEqual({ posts: 1, presses: 1, picture: null, receipt: true });
        },
      );
    },
    30_000,
  );

  it("waits for a passed puzzle that takes a moment to go", async () => {
    const verify = vi.fn();
    await leverPuzzle(
      1,
      (page) => async () => {
        verify();
        await clickPuzzle(page);
      },
      (_after, seen) => {
        expect(verify).toHaveBeenCalledTimes(1);
        expect(seen).toEqual({ posts: 1, presses: 1, picture: null, receipt: true });
      },
      undefined,
      { stays: 2500 },
    );
  }, 30_000);

  it("offers no puzzle shown after the form went out, and doesn't call that a check", async () => {
    const verify = vi.fn();
    await leverPuzzle(
      1,
      (page) => async () => {
        verify();
        await clickPuzzle(page);
      },
      (after, seen) => {
        expect(verify).toHaveBeenCalledTimes(1);
        expect(after).toMatchObject({ kind: "page" });
        expect(seen).toMatchObject({ posts: 1, presses: 1, receipt: false });
      },
      undefined,
      { again: true },
    );
  }, 30_000);

  // NS-595: after a person's check no picture is kept, so a puzzle is never saved. A form that
  // went out and was refused is the one case where the site's page is the only clue: its picture
  // is kept, but never while that page shows a check.
  it.each([
    { refused: "plain" as const, kept: true },
    { refused: "puzzle" as const, kept: false },
    // The live shape (NS-563): the puzzle sits in hCaptcha's own enclave frame.
    { refused: "enclave" as const, kept: false },
  ])(
    "keeps a picture of the page that refused a sent form only when no check is on it ($refused)",
    async ({ refused, kept }) => {
      await leverPuzzle(
        1,
        (page) => async () => {
          await clickPuzzle(page);
        },
        (_after, seen) => {
          const { picture, ...rest } = seen;
          expect(rest).toEqual({ posts: 1, presses: 1, receipt: false });
          if (kept) expect(picture).toBeInstanceOf(Uint8Array);
          else expect(picture).toBeNull();
        },
        undefined,
        { refused },
      );
    },
    30_000,
  );

  it("keeps no picture of a puzzle first shown after the form went out", async () => {
    const verify = vi.fn(async () => {});
    await leverPuzzle(
      1,
      () => verify,
      (after, seen) => {
        expect(verify).not.toHaveBeenCalled();
        expect(after).toMatchObject({ kind: "page" });
        expect(seen).toEqual({ posts: 1, presses: 1, picture: null, receipt: false });
      },
      undefined,
      { again: true, quiet: true },
    );
  }, 30_000);

  it("still waits for the receipt when a puzzle shows after the form went out", async () => {
    const verify = vi.fn(async () => {});
    await leverPuzzle(
      1,
      () => verify,
      (_after, seen) => {
        expect(verify).not.toHaveBeenCalled();
        expect(seen).toEqual({ posts: 1, presses: 1, picture: null, receipt: true });
      },
      undefined,
      { slow: true, quiet: true },
    );
  }, 30_000);

  // NS-575: a form that went out says how the site answered: where the page ended, whether it is
  // a new document since the press, and that document's status. Never an address or page text.
  it.each([
    { reply: "receipt", line: { endedOn: "receipt", answer: "new_page", status: 200 } },
    { reply: "form", line: { endedOn: "form", answer: "new_page", status: 422 } },
    // A send the site never answers: the page either holds the read back or still shows the
    // document that was pressed. Both say the site hadn't answered.
    { reply: "none", line: { endedOn: "form", answer: "waiting", status: null } },
  ])(
    "says how Lever answered a form that went out (case %#)",
    async (c) => {
      const host = "jobs.lever.co";
      const path = "/globex/00000000-0000-4000-8000-000000000016";
      const apply = `https://${host}${path}/apply`;
      const lever = `<!doctype html><html><body><form id="application" method="post">
      <label for="first">First name</label><input id="first" name="first" required>
      <button type="button" id="btn-submit">Submit application</button>
      <button type="submit" id="hidden" class="h-captcha" style="display:none" data-sitekey="x">Send</button>
      </form><iframe src="https://newassets.hcaptcha.com/captcha" style="display:none"></iframe>
      <script>
      document.getElementById("btn-submit").onclick = () => document.getElementById("hidden").click();
      </script></body></html>`;
      const context = await browser.newContext();
      let posts = 0;
      try {
        await context.route("**/*", (route) => {
          const request = route.request();
          if (request.url() !== apply) return route.abort();
          if (request.method() !== "POST")
            return route.fulfill({ contentType: "text/html", body: lever });
          posts++;
          // The site never answers the send: the request is left waiting.
          if (c.reply === "none") return;
          if (c.reply === "form")
            return route.fulfill({ status: 422, contentType: "text/html", body: lever });
          return route.fulfill({
            contentType: "text/html",
            body: `<script>history.replaceState({}, "", "${path}/thanks")</script><h3>Application submitted!</h3>`,
          });
        });
        const page = await context.newPage();
        const driver = createGenericDriver({
          page: page as unknown as DriverPage,
          context: context as unknown as GuardContext,
          host,
          checks: {
            isPublicAddress: () => true,
            resolvesPublic: async () => true,
            prohibited: () => false,
          },
          stepTimeoutMs: 4000,
          onClose: async () => {},
        });
        expect((await driver.open(apply)).kind).toBe("form");
        const lines: string[] = [];
        const log = vi.spyOn(console, "log").mockImplementation((line) => {
          lines.push(String(line));
        });
        const after = await driver
          .fillAndSubmit(submitted, [])
          .catch(() => null)
          .finally(() => log.mockRestore());
        expect(posts).toBe(1);
        expect(lines.map((line) => JSON.parse(line))).toEqual([
          {
            msg: "Lever post-click form",
            posted: true,
            checkAsked: 0,
            checkAnswered: "unread",
            sendRefused: 0,
            ...c.line,
            ...(c.reply === "none" && { answer: expect.stringMatching(/^(waiting|same_page)$/) }),
          },
        ]);
        // The values are for a person to read: only the receipt page itself proves a send.
        expect(after !== null && isGenericConfirmation(apply, after)).toBe(c.reply === "receipt");
      } finally {
        await context.close();
      }
    },
    30_000,
  );

  // NS-569: a press that sends nothing says whether Lever's check was asked and whether it
  // answered, as a count and a yes or no. The answer itself never leaves the page.
  it.each([
    {
      asks: 2,
      token: "secret-answer",
      answered: true,
      refused: 0,
      send: "",
      code: "lever_check_answered",
    },
    { asks: 1, token: "", answered: false, refused: 0, send: "", code: "lever_check_unanswered" },
    { asks: 0, token: "", answered: false, refused: 0, send: "", code: "lever_check_never_asked" },
    // The page tries to send the form somewhere else: the guard refuses it, and the line says so.
    // The refused send leaves the browser's own error page, which is never asked: unread.
    {
      asks: 1,
      token: "t",
      answered: "unread",
      refused: 1,
      send: "/globex/other/apply",
      code: "lever_guard_refused",
    },
  ])(
    "says whether Lever's check was asked and answered when the form stays (case %#)",
    async (c) => {
      const host = "jobs.lever.co";
      const path = "/globex/00000000-0000-4000-8000-000000000015";
      const apply = `https://${host}${path}/apply`;
      const service = "https://api.hcaptcha.com/getcaptcha/x";
      const lever = `<!doctype html><html><body><form id="application" method="post">
      <label for="first">First name</label><input id="first" name="first" required>
      <input type="hidden" id="hcaptchaResponseInput" name="h-captcha-response">
      <button type="button" id="btn-submit">Submit application</button>
      <button type="submit" id="hidden" class="h-captcha" style="display:none" data-sitekey="x">Send</button>
      </form><iframe src="https://newassets.hcaptcha.com/captcha" style="display:none"></iframe>
      <script>
      // Asked before the press: never counted.
      fetch("${service}", { method: "POST" }).catch(() => {});
      document.getElementById("btn-submit").onclick = () => {
        for (let i = 0; i < ${c.asks}; i++) fetch("${service}", { method: "POST" }).catch(() => {});
        document.getElementById("hcaptchaResponseInput").value = "${c.token}";
        if ("${c.send}") {
          const form = document.getElementById("application");
          form.action = "${c.send}";
          form.submit();
        }
      };
      </script></body></html>`;
      const context = await browser.newContext();
      let posts = 0;
      try {
        await context.route("**/*", (route) => {
          const request = route.request();
          if (request.url() === service)
            return route.fulfill({
              headers: { "access-control-allow-origin": "*" },
              contentType: "application/json",
              body: "{}",
            });
          if (request.url() !== apply) return route.abort();
          if (request.method() === "POST") posts++;
          return route.fulfill({ contentType: "text/html", body: lever });
        });
        const page = await context.newPage();
        const driver = createGenericDriver({
          page: page as unknown as DriverPage,
          context: context as unknown as GuardContext,
          host,
          checks: {
            isPublicAddress: () => true,
            resolvesPublic: async () => true,
            prohibited: () => false,
          },
          stepTimeoutMs: 4000,
          onClose: async () => {},
        });
        expect((await driver.open(apply)).kind).toBe("form");
        const lines: string[] = [];
        const log = vi.spyOn(console, "log").mockImplementation((line) => {
          lines.push(String(line));
        });
        await driver
          .fillAndSubmit(submitted, [])
          .catch(() => null)
          .finally(() => log.mockRestore());
        expect(posts).toBe(0);
        expect(lines.map((line) => JSON.parse(line))).toEqual([
          {
            msg: "Lever post-click form",
            posted: false,
            checkAsked: c.asks,
            checkAnswered: c.answered,
            sendRefused: c.refused,
          },
        ]);
        // The answer itself is never on the line.
        expect(lines.join("")).not.toContain("secret-answer");
        // NS-562: the same readings as one fixed code, for the application's page.
        expect(await driver.siteAnswer?.()).toBe(c.code);
      } finally {
        await context.close();
      }
    },
    30_000,
  );

  // NS-565: Lever's script sends the form through its hidden submit, so the browser's own check
  // decides first. A field it refuses would stop the send with nothing to see.
  it.each([
    { held: "x", pressed: 0, detail: "invalid:text.patternMismatch" },
    { held: "7", pressed: 1 },
    // A form that skips its own check is pressed as before.
    { held: "x", pressed: 1, form: "novalidate" },
  ] as { held: string; pressed: number; detail?: string; form?: string }[])(
    "asks Lever's form its own check before the press (case %#)",
    async (c) => {
      const host = "jobs.lever.co";
      const path = "/globex/00000000-0000-4000-8000-000000000014";
      const apply = `https://${host}${path}/apply`;
      const lever = `<!doctype html><html><body><form id="application" method="post" ${c.form ?? ""}>
      <label for="first">First name</label><input id="first" name="first" required>
      <label for="code">Referral code</label>
      <input id="code" name="code" pattern="[0-9]+" value="${c.held}">
      <button type="button" id="btn-submit">Submit application</button>
      <button type="submit" id="hidden" class="h-captcha" style="display:none" data-sitekey="x">Send</button>
      </form><iframe src="https://newassets.hcaptcha.com/captcha" style="display:none"></iframe>
      <script>
      document.getElementById("btn-submit").onclick = () => {
        console.log("pressed");
        document.getElementById("hidden").click();
      };
      </script></body></html>`;
      const context = await browser.newContext();
      let posts = 0;
      let presses = 0;
      try {
        await context.route("**/*", (route) => {
          const request = route.request();
          if (request.url() !== apply) return route.abort();
          const post = request.method() === "POST";
          if (post) posts++;
          const body = post
            ? `<script>history.replaceState({}, "", "${path}/thanks")</script><h3>Application submitted!</h3>`
            : lever;
          return route.fulfill({ contentType: "text/html", body });
        });
        const page = await context.newPage();
        page.on("console", (message) => {
          if (message.text() === "pressed") presses++;
        });
        const driver = createGenericDriver({
          page: page as unknown as DriverPage,
          context: context as unknown as GuardContext,
          host,
          checks: {
            isPublicAddress: () => true,
            resolvesPublic: async () => true,
            prohibited: () => false,
          },
          stepTimeoutMs: 8000,
          onClose: async () => {},
        });
        expect((await driver.open(apply)).kind).toBe("form");
        const lines: string[] = [];
        const log = vi.spyOn(console, "log").mockImplementation((line) => {
          lines.push(String(line));
        });
        const after = await driver
          .fillAndSubmit(submitted, [])
          .catch((error: unknown) => error)
          .finally(() => log.mockRestore());
        expect({ presses, posts }).toEqual({ presses: c.pressed, posts: c.pressed });
        if (c.pressed === 1) {
          expect(isGenericConfirmation(apply, after as never)).toBe(true);
          return;
        }
        expect(after).toBeInstanceOf(Error);
        // The stop names the kind and the check's own reason, never the field or what it held.
        expect(lines.map((line) => JSON.parse(line))).toEqual([
          {
            msg: "Generic pre-click stop",
            hostKind: "generic",
            stage: "form_validity",
            detail: c.detail,
            errorClass: "DriverError",
          },
        ]);
      } finally {
        await context.close();
      }
    },
    30_000,
  );

  // NS-597: in a window a person can type into the form while the last checks run.
  it.each([
    { typed: "", pressed: 1 },
    { typed: "x", pressed: 0 },
  ])(
    "reads the typed values once more right before the press in a visible window (typed '$typed')",
    async (c) => {
      const host = "jobs.lever.co";
      const path = "/globex/00000000-0000-4000-8000-000000000015";
      const apply = `https://${host}${path}/apply`;
      const lever = `<!doctype html><html><body><form id="application" method="post">
      <label for="first">First name</label><input id="first" name="first" required>
      <button type="button" id="btn-submit">Submit application</button>
      <button type="submit" id="hidden" class="h-captcha" style="display:none" data-sitekey="x">Send</button>
      </form><iframe src="https://newassets.hcaptcha.com/captcha" style="display:none"></iframe>
      <script>
      document.getElementById("btn-submit").onclick = () => document.getElementById("hidden").click();
      </script></body></html>`;
      const context = await browser.newContext();
      let posts = 0;
      try {
        await context.route("**/*", (route) => {
          const request = route.request();
          if (request.url() !== apply) return route.abort();
          const post = request.method() === "POST";
          if (post) posts++;
          const body = post
            ? `<script>history.replaceState({}, "", "${path}/thanks")</script><h3>Application submitted!</h3>`
            : lever;
          return route.fulfill({ contentType: "text/html", body });
        });
        const page = await context.newPage();
        const driver = createGenericDriver({
          page: page as unknown as DriverPage,
          context: context as unknown as GuardContext,
          host,
          checks: {
            isPublicAddress: () => true,
            resolvesPublic: async () => true,
            prohibited: () => false,
          },
          stepTimeoutMs: 8000,
          visible: true,
          onClose: async () => {},
        });
        expect((await driver.open(apply)).kind).toBe("form");
        const lines: string[] = [];
        const log = vi.spyOn(console, "log").mockImplementation((line) => {
          lines.push(String(line));
        });
        const after = await driver
          // The gate's last step stands in for the person: a key lands in the focused field.
          .fillAndSubmit(submitted, [], async () => {
            if (c.typed) await page.locator("#first").pressSequentially(c.typed);
          })
          .catch((error: unknown) => error)
          .finally(() => log.mockRestore());
        expect(posts).toBe(c.pressed);
        if (c.pressed === 1) return;
        expect(after).toBeInstanceOf(Error);
        expect(lines.map((line) => JSON.parse(line))).toEqual([
          {
            msg: "Generic pre-click stop",
            hostKind: "generic",
            stage: "readback_before_press",
            detail: "text",
            errorClass: "DriverError",
          },
        ]);
      } finally {
        await context.close();
      }
    },
    30_000,
  );

  it("doesn't count a required box that Lever's script clears at the click", async () => {
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      const read = async (boxes: string) => {
        await page.setContent(`<form><input name="first" required value="A">${boxes}</form>`);
        return invalidKinds(await page.evaluate(readInvalid, 0));
      };
      const box = (name: string, more = "") =>
        `<input type="checkbox" name="${name}" required ${more}>`;
      // One box of the group ticked, and a group in a hidden section: neither stops the send.
      expect(await read(`${box("g", "checked")}${box("g")}`)).toEqual([]);
      expect(await read(`<div class="hidden" style="display:none">${box("h")}</div>`)).toEqual([]);
      // No box of a shown group ticked: the send would stop. So would a ticked box of another group.
      expect(await read(`${box("g")}${box("g")}`)).toEqual(["checkbox.valueMissing"]);
      expect(await read(`${box("g")}${box("other", "checked")}`)).toEqual([
        "checkbox.valueMissing",
      ]);
      // No such form.
      expect(invalidKinds(await page.evaluate(readInvalid, 3))).toBeNull();
    } finally {
      await context.close();
    }
  }, 15_000);

  it("stops at Lever's puzzle, with nothing sent, when nobody passes it", async () => {
    const verify = vi.fn(async () => {});
    await leverPuzzle(
      1,
      () => verify,
      (after, seen) => {
        expect(after).toEqual({ kind: "challenge", challenge: "captcha" });
        expect(verify).toHaveBeenCalledTimes(1);
        expect(seen).toEqual({ posts: 0, presses: 1, picture: null, receipt: false });
      },
    );
  }, 30_000);

  it.each([{ nested: false }, { nested: true }])(
    "relays a signed-in person's click to Lever's puzzle alone (nested: $nested)",
    async (shape) => {
      const candidate = `synthetic-lever-test-${randomUUID()}`;
      const applicationId = randomUUID();
      await leverPuzzle(
        1,
        (page) =>
          liveVerification(page, { candidateId: candidate, applicationId }, "jobs.lever.co"),
        (_after, seen) =>
          expect(seen).toEqual({ posts: 1, presses: 1, picture: null, receipt: true }),
        async () => {
          const id = await vi.waitFor(
            async () => {
              const [entry] = (await listVerifications(candidate)) as {
                id: string;
                site?: string;
              }[];
              expect(entry).toMatchObject({ kind: "captcha", applicationId, site: "Lever" });
              return entry?.id ?? "";
            },
            { timeout: 10_000, interval: 100 },
          );
          const view = await verificationAction(candidate, id, "session", { action: "view" });
          expect(view).toMatchObject({ image: expect.stringMatching(/^\/9j/) });
          const { ticket } = view as { ticket: string };
          expect(
            await verificationAction(candidate, id, "session", {
              action: "click",
              ticket,
              x: 0.5,
              y: 0.5,
            }),
          ).toEqual({ clicked: true });
        },
        shape,
      );
    },
    30_000,
  );

  it("selects and verifies the last of 249 countries before submitting", async () => {
    const choices = Array.from({ length: 248 }, (_, i) => `<option>Place ${i}</option>`).join("");
    const country = `<label for="country">Country / Region *</label>
      <select id="country" name="country" required><option value="">Choose</option>
      ${choices}<option value="ca">Canada</option></select>`;
    const html = HTML.replace("<button", `${country}<button`).replace(
      "event.preventDefault();",
      "event.preventDefault(); if (document.getElementById('country').value !== 'ca') return;",
    );
    await fixture({ [APPLY]: html }, async (driver) => {
      const opened = await driver.open(APPLY);
      expect(opened.kind === "form" && opened.page.fields[1]?.options[248]).toBe("Canada");
      const after = await driver.fillAndSubmit(
        [...submitted, { locator: "country", kind: "select", value: "Canada", optionIndex: 248 }],
        [],
      );
      expect(isGenericConfirmation(APPLY, after)).toBe(true);
    });
  }, 15_000);

  it("reads a late link, passes a search bar, follows a manual route, and submits only the final form once", async () => {
    const manual = `${APPLY}/manual`;
    await fixture(
      {
        [posting]: `<form><input type="search"><button>Search</button></form>
        <script>setTimeout(()=>document.body.insertAdjacentHTML("beforeend",'<a href="/jobs/42/apply" target="_blank">Apply for this job</a>'),50)</script>`,
        [APPLY]: `<button type="button" data-href="/jobs/42/apply/manual" onclick="location.href='/unsafe'">Apply manually</button>`,
        [manual]: HTML,
      },
      async (driver, visits) => {
        expect(await driver.open(posting)).toMatchObject({ kind: "form", url: manual });
        expect(visits).toEqual([posting, APPLY, manual].map((url) => `GET ${url}`));
        let presses = 0;
        const after = await driver.fillAndSubmit(submitted, [], async () => {
          presses++;
        });
        expect(presses).toBe(1);
        expect(isGenericConfirmation(posting, after)).toBe(true);
      },
    );
  }, 15_000);

  it.each([
    '<form method="GET" action="/jobs/42/apply" onsubmit="location.href=\'/wrong\'"><button>Apply to this job</button></form>',
    '<iframe title="Job application form" src="/jobs/42/apply"></iframe>',
  ])(
    "reads a same-job entry and submits from the standalone page once: %s",
    async (html) => {
      await fixture({ [posting]: html, [APPLY]: HTML }, async (driver, visits) => {
        expect(await driver.open(posting)).toMatchObject({ kind: "form", url: APPLY });
        expect(visits.every((v) => v === `GET ${posting}` || v === `GET ${APPLY}`)).toBe(true);
        let presses = 0;
        const after = await driver.fillAndSubmit(submitted, [], async () => {
          presses++;
        });
        expect(presses).toBe(1);
        expect(isGenericConfirmation(posting, after)).toBe(true);
      });
    },
    15000,
  );
  it.each([
    '<form action="/jobs/42/apply"><input type=hidden name=role value=43><button>Apply</button></form>',
    '<form action="/jobs/42/apply"><button formmethod="post">Apply</button></form>',
    '<form action="/jobs/42/apply"><button>Apply</button></form><a href="/jobs/42/application">Apply now</a>',
    '<iframe title="Application" src="/jobs/43/apply"></iframe>',
  ])(
    "does not navigate to an unverified action: %s",
    async (html) => {
      await fixture({ [posting]: html }, async (driver, visits) => {
        expect(await driver.open(posting)).toMatchObject({ kind: "page", url: posting });
        expect(visits).not.toContain(`GET ${APPLY}`);
        expect(visits.some((v) => v.startsWith("POST"))).toBe(false);
      });
    },
    15000,
  );

  it("waits for an application tab to render after a fragment navigation", async () => {
    await fixture(
      {
        [posting]: `<a href="#application">Apply now</a>
      <script>window.addEventListener('hashchange',()=>setTimeout(()=>document.body.innerHTML='<form method="post"><input name="name"><button>Submit</button></form>',50))</script>`,
      },
      async (driver, visits) => {
        expect(await driver.open(posting)).toMatchObject({
          kind: "form",
          url: `${posting}#application`,
        });
        expect(visits).toEqual([`GET ${posting}`]);
      },
    );
  }, 15_000);
  it("never presses a form action or runs a script-only Apply handler", async () => {
    await fixture(
      {
        [posting]: `<form action="/jobs/42/apply" method="post"><button>Apply</button></form>
       <a hidden href="/jobs/42/apply">Apply</a><button onclick="location.href='/unsafe'">Apply now</button>`,
      },
      async (driver, visits) => {
        expect((await driver.open(posting)).kind).toBe("page");
        expect(visits).toEqual([`GET ${posting}`]);
      },
    );
  });
  it("stops at a challenge even when another application link is visible", async () => {
    await fixture(
      {
        [posting]: `<a href="/jobs/42/apply">Apply</a>`,
        [APPLY]: `<div class="h-captcha">Check</div><a href="/jobs/42/apply/manual">Apply manually</a>`,
      },
      async (driver, visits) => {
        expect(await driver.open(posting)).toEqual({ kind: "challenge", challenge: "captcha" });
        expect(visits.length).toBe(2);
      },
    );
  });
  it("cannot take an in-place success message for a new receipt just because the entry URL changed", async () => {
    await fixture(
      {
        [posting]: `<a href="/jobs/42/apply">Apply</a>`,
        [APPLY]: HTML.replace("history.pushState({}, '', '/jobs/42/thanks');", ""),
      },
      async (driver) => {
        expect((await driver.open(posting)).kind).toBe("form");
        expect(isGenericConfirmation(posting, await driver.fillAndSubmit(submitted, []))).toBe(
          false,
        );
      },
    );
  }, 15_000);
});
