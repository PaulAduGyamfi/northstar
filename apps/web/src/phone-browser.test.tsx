import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import tailwind from "@tailwindcss/postcss";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import postcss from "postcss";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { JobDescription } from "../app/jobs/[id]/job-description";
import { JobListItem } from "../app/jobs/job-list-item";
import { OutreachPeople } from "../app/pipeline/[id]/outreach-people";
import { ApplicationsView } from "../app/pipeline/applications-view";
import { NO_DESCRIPTION } from "./job-page";
import { deadProxy } from "./test/dead-proxy.js";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

async function webStyles() {
  const app = resolve(import.meta.dirname, "../app");
  const css = (file: string) => readFileSync(resolve(app, file), "utf8");
  const utilities = await postcss([tailwind({ base: app })]).process(css("tailwind.css"), {
    from: resolve(app, "tailwind.css"),
  });
  return (
    ["globals.css", "workspace.css", "applications.css", "job-grade.css"].map(css).join("\n") +
    utilities.css
  );
}

it("keeps every Applications switch inside the phone without sideways scrolling", async () => {
  const styles = await webStyles();
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    for (const view of ["live", "queue", "list"] as const) {
      const html = renderToStaticMarkup(
        <ApplicationsView
          initial={[]}
          initialView={view}
          initialChip="all"
          pollPath="/api/applications"
        />,
      );
      await page.setContent(
        `<!doctype html><style>${styles}</style><main style="padding: 16px">${html}</main>`,
      );
      for (const width of [320, 390, 1280]) {
        await page.setViewportSize({ width, height: 840 });
        const sizes = await page.locator(".segmented").evaluate((el) => ({
          total: document.documentElement.scrollWidth,
          switchWidth: el.scrollWidth,
          available: el.clientWidth,
          end: el.getBoundingClientRect().right,
          buttons: el.querySelectorAll("button").length,
        }));
        expect(sizes.buttons).toBe(3);
        expect(sizes.total).toBeLessThanOrEqual(width);
        expect(sizes.end).toBeLessThanOrEqual(width);
        expect(sizes.switchWidth).toBeLessThanOrEqual(sizes.available);
      }
    }
  } finally {
    await browser.close();
  }
}, 30000);

it("keeps contact fields aligned and the longest role readable on narrow and wide screens", async () => {
  const styles = await webStyles();
  const html = renderToStaticMarkup(
    <OutreachPeople
      applicationId="example"
      targets={[]}
      ended={false}
      canDraft={false}
      outcomes={{}}
    />,
  );
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent(
      `<!doctype html><style>${styles}</style><header class="top-bar"></header><main class="page"><div class="card application-page">${html}</div></main>`,
    );
    await page.getByRole("combobox").selectOption("connection");
    for (const width of [320, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 860 });
      const { first, last, role, email, add, overflow, fits } = await page
        .locator("form")
        .evaluate((form) => {
          const [first, last, role, email, add] = form.querySelectorAll("input, select, button");
          if (!first || !last || !(role instanceof HTMLSelectElement) || !email || !add)
            throw new Error("Missing contact field");
          const style = getComputedStyle(role);
          const context = document.createElement("canvas").getContext("2d");
          if (!context) throw new Error("Cannot measure role");
          context.font = style.font;
          const labelWidth = context.measureText(role.selectedOptions[0]?.text ?? "").width;
          const available =
            role.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          return {
            first: first.getBoundingClientRect(),
            last: last.getBoundingClientRect(),
            role: role.getBoundingClientRect(),
            email: email.getBoundingClientRect(),
            add: add.getBoundingClientRect(),
            overflow: form.scrollWidth - form.clientWidth,
            fits: labelWidth <= available,
          };
        });
      expect(overflow).toBeLessThanOrEqual(0);
      expect(first.left).toBe(email.left);
      expect(add.right).toBe(role.right);
      expect(fits).toBe(true);
      expect(add.height).toBeGreaterThanOrEqual(44);
      if (width >= 768) {
        expect(email.right).toBe(last.right);
        expect(add.top).toBe(email.top);
        expect(add.left).toBe(role.left);
      } else {
        expect(add.left).toBe(email.left);
        expect(add.top).toBeGreaterThan(email.bottom);
      }
    }
  } finally {
    await browser.close();
  }
}, 30000);

