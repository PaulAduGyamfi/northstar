import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import ProfileGradePage from "../app/settings/profile/grade/page";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "s".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ refresh() {} }),
  usePathname: () => "/settings/profile/grade",
}));
afterEach(() => vi.unstubAllGlobals());

const GRADE = {
  score: 72,
  letter: "C",
  dimensions: [
    { dimension: "discoverability", weight: 25, points: 21 },
    { dimension: "credibility", weight: 25, points: 23 },
    { dimension: "consistency", weight: 20, points: 20 },
    { dimension: "freshness", weight: 10, points: 8 },
    { dimension: "alignment", weight: 20, points: 0 },
  ],
  fixes: [
    { kind: "check", source: "keywords", outcome: null, impact: 20 },
    {
      kind: "finding",
      source: "github",
      code: "github_no_bio",
      dimension: "discoverability",
      impact: 2,
      count: 1,
      subjects: [],
      profiles: [],
    },
    {
      kind: "finding",
      source: "github",
      code: "a_code_from_the_future",
      dimension: "credibility",
      impact: 2,
      count: 1,
      subjects: [],
      profiles: [],
    },
  ],
};

function serve(grade: Response, scans: Response = new Response(null, { status: 503 })) {
  vi.stubGlobal("fetch", async (url: string) => {
    switch (new URL(url).pathname) {
      case "/system/health":
        return Response.json({ overall: "healthy", subsystems: [] });
      case "/profile/grade":
        return grade;
      case "/profile/scans":
        return scans;
      default:
        return new Response(null, { status: 503 });
    }
  });
}

it("shows the score, each part with its weight, and the fixes with their gains", async () => {
  serve(Response.json(GRADE));
  const page = renderToStaticMarkup(await ProfileGradePage());
  for (const words of [
    "72 out of 100, a C",
    "Easy to find",
    "Counts for 25 of 100 points",
    "21 of 25",
    "Fits the jobs you want",
    "Check your profiles against the jobs you match.",
    "Up to +20 points",
    "Add a short bio to your GitHub profile.",
    ">+2 points<",
  ]) {
    expect(page).toContain(words);
  }
  expect(page).not.toContain("a_code_from_the_future");
});

it("says nothing is left to fix when every check came back clean", async () => {
  serve(Response.json({ ...GRADE, score: 100, letter: "A", fixes: [] }));
  const page = renderToStaticMarkup(await ProfileGradePage());
  expect(page).toContain("100 out of 100, an A");
  expect(page).toContain("Nothing to fix.");
});

it("says the grade can't be read when the grade read fails, and shows no number", async () => {
  serve(new Response(null, { status: 503 }));
  const page = renderToStaticMarkup(await ProfileGradePage());
  expect(page).toContain("Your profile grade can&#x27;t be read right now.");
  expect(page).not.toContain("out of 100");
});

it("offers each of the five checks with when it last ran", async () => {
  serve(
    Response.json(GRADE),
    Response.json({
      scans: [
        {
          source: "github",
          outcome: "ok",
          scannedAt: "2026-12-18T10:00:00.000Z",
          findings: [{ code: "github_no_bio", subject: null, profile: null }],
        },
      ],
    }),
  );
  const page = renderToStaticMarkup(await ProfileGradePage());
  for (const words of [
    "Check GitHub",
    "Check my website",
    "Check my LinkedIn data",
    "Check my profiles agree",
    "Check against my jobs",
    "Last checked Dec 18, 2026. Found 1 thing to fix.",
    "Not checked yet.",
  ]) {
    expect(page).toContain(words);
  }
  // A form drawn once per check is never the page's main button.
  expect(page).not.toContain("primary");
});

it("keeps the checks usable when the last checks can't be read, saying so once", async () => {
  serve(Response.json(GRADE));
  const page = renderToStaticMarkup(await ProfileGradePage());
  expect(page).toContain("Your last checks can&#x27;t be read right now.");
  expect(page).toContain("Check GitHub");
  expect(page).not.toContain("Not checked yet.");
});

it("shows how the grade changed, with the same points as a table", async () => {
  vi.stubGlobal("fetch", async (url: string) => {
    switch (new URL(url).pathname) {
      case "/system/health":
        return Response.json({ overall: "healthy", subsystems: [] });
      case "/profile/grade":
        return Response.json(GRADE);
      case "/profile/grade/history":
        return Response.json({
          history: [
            { at: "2026-12-01T10:00:00.000Z", score: 40, letter: "F" },
            { at: "2026-12-18T10:00:00.000Z", score: 72, letter: "C" },
          ],
        });
      default:
        return new Response(null, { status: 503 });
    }
  });
  const page = renderToStaticMarkup(await ProfileGradePage());
  for (const words of [
    "How your grade changed",
    "Your grade is 32 points higher than on Dec 1, 2026.",
    "Dec 18, 2026: 72 out of 100, a C",
    "Show the numbers",
    "40 out of 100, an F",
  ]) {
    expect(page).toContain(words);
  }
  expect(page).not.toContain("2026-12-18T");
});

it("keeps the grade when its history can't be read, saying so for the chart alone", async () => {
  serve(Response.json(GRADE));
  const page = renderToStaticMarkup(await ProfileGradePage());
  expect(page).toContain("Your grade&#x27;s history can&#x27;t be read right now.");
  expect(page).toContain("72 out of 100, a C");
});

// The grade's text fixes with a drafted replacement (NS-558 slice 2, GRD-003).
const TEXT_FIXES = {
  ...GRADE,
  fixes: [
    {
      kind: "finding",
      source: "linkedin",
      code: "linkedin_no_headline",
      dimension: "discoverability",
      impact: 3,
      count: 1,
      subjects: [],
      profiles: [],
    },
    {
      kind: "finding",
      source: "linkedin",
      code: "linkedin_no_about",
      dimension: "credibility",
      impact: 4,
      count: 1,
      subjects: [],
      profiles: [],
    },
  ],
};

function serveDrafting(drafting: Response) {
  vi.stubGlobal("fetch", async (url: string) => {
    switch (new URL(url).pathname) {
      case "/system/health":
        return Response.json({ overall: "healthy", subsystems: [] });
      case "/profile/grade":
        return Response.json(TEXT_FIXES);
      case "/profile/grade/drafting":
        return drafting;
      default:
        return new Response(null, { status: 503 });
    }
  });
}

it("offers a draft for the About fix and the saved summary for the headline fix", async () => {
  serveDrafting(Response.json({ on: true }));
  const page = renderToStaticMarkup(await ProfileGradePage());
  expect([
    page.includes(">Draft it<"),
    page.includes('href="/settings/thesis"'),
    page.includes("Use your one-line summary as your headline"),
  ]).toEqual([true, true, true]);
});

it("offers no draft while drafting is off or its state can't be read, and keeps the headline link", async () => {
  const seen: [boolean, boolean][] = [];
  for (const drafting of [Response.json({ on: false }), new Response(null, { status: 503 })]) {
    serveDrafting(drafting);
    const page = renderToStaticMarkup(await ProfileGradePage());
    seen.push([page.includes(">Draft it<"), page.includes('href="/settings/thesis"')]);
  }
  expect(seen).toEqual([
    [false, true],
    [false, true],
  ]);
});
