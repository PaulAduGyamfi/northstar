import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import PipelinePage from "../app/pipeline/page";
import { askFirstHref, WarmQueueBody, warmByApplication, warmWords } from "./warm-queue";

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => ({ value: "s".repeat(43) }) }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ refresh() {} }),
  usePathname: () => "/pipeline",
}));
afterEach(() => vi.unstubAllGlobals());

describe("warm queue words (NS-570)", () => {
  it("counts one person and many, and links to the application's people", () => {
    expect([warmWords(1), warmWords(3), askFirstHref("a b")]).toEqual([
      "You know 1 person there",
      "You know 3 people there",
      "/pipeline/a%20b#outreach-people",
    ]);
  });

  it("takes only positive whole counts, and gives none for a failed read", () => {
    expect([
      WarmQueueBody.safeParse({ warm: [{ applicationId: "x", people: 0 }] }).success,
      warmByApplication(null),
      warmByApplication({ warm: [{ applicationId: "x", people: 2 }] }),
    ]).toEqual([false, {}, { x: 2 }]);
  });
});

// Invented applications and companies only.
const at = "2026-12-19T12:00:00.000Z";
const app = (applicationId: string, company: string) => ({
  applicationId,
  jobId: `${applicationId}-job`,
  status: "queued",
  jobTitle: "Backend Engineer",
  company,
  ats: null,
  fitScore: 80,
  fitBand: "queue",
  createdAt: at,
  updatedAt: at,
});

function serve(network: Response, drafting: Response) {
  vi.stubGlobal("fetch", async (url: string) => {
    switch (new URL(url).pathname) {
      case "/applications":
        return Response.json({ items: [app("warm-1", "Initech"), app("cold-1", "Globex")] });
      case "/system/health":
        return Response.json({ overall: "healthy", subsystems: [] });
      case "/approvals":
        return Response.json({ items: [] });
      case "/network/queue":
        return network;
      case "/outreach/drafting":
        return drafting;
      default:
        return new Response(null, { status: 503 });
    }
  });
}

const page = async () =>
  renderToStaticMarkup(await PipelinePage({ searchParams: Promise.resolve({ view: "queue" }) }));

describe("the queue's warm paths (NS-570)", () => {
  it("flags a job with people Paul knows and links to them while drafting is on", async () => {
    serve(
      Response.json({ warm: [{ applicationId: "warm-1", people: 2 }] }),
      Response.json({ on: true }),
    );
    const html = await page();
    expect([
      (html.match(/You know \d+ (person|people) there/g) ?? []).length,
      html.includes("You know 2 people there"),
      html.includes('href="/pipeline/warm-1#outreach-people"'),
      html.includes("cold-1#outreach-people"),
    ]).toEqual([1, true, true, false]);
  });

  it("keeps the flag but offers no link while drafting is off or unreadable", async () => {
    const seen: [boolean, boolean][] = [];
    for (const drafting of [Response.json({ on: false }), new Response(null, { status: 503 })]) {
      serve(Response.json({ warm: [{ applicationId: "warm-1", people: 2 }] }), drafting);
      const html = await page();
      seen.push([html.includes("You know 2 people there"), html.includes("#outreach-people")]);
    }
    expect(seen).toEqual([
      [true, false],
      [true, false],
    ]);
  });

  it("flags nothing when the people can't be read", async () => {
    serve(new Response(null, { status: 503 }), Response.json({ on: true }));
    const html = await page();
    expect([html.includes("You know"), html.includes("#outreach-people")]).toEqual([false, false]);
  });
});