it("keeps short and missing job descriptions simple", () => {
  expect(renderToStaticMarkup(<JobDescription lines={[]} />)).toContain(NO_DESCRIPTION);
  expect(
    renderToStaticMarkup(<JobDescription lines={["Requirements", "First aid training."]} />),
  ).not.toContain("<nav");
});

it("lets readers jump between job sections by keyboard on phones and desktop", async () => {
  const styles = await webStyles();
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(3000);
    const html = renderToStaticMarkup(
      <JobDescription
        lines={[
          "What you’ll do",
          "•Plan events •Coordinate schedules",
          "Benefits",
          "<em>Training</em>",
          "Work schedule",
          "x".repeat(200),
          "Benefits",
          "Paid time off.",
        ]}
      />,
    );
    await page.route("https://example.com/jobs/1", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><style>${styles}</style><main class="page"><div class="card job-page">${html}</div></main>`,
      }),
    );
    await page.goto("https://example.com/jobs/1");
    expect(await page.getByRole("listitem").count()).toBe(2);
    expect(await page.locator(".job-description em").count()).toBe(0);
    expect(await page.getByText("<em>Training</em>").isVisible()).toBe(true);
    const summary = page.locator(".job-reader summary");
    const links = page.getByRole("link", { name: "Benefits" });
    for (const width of [320, 390, 860, 1280]) {
      await page.setViewportSize({ width, height: 720 });
      const mobile = width < 860;
      expect(await summary.isVisible()).toBe(mobile);
      if (mobile) {
        await summary.press("Enter");
        expect(await summary.evaluate((el) => getComputedStyle(el, "::before").content)).toBe(
          "none",
        );
      }
      expect(await links.count()).toBe(2);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      await links.last().press("Enter");
      await page.locator("h3:target:focus").waitFor();
      expect(await page.locator("h3:target + p").textContent()).toBe("Paid time off.");
      await page.getByRole("link", { name: "Back to the description" }).press("Enter");
      await page.locator("#about-the-job:target:focus").waitFor();
      if (mobile) await summary.press("Enter");
    }
  } finally {
    await browser.close();
  }
}, 30000);

async function browserBundle(contents: string) {
  const bundle = await build({
    stdin: {
      contents,
      loader: "tsx",
      resolveDir: resolve(import.meta.dirname, ".."),
    },
    jsx: "automatic",
    bundle: true,
    loader: { ".module.css": "empty" },
    write: false,
    plugins: [
      {
        name: "offline-router",
        setup(builder) {
          builder.onResolve({ filter: /^next\/(navigation|link)$/ }, () => ({
            path: "router",
            namespace: "mock",
          }));
          builder.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
            contents:
              'const router = { refresh() { window.dispatchEvent(new Event("test-refresh")); return window.pendingRefresh; } }; export const useRouter=()=>router; export default "a";',
          }));
        },
      },
    ],
  });
  return bundle.outputFiles[0]?.text;
}

it("opens options for one job and requires a separate decision before retrying a possible send", async () => {
  const content = await browserBundle(`
    import { createRoot } from "react-dom/client";
    import { NeedsYourHands } from "./app/needs-your-hands";
    import { handoffCards } from "./src/handoffs";
    const item = { ats: "generic", company: "Example", applyUrl: "https://example.com/jobs" };
    const cards = handoffCards([
      {...item, handoffId: "a", applicationId: "one", jobTitle: "Editor", reason: "login", pressed: false},
      {...item, handoffId: "b", applicationId: "two", jobTitle: "Writer", reason: "no_confirmation", pressed: true}
    ], false);
    createRoot(document.body).render(<NeedsYourHands cards={cards} />);
  `);
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 720 } });
    page.setDefaultTimeout(3000);
    await page.evaluate(() => {
      const calls: unknown[] = [];
      Object.assign(window, { calls });
      window.fetch = async (url, init) => {
        calls.push([url, init?.method, JSON.parse(String(init?.body))]);
        return Response.json({});
      };
    });
    await page.addScriptTag({ content });
    const editor = page.getByRole("button", { name: /Other options: Editor/ });
    await editor.press("Enter");
    expect(await page.locator("#finish-options-a").isVisible()).toBe(true);
    await page.getByRole("button", { name: /Other options: Writer/ }).press("Space");
    expect(await editor.getAttribute("aria-expanded")).toBe("false");
    expect(await page.locator("#finish-options-b").isVisible()).toBe(true);
    const retry = page.getByRole("button", { name: /Prepare again: Writer/ });
    expect(await retry.getAttribute("aria-describedby")).toBe("finish-warning-b");
    expect(await page.locator("#finish-warning-b").innerText()).toContain("avoid applying twice");
    await retry.press("Enter");
    await page.locator('[role="alert"]:focus').waitFor();
    expect(await page.locator("#finish-options-b").isVisible()).toBe(false);
    await page.getByRole("button", { name: "Not yet" }).press("Enter");
    expect(await retry.evaluate((el) => el === document.activeElement)).toBe(true);
    await retry.press("Enter");
    expect(await page.evaluate("window.calls")).toEqual([]);
    await page.getByRole("button", { name: "Yes, prepare it again" }).click();
    expect(await page.evaluate("window.calls")).toEqual([
      ["/api/handoffs/retry", "POST", { handoffId: "b", notSent: true }],
    ]);
  } finally {
    await browser.close();
  }
}, 30000);

it("keeps Activity usable with the sky moving, paused, offscreen or reduced", async () => {
  const styles = await webStyles();
  const content = await browserBundle(`
    import {createRoot} from "react-dom/client";
    import {ActivityHeader} from "./app/activity-header";
    createRoot(document.querySelector("main")).render(
      <ActivityHeader mode="Automatic sending on" working />
    );
  `);
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 720 } });
    page.setDefaultTimeout(3000);
    await page.setContent(
      `<!doctype html><style>${styles}</style><main class="page" style="min-height:200vh"></main>`,
    );
    await page.addScriptTag({ content });
    const header = page.locator(".activity-command");
    const spin = page.getByRole("button", { name: "Spin Northstar" });
    const progress = page.getByRole("link", { name: "See progress" });
    const motion = () =>
      header.evaluate((el) =>
        el
          .getAnimations({ subtree: true })
          .filter((a) => a instanceof CSSAnimation)
          .map((a) => a.playState),
      );
    const scrollAwayAndBack = async () => {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await page.locator('.activity-command[data-motion="paused"]').waitFor();
      expect(new Set(await motion())).toEqual(new Set(["paused"]));
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator('.activity-command[data-motion="running"]').waitFor();
    };
    await spin.waitFor();
    expect(await progress.getAttribute("href")).toBe("/pipeline?view=live");
    expect(await progress.getAttribute("data-working")).toBe("true");
    expect(await header.getByText("Automatic sending on").isVisible()).toBe(true);
    expect(
      await header.getByRole("link", { name: /Automatic sending on/ }).getAttribute("href"),
    ).toBe("/health#pause-or-resume");
    expect(await header.getByText("Pause sky", { exact: false }).isVisible()).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    expect(await motion()).toContain("running");
    await scrollAwayAndBack();
    expect(await motion()).toContain("running");
    await spin.press("Enter");
    await page.waitForFunction(() =>
      document
        .getAnimations()
        .some((a) => a instanceof CSSAnimation && a.animationName === "activity-spin"),
    );
    await page.getByRole("button", { name: "Pause sky animation" }).click();
    expect(new Set(await motion())).toEqual(new Set(["paused"]));
    await scrollAwayAndBack();
    expect(new Set(await motion())).toEqual(new Set(["paused"]));
    await page.getByRole("button", { name: "Resume sky animation" }).click();
    expect(await motion()).toContain("running");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await motion()).toEqual([]);
    expect(await header.getByRole("button").count()).toBe(0);
    expect(await progress.isVisible()).toBe(true);
  } finally {
    await browser.close();
  }
}, 30000);

it("times each active application step from its saved start and stops when help is needed", async () => {
  const styles = await webStyles();
  const content = await browserBundle(`
    import {createRoot} from "react-dom/client";
    import {flushSync} from "react-dom";
    import {ApplicationRow} from "./src/application-row";
    const root = createRoot(document.querySelector("main"));
    const app = {applicationId:"test", jobTitle:"Designer", company:"Example Studio",
      status:"queued", fitScore:86, fitBand:"queue", updatedAt:"2026-12-11T15:00:00Z"};
    window.addEventListener("test-step", ({detail}) => {
      flushSync(() => root.render(<ApplicationRow app={{...app, progress:detail}} now={Date.now()} />));
    });
  `);
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 320, height: 840 } });
    page.setDefaultTimeout(3000);
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.clock.install({ time: new Date("2026-12-11T15:00:00Z") });
    await page.clock.pauseAt(new Date("2026-12-11T15:01:00Z"));
    await page.setContent(
      `<!doctype html><style>${styles}</style><main style="padding:16px"></main>`,
    );
    await page.addScriptTag({ content });
    const show = (step: string, stepStartedAt?: string) =>
      page.evaluate((detail) => window.dispatchEvent(new CustomEvent("test-step", { detail })), {
        step,
        stepStartedAt,
        needs: null,
      });
    const timer = page.getByRole("timer");
    const elapsed = (text: string) => timer.locator("time").filter({ hasText: text }).waitFor();
    const started = "2026-12-11T15:00:02Z";
    await show("tailoring", started);
    await page.getByText("Tailoring your resume").waitFor();
    await elapsed("00:58");
    expect(await timer.getAttribute("aria-live")).toBe("off");
    await page.clock.runFor(2000);
    await elapsed("01:00");
    await show("tailoring", started);
    await page.clock.runFor(1000);
    await elapsed("01:01");
    await show("filling", "2026-12-11T15:01:02Z");
    await elapsed("00:01");
    await page.clock.fastForward(3_600_000);
    await elapsed("01:00:01");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      320,
    );
    await show("needs_you");
    expect(await timer.count()).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}, 30000);

it("refreshes the page and drawer past 30 minutes and follows the next step without a reload", async () => {
  const content = await browserBundle(`
    import {createRoot} from "react-dom/client";
    import {PeekDrawer} from "./app/peek-drawer";
    import {RefreshWhileWorking} from "./app/refresh-while-working";
    const root = createRoot(document.body);
    root.render(<><RefreshWhileWorking/><PeekDrawer applicationId="one" onClose={() => {}}/></>);
  `);
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(5000);
    await page.clock.install({ time: new Date("2026-12-11T15:00:00Z") });
    await page.clock.pauseAt(new Date("2026-12-11T15:01:00Z"));
    await page.evaluate(() => {
      const counts = { page: 0, drawer: 0 };
      Object.assign(window, { counts });
      window.addEventListener("test-refresh", () => counts.page++);
      const createdAt = new Date().toISOString();
      window.fetch = async () => {
        counts.drawer++;
        if (counts.drawer === 361) return new Response(null, { status: 503 });
        const step =
          counts.drawer <= 361 ? "tailoring" : counts.drawer === 362 ? "filling" : "waiting";
        const stepStartedAt = step === "tailoring" ? createdAt : new Date().toISOString();
        return Response.json({
          application: {
            applicationId: "one",
            status: step === "waiting" ? "awaiting_approval" : "queued",
            jobTitle: "Designer",
            company: "Example Studio",
            ats: null,
            fitScore: null,
            fitBand: null,
            createdAt,
            updatedAt: stepStartedAt,
            progress: { step, stepStartedAt, needs: null },
          },
          items: [],
        });
      };
    });
    await page.addScriptTag({ content });
    const counts = () => page.evaluate<{ page: number; drawer: number }>("window.counts");
    const timer = page.getByRole("timer").locator("time");
    await timer.waitFor();
    await page.clock.runFor(1_805_000);
    expect((await counts()).drawer).toBe(362);
    await page.getByText("Filling in the form", { exact: true }).first().waitFor();
    await timer.filter({ hasText: "00:00" }).waitFor();
    await page.clock.runFor(5000);
    await timer.waitFor({ state: "detached" });
    // Pending React transitions may skip a tick. The page keeps checking
    // while the drawer, now waiting for approval, stays still.
    await page.clock.runFor(600_000);
    expect((await counts()).page).toBeGreaterThan(360);
    expect((await counts()).drawer).toBe(363);
    // Leave a route refresh in flight. Subsequent ticks must not pile up.
    await page.evaluate(() => {
      Object.assign(window, { pendingRefresh: new Promise(() => {}) });
    });
    await page.clock.runFor(10_000);
    const pending = await counts();
    await page.clock.runFor(15_000);
    expect(await counts()).toEqual(pending);
  } finally {
    await browser.close();
  }
}, 30000);

it("stars, cancels removal, removes and restores one queue item", async () => {
  const content = await browserBundle(`import {createRoot} from "react-dom/client";
    import {QueueActions} from "./app/queue-actions";
    createRoot(document.body).render(<QueueActions applicationId="test" kept={false} canStar />);`);
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    page.setDefaultTimeout(2500);
    await page.evaluate(() => {
      const calls: unknown[] = [];
      Object.assign(window, { calls });
      window.fetch = async (url, init) => {
        const path = String(url);
        calls.push([path, init?.method, JSON.parse(String(init?.body))]);
        return Response.json(
          path.endsWith("/keep")
            ? { kept: true }
            : { result: path.endsWith("/remove") ? "removed" : "put_back" },
        );
      };
    });
    await page.addScriptTag({ content });
    const button = (name: string) => page.getByRole("button", { name, exact: true });
    await button("Star it").click();
    expect(await button("Take the star off").getAttribute("aria-pressed")).toBe("true");
    await button("Remove from queue").click();
    await button("Not now").click();
    await button("Remove from queue").click();
    await button("Yes, remove it").click();
    await button("Put it back").click();
    await page.getByText(/Back in your queue/).waitFor();
    expect(await page.getByText(/^Removed\./).count()).toBe(0);
    const id = { applicationId: "test" };
    expect(await page.evaluate("window.calls")).toEqual([
      ["/api/applications/keep", "POST", { ...id, kept: true }],
      ["/api/applications/remove", "POST", id],
      ["/api/applications/put-back", "POST", id],
    ]);
  } finally {
    await browser.close();
  }
}, 15000);

it("puts Review alongside live counts before the list and keeps waiting distinct from active", async () => {
  const styles = await webStyles();
  const example = {
    applicationId: "example",
    company: "Example",
    ats: null,
    jobTitle: "Designer",
    fitScore: 92,
    fitBand: "queue",
    status: "queued",
    progress: { step: "tailoring", needs: null },
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-02T00:00:00Z",
  } as const;
  const html = renderToStaticMarkup(
    <ApplicationsView
      initial={[
        example,
        {
          ...example,
          applicationId: "next",
          company: "Second example",
          status: "needs_human",
          progress: { step: "your_hands", needs: null },
        },
      ]}
      initialView="live"
      initialChip="all"
      pollPath="/api/applications"
    >
      <div className="workspace-heading">
        <div className="activity-heading">
          <a className="mode-link" href="/approvals">
            Review 1 waiting for your OK
          </a>
        </div>
        <details className="fold">
          <summary>View options</summary>
        </details>
      </div>
    </ApplicationsView>,
  );
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent(
      `<!doctype html><style>${styles}</style><main class="page page-wide">${html}</main>`,
    );
    const orbit = page.locator(".live-cluster");
    await page.locator(".live-stage").evaluate((el) => el.setAttribute("data-motion", "running"));
    const star = page.locator(".live-centre");
    const motion = () => star.evaluate((el) => getComputedStyle(el, "::before").animationName);
    expect(await motion()).toBe("live-drift");
    await page.emulateMedia({ reducedMotion: "reduce" });
    expect(await motion()).toBe("none");
    const [lead, other] = await orbit.locator(".live-mark").all();
    if (!lead || !other) throw new Error("Expected both companies");
    const caption = (link: typeof lead) =>
      link.evaluate((el) => getComputedStyle(el, "::after").content);
    expect(await caption(lead)).toContain("Example · Tailoring your resume");
    await other.hover();
    expect(await caption(other)).toContain("Second example");
    expect(await caption(lead)).toBe("none");
    await page.mouse.move(0, 0);
    await lead.focus();
    await page.keyboard.press("Tab");
    expect(await caption(other)).toContain("Second example");
    expect(await caption(lead)).toBe("none");
    const circle = () => orbit.evaluate((el) => getComputedStyle(el, "::before").content);
    expect(await orbit.getAttribute("data-count")).toBe("2");
    expect(await circle()).not.toBe("none");
    for (const count of ["0", "1"]) {
      await orbit.evaluate((el, n) => el.setAttribute("data-count", n), count);
      expect(await circle()).toBe("none");
    }
    await orbit.evaluate((el) => el.setAttribute("data-count", "2"));
    for (const width of [320, 390, 1024, 1280]) {
      await page.setViewportSize({ width, height: 840 });
      const review = page.locator(".mode-link");
      await review.click({ trial: true, timeout: 2000 });
      const box = await review.boundingBox();
      expect((box?.y ?? Infinity) + (box?.height ?? 0)).toBeLessThanOrEqual(
        (await page.locator("#live-rows").boundingBox())?.y ?? 0,
      );
      for (const company of await orbit.locator(".live-mark").all()) {
        await company.click({ trial: true, timeout: 2000 });
      }
      const waiting = page.locator(".live-centre").getByText("1 needs you");
      expect((await waiting.boundingBox())?.height).toBeGreaterThan(10);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
      if (width >= 1024)
        expect((await page.locator(".live-stage").boundingBox())?.height).toBeLessThan(315);
    }
  } finally {
    await browser.close();
  }
}, 30000);

it("keeps fit visible before hydration and leaves no empty action column", async () => {
  const styles = await webStyles();
  const job = {
    rank: 1,
    title: "Program manager",
    company: "Example",
    remote: null,
    location: null,
    url: null,
    ageHours: 2,
    fit: { score: 86, band: "queue" as const, reason: null, stretch: false },
  };
  const html = renderToStaticMarkup(
    <ul className="job-list">
      <JobListItem block={null} job={job} />
      <JobListItem block={null} job={{ ...job, id: "ready", application: null }} />
    </ul>,
  );
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true, reducedMotion: "no-preference" });
    await page.setContent(`<!doctype html><style>${styles}</style><main>${html}</main>`);
    const rows = page.locator(".job-list-item");
    const edge = await rows
      .first()
      .evaluate(
        (el) =>
          el.getBoundingClientRect().right -
          (el.querySelector(".job-grade")?.getBoundingClientRect().right ?? 0),
      );
    expect(edge).toBeLessThan(25);
    expect(await rows.first().locator("button").count()).toBe(0);
    expect(
      await rows
        .last()
        .getByRole("button", { name: /Prepare/ })
        .isVisible(),
    ).toBe(true);
    for (const ring of await rows.locator(".grade-fill").all()) {
      expect(
        await ring.evaluate((el) => Number.parseFloat(getComputedStyle(el).strokeDasharray)),
      ).toBeGreaterThan(75);
    }
  } finally {
    await browser.close();
  }
}, 30000);

it("keeps both source labels, fit evidence and actions usable on a narrow Jobs row", async () => {
  const styles = await webStyles();
  const html = renderToStaticMarkup(
    <ul className="job-list">
      <JobListItem
        block={null}
        job={{
          id: "sample",
          rank: 1,
          saved: true,
          linkedin: true,
          // NS-484: the second label ("From an alert") shows only for a job an alert email brought.
          alert: { postingId: "1001", seen: "2026-12-15T12:00:00Z" },
          state: "ready",
          application: null,
          title: "Director of community partnerships and public programs",
          company: "Example".repeat(10),
          remote: "hybrid",
          location: "Portland, OR",
          ageHours: 10,
          url: "https://jobs.example.com/posting",
          fit: { score: 85, band: "queue", reason: "ok", stretch: false },
          why: {
            title: "exact",
            levelMismatch: false,
            pay: "ok",
            place: "ok",
            mustHave: { matched: 1, total: 1 },
            missing: [],
            dealbreaker: false,
          },
        }}
      />
    </ul>,
  );
  const browser = await chromium.launch({ proxy: { server: await deadProxy() } });
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent(
      `<!doctype html><style>${styles}</style><main style="padding: 16px">${html}</main>`,
    );
    for (const width of [320, 390, 1280]) {
      await page.setViewportSize({ width, height: 840 });
      const row = page.locator(".job-list-item");
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const actions = row.locator("a, summary, button");
      expect(await actions.count()).toBe(5);
      for (const action of await actions.all()) await action.click({ trial: true, timeout: 1500 });
      const why = row.locator("summary");
      await why.press("Enter");
      expect(await row.getByLabel("Why this score").isVisible()).toBe(true);
      expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await why.press("Enter");
    }
  } finally {
    await browser.close();
  }
}, 30000);
