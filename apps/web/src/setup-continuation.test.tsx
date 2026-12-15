import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import ActivityPage from "../app/page";
import { mainSetup, SetupBody, type SetupView, setupChecklist } from "./setup";
import { todayMain } from "./today";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "x".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh() {} }), usePathname: () => "/" }));

const complete = Object.fromEntries(
  Object.keys(SetupBody.shape).map((key) => [key, true]),
) as SetupView;

function next(facts: SetupView) {
  const left = mainSetup(setupChecklist(facts));
  return todayMain(left.length, 0, 0, left[0]?.key ?? null);
}

async function render(facts: SetupView | null) {
  vi.stubGlobal("fetch", async (input: string) => {
    const path = new URL(input).pathname;
    if (path === "/me") return Response.json({ user: "paul" });
    if (path === "/setup" && facts) return Response.json(facts);
    return new Response(null, { status: 503 });
  });
  return renderToStaticMarkup(await ActivityPage());
}

afterEach(() => vi.unstubAllGlobals());

describe("setup continuation from Activity", () => {
  it.each([
    ["resume", "/settings/resume"],
    ["contact", "/settings/contact"],
    ["address", "/settings/contact#address"],
    ["factualAnswers", "/settings/answers"],
    ["preferences", "/settings/jobs"],
    ["companySource", "/settings/companies"],
    ["findingJobs", "/settings/features"],
    ["preparing", "/settings/features"],
    ["sending", "/settings/features"],
    ["running", "/health"],
  ] as const)("opens the unfinished %s step directly", (key, href) => {
    expect(next({ ...complete, [key]: false })).toEqual({ label: "Finish setting up", href });
  });

  it("advances from saved resume through the remaining profile facts without local completion state", () => {
    const facts = {
      ...complete,
      resume: false,
      contact: false,
      address: false,
      factualAnswers: false,
      preferences: false,
    };
    const destinations = [next(facts).href];
    for (const key of ["resume", "contact", "address", "factualAnswers", "preferences"] as const) {
      facts[key] = true;
      destinations.push(next(facts).href);
    }
    expect(destinations).toEqual([
      "/settings/resume",
      "/settings/contact",
      "/settings/contact#address",
      "/settings/answers",
      "/settings/jobs",
      "/jobs",
    ]);
  });

  it("renders the primary action as the first unfinished form, even while other reads fail", async () => {
    const html = await render({ ...complete, resume: false, preferences: false });
    expect(html).toMatch(/<a[^>]*href="\/settings\/resume"[^>]*>Finish setting up<\/a>/);
  });

  it("keeps note-only instructions outside every collapsible disclosure", async () => {
    const html = await render({ ...complete, claudeKey: false });
    const beforeChecklist = html.slice(0, html.indexOf('id="get-started"'));
    expect((beforeChecklist.match(/<details\b/g) ?? []).length).toBe(
      (beforeChecklist.match(/<\/details>/g) ?? []).length,
    );
    expect(html).toContain("Stop Northstar and start it again. It will ask for your key.");
    expect(next({ ...complete, claudeKey: false }).href).toBe("#get-started");
  });

  it("does not offer setup completion when setup cannot be read or only optional steps remain", async () => {
    for (const facts of [null, { ...complete, googleConnected: false, notifications: false }]) {
      expect(await render(facts)).not.toContain("Finish setting up");
    }
  });
});
