import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { firstItems, WorkingList } from "../app/working-now";
import { NOTHING_WORKING, type WorkingItem } from "./progress";
import { applicationsPoller, workingNowPoller } from "./working-now-poll";

// Today's "Working on now" (NS-318 slice 2b): the card's words and the poll's rules, with a fake
// fetch and no browser. Synthetic jobs only.

// React writes an apostrophe as &#x27; in markup.
const inHtml = (text: string) => text.replaceAll("'", "&#x27;");
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));

const APP = {
  applicationId: "11111111-1111-4111-8111-111111111111",
  status: "queued",
  jobTitle: "Backend Engineer",
  company: "Example Corp",
  ats: null,
  fitScore: null,
  fitBand: null,
  createdAt: "2026-12-03T10:00:00Z",
  updatedAt: "2026-12-03T10:00:00Z",
  progress: { step: "tailoring", needs: null },
};
const ok = (items: unknown[]) => new Response(JSON.stringify({ items }), { status: 200 });

function setup(answers: (() => Promise<Response>)[], hidden = false) {
  const asked: string[] = [];
  const shown: WorkingItem[][] = [];
  let signedOut = 0;
  const poller = workingNowPoller({
    fetch: (path) => {
      asked.push(path);
      const next = answers.shift();
      return next ? next() : Promise.resolve(ok([]));
    },
    hidden: () => hidden,
    show: (items) => shown.push(items),
    signedOut: () => {
      signedOut += 1;
    },
  });
  return { poller, asked, shown, signedOuts: () => signedOut };
}

describe("the Working on now card", () => {
  it("says the list can't be read, and nothing about work, until it has been read", () => {
    const html = renderToStaticMarkup(<WorkingList shown={firstItems(null)} />);
    expect([
      html.includes(inHtml("can't be read right now")),
      html.includes(inHtml(NOTHING_WORKING)),
    ]).toEqual([true, false]);
  });

  it("says nothing is moving when the list has none", () => {
    expect(renderToStaticMarkup(<WorkingList shown={firstItems([])} />)).toContain(
      inHtml(NOTHING_WORKING),
    );
  });

  it("links each application Northstar is moving to its page, with its step", () => {
    const html = renderToStaticMarkup(
      <WorkingList shown={firstItems([APP] as Parameters<typeof firstItems>[0])} />,
    );
    expect([
      html.includes(`href="/pipeline/${APP.applicationId}"`),
      html.includes("Backend Engineer at Example Corp"),
      html.includes("Tailoring your resume"),
    ]).toEqual([true, true, true]);
  });

  it("shows each one moving, with how far along it is (NS-337)", () => {
    const html = renderToStaticMarkup(
      <WorkingList shown={firstItems([APP] as Parameters<typeof firstItems>[0])} />,
    );
    expect([
      html.includes('aria-valuenow="33"'),
      html.includes("progress-spinner"),
      html.includes("Working…"),
    ]).toEqual([true, true, true]);
  });
});

describe("workingNowPoller", () => {
  it("shows what a successful read lists", async () => {
    const t = setup([async () => ok([APP])]);
    await t.poller.tick();
    expect(t.shown.map((s) => s.map((w) => w.label))).toEqual([["Tailoring your resume"]]);
  });

  it("asks nothing while the tab is hidden", async () => {
    const t = setup([], true);
    await t.poller.tick();
    expect(t.asked).toEqual([]);
  });

  it("stops asking for good once signed out", async () => {
    const t = setup([async () => new Response("", { status: 401 })]);
    await t.poller.tick();
    await t.poller.tick();
    expect([t.asked.length, t.signedOuts(), t.shown.length]).toEqual([1, 1, 0]);
  });

  it("keeps what's shown when a read fails or answers in a shape it doesn't know", async () => {
    const t = setup([
      async () => new Response("", { status: 503 }),
      async () => new Response("{}", { status: 200 }),
      async () => {
        throw new Error("no answer");
      },
    ]);
    await t.poller.tick();
    await t.poller.tick();
    await t.poller.tick();
    expect([t.asked.length, t.shown.length]).toEqual([3, 0]);
  });

  it("skips a tick while a read is still out, so an older answer can't land over a newer one", async () => {
    let answer: (r: Response) => void = () => {};
    const t = setup([() => new Promise<Response>((done) => (answer = done))]);
    const first = t.poller.tick();
    await t.poller.tick();
    answer(ok([]));
    await first;
    expect(t.asked.length).toBe(1);
  });

  it("asks nothing more after it is stopped (the card left the page)", async () => {
    const t = setup([]);
    t.poller.stop();
    await t.poller.tick();
    expect(t.asked).toEqual([]);
  });
});

// NS-366: Applications polls with the page's own filters, so a poll never drops them (NS-207).
describe("applicationsPoller", () => {
  it("asks for the page's own filtered list when given one", async () => {
    const asked: string[] = [];
    const poller = applicationsPoller({
      fetch: async (path) => {
        asked.push(path);
        return ok([]);
      },
      path: "/api/applications?company=Globex",
      hidden: () => false,
      show: () => {},
      signedOut: () => {},
    });
    await poller.tick();
    expect(asked).toEqual(["/api/applications?company=Globex"]);
  });

  it("asks for every application when given no path", async () => {
    const asked: string[] = [];
    const poller = applicationsPoller({
      fetch: async (path) => {
        asked.push(path);
        return ok([]);
      },
      hidden: () => false,
      show: () => {},
      signedOut: () => {},
    });
    await poller.tick();
    expect(asked).toEqual(["/api/applications"]);
  });
});
