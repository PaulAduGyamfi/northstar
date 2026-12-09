import { describe, expect, it } from "vitest";
import type { ApplicationView } from "./pipeline";
import { applicationsPoller } from "./working-now-poll";

// The poll of GET /applications (NS-318 slice 2b; since NS-366 Activity's feed and Applications'
// Live and List views): its rules, with a fake fetch and no browser. Synthetic jobs only.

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

function setup(answers: (() => Promise<Response>)[], hidden = false, path?: string) {
  const asked: string[] = [];
  const shown: ApplicationView[][] = [];
  let signedOut = 0;
  const poller = applicationsPoller({
    fetch: (p) => {
      asked.push(p);
      const next = answers.shift();
      return next ? next() : Promise.resolve(ok([]));
    },
    path,
    hidden: () => hidden,
    show: (items) => shown.push(items),
    signedOut: () => {
      signedOut += 1;
    },
  });
  return { poller, asked, shown, signedOuts: () => signedOut };
}

describe("applicationsPoller", () => {
  it("shows what a successful read lists", async () => {
    const t = setup([async () => ok([APP])]);
    await t.poller.tick();
    expect(t.shown.map((s) => s.map((a) => a.applicationId))).toEqual([[APP.applicationId]]);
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

  it("asks nothing more after it is stopped (the list left the page)", async () => {
    const t = setup([]);
    t.poller.stop();
    await t.poller.tick();
    expect(t.asked).toEqual([]);
  });

  // NS-366: Applications polls with the page's own filters, so a poll never drops them (NS-207).
  it("asks for the page's own filtered list when given one", async () => {
    const t = setup([], false, "/api/applications?company=Globex");
    await t.poller.tick();
    expect(t.asked).toEqual(["/api/applications?company=Globex"]);
  });

  it("asks for every application when given no path", async () => {
    const t = setup([]);
    await t.poller.tick();
    expect(t.asked).toEqual(["/api/applications"]);
  });
});
