import { randomUUID } from "node:crypto";
import { CandidateId, type GenericFormPage } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { DriverError } from "./browser/driver.js";
import { PostingRefused, PostingUnavailable } from "./browser/navigation.js";
import { type ReadNotes, readGenericPage } from "./generic-read.js";
import { genericDependency } from "./guard.js";
import { StepTimeout } from "./steps.js";
import { fakeWorld } from "./test/fakes.js";

// The general filler's one read before approval (NS-316 slice 8b): the same switches and breaker
// as a submission, one open and a close, and nothing typed or pressed. Synthetic data only.

const candidateId = CandidateId.parse(randomUUID());
const HOST = "careers.example.com";
const URL = `https://${HOST}/jobs/42`;

const PAGE: GenericFormPage = {
  actionHost: HOST,
  method: "post",
  fields: [
    {
      locator: "fn",
      kind: "text",
      required: true,
      label: "First name",
      options: [],
      maxLength: 80,
    },
  ],
};
const form = async () => ({ kind: "form" as const, url: `${URL}/apply`, page: PAGE });

describe("readGenericPage", () => {
  it("reads the apply page's form once, asking the submission's switches and the host's breaker", async () => {
    const world = fakeWorld({ genericOpen: form });
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect([read, world.checks, world.driverCalls, world.generic.hosts]).toEqual([
      { kind: "form", page: PAGE },
      ["auto_apply", "adapter:generic", genericDependency(HOST)],
      { open: 1, submit: 0, close: 1 },
      [HOST],
    ]);
  });

  it("tells the breaker the site answered", async () => {
    const world = fakeWorld({ genericOpen: form });
    await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect(world.reports.map((r) => [r.dependency, r.outcome])).toEqual([
      [genericDependency(HOST), { ok: true }],
    ]);
  });

  it("opens nothing while sending applications is paused", async () => {
    const world = fakeWorld({ genericOpen: form, switchesOff: ["auto_apply"] });
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect([read, world.driverCalls.open]).toEqual([{ kind: "off", what: "auto_apply" }, 0]);
  });

  it("opens nothing while the host's breaker is open, and says when to come back", async () => {
    const retryAt = new Date("2026-12-04T10:00:00Z");
    const world = fakeWorld({
      genericOpen: form,
      breaker: async () => ({ allowed: false, retryAt, lastError: null }),
    });
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect([read, world.driverCalls.open]).toEqual([{ kind: "held", retryAt }, 0]);
  });

  it("opens nothing on a site Paul applies to himself (NS-393)", async () => {
    const world = fakeWorld({ genericOpen: form });
    const read = await readGenericPage(world.ports, {
      candidateId,
      applyUrl: "https://www.google.com/about/careers/applications/jobs/results/1-x/",
    });
    expect([read, world.checks, world.driverCalls.open]).toEqual([{ kind: "bad_url" }, [], 0]);
  });

  it("opens nothing for a URL the general filler may never open", async () => {
    const world = fakeWorld({ genericOpen: form });
    const read = await readGenericPage(world.ports, {
      candidateId,
      applyUrl: "http://127.0.0.1/jobs",
    });
    expect([read, world.checks, world.driverCalls.open]).toEqual([{ kind: "bad_url" }, [], 0]);
  });

  it("reads a challenge as one with its challenge code", async () => {
    const world = fakeWorld({
      genericOpen: async () => ({ kind: "challenge" as const, challenge: "captcha" as const }),
    });
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect([read, world.driverCalls.close]).toEqual([
      { kind: "challenge", challenge: "captcha" },
      1,
    ]);
  });

  it("reads a form on another host, or one that posts elsewhere, as no form", async () => {
    const elsewhere = fakeWorld({
      genericOpen: async () => ({
        kind: "form",
        url: "https://other.example.com/apply",
        page: PAGE,
      }),
    });
    const postsAway = fakeWorld({
      genericOpen: async () => ({
        kind: "form",
        url: `${URL}/apply`,
        page: { ...PAGE, actionHost: "collect.example.net" },
      }),
    });
    const page = fakeWorld({ genericOpen: async () => ({ kind: "page", url: URL }) });
    const reads = await Promise.all(
      [elsewhere, postsAway, page].map((w) =>
        readGenericPage(w.ports, { candidateId, applyUrl: URL }),
      ),
    );
    expect(reads).toEqual([{ kind: "not_a_form" }, { kind: "not_a_form" }, { kind: "not_a_form" }]);
  });

  it("honors a server's backoff and never treats an HTTP refusal as a form", async () => {
    const hold = new PostingUnavailable("60");
    const read = (e: Error) =>
      readGenericPage(
        fakeWorld({
          genericOpen: async () => {
            throw e;
          },
        }).ports,
        { candidateId, applyUrl: URL },
      );
    expect(await read(hold)).toEqual({ kind: "held", retryAt: hold.retryAt });
    expect(await read(new PostingRefused())).toEqual({ kind: "not_a_form" });
  });

  it("reads the driver's refusal of the page as a URL it can't open, never a retry", async () => {
    const world = fakeWorld({
      genericOpen: async () => {
        throw new DriverError("the apply host is a prohibited site");
      },
    });
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect([read, world.driverCalls.close, world.reports]).toEqual([{ kind: "bad_url" }, 1, []]);
  });

  it("reads a browser that can't hold WebRTC to the proxy as no browser", async () => {
    const unsafe = new Error("webrtc");
    unsafe.name = "UnsafeBrowser";
    const world = fakeWorld({
      genericOpen: async () => {
        throw unsafe;
      },
    });
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect(read).toEqual({ kind: "off", what: "browser" });
  });

  it("counts a timeout against the host's breaker and closes the browser", async () => {
    const world = fakeWorld({
      genericOpen: async () => {
        throw new StepTimeout();
      },
    });
    await expect(readGenericPage(world.ports, { candidateId, applyUrl: URL })).rejects.toThrow(
      StepTimeout,
    );
    expect([world.reports.map((r) => r.outcome), world.driverCalls.close]).toEqual([
      [{ ok: false, error: "StepTimeout" }],
      1,
    ]);
  });

  it("counts Playwright's own timeout against the host's breaker, as a submission does", async () => {
    const world = fakeWorld({
      genericOpen: async () => {
        const error = new Error("timed out");
        error.name = "TimeoutError";
        throw error;
      },
    });
    await expect(readGenericPage(world.ports, { candidateId, applyUrl: URL })).rejects.toThrow(
      "timed out",
    );
    expect(world.reports.map((r) => r.outcome)).toEqual([{ ok: false, error: "StepTimeout" }]);
  });

  it("reads a page whose navigation the guard stopped off the apply host as no form", async () => {
    const world = fakeWorld({
      genericOpen: async () => {
        throw new Error("page.goto: net::ERR_BLOCKED_BY_CLIENT at https://jobs.example.org/");
      },
    });
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect([read, world.reports, world.driverCalls.close]).toEqual([{ kind: "not_a_form" }, [], 1]);
  });

  it("reads nothing with no browser bound", async () => {
    const world = fakeWorld({});
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: URL });
    expect([read, world.checks]).toEqual([{ kind: "off", what: "browser" }, []]);
  });

  // NS-461: each read that isn't a form says why, out of band, so its answer stays the same.
  const whyOf = async (script: Parameters<typeof fakeWorld>[0], applyUrl = URL) => {
    const notes: ReadNotes = {};
    const read = await readGenericPage(fakeWorld(script).ports, { candidateId, applyUrl }, notes);
    return [read, notes.why];
  };
  const thrown = (e: Error) => async () => {
    throw e;
  };

  it("says why a read that found a form somewhere else is not a form", async () => {
    expect(
      await Promise.all([
        whyOf({
          genericOpen: async () => ({
            kind: "form",
            url: "https://other.example.com/apply",
            page: PAGE,
          }),
        }),
        whyOf({
          genericOpen: async () => ({
            kind: "form",
            url: `${URL}/apply`,
            page: { ...PAGE, actionHost: "collect.example.net" },
          }),
        }),
        whyOf({ genericOpen: thrown(new PostingRefused()) }),
        whyOf({
          genericOpen: thrown(
            new Error("page.goto: net::ERR_BLOCKED_BY_CLIENT at https://x.example.org/"),
          ),
        }),
      ]),
    ).toEqual([
      [{ kind: "not_a_form" }, "off_host"],
      [{ kind: "not_a_form" }, "posts_elsewhere"],
      [{ kind: "not_a_form" }, "refused"],
      [{ kind: "not_a_form" }, "left_host"],
    ]);
  });

  it("says another posting's form on a shared job site is not this job's form", async () => {
    const applyUrl = "https://jobs.lever.co/example/00000000-0000-4000-8000-000000000011/apply";
    expect(
      await whyOf(
        {
          genericOpen: async () => ({
            kind: "form",
            url: applyUrl.replace("example", "other"),
            page: { ...PAGE, actionHost: "jobs.lever.co" },
          }),
        },
        applyUrl,
      ),
    ).toEqual([{ kind: "not_a_form" }, "other_posting"]);
  });

  it("passes on the page reader's own reason for another page, and only a listed one", async () => {
    const page = async () => ({ kind: "page" as const, url: URL });
    expect(
      await Promise.all([
        whyOf({ genericOpen: page, genericPageProblem: async () => "no_application" }),
        whyOf({ genericOpen: page, genericPageProblem: async () => "no_form" }),
        whyOf({ genericOpen: page, genericPageProblem: async () => "<script>" }),
        whyOf({ genericOpen: page, genericPageProblem: async () => null }),
        whyOf({ genericOpen: page, genericPageProblem: thrown(new Error("gone")) }),
        whyOf({ genericOpen: page }),
      ]),
    ).toEqual([
      [{ kind: "not_a_form" }, "no_application"],
      [{ kind: "not_a_form" }, "no_form"],
      [{ kind: "not_a_form" }, "other_page"],
      [{ kind: "not_a_form" }, "other_page"],
      [{ kind: "not_a_form" }, "other_page"],
      [{ kind: "not_a_form" }, "other_page"],
    ]);
  });

  it("leaves the reason unset when the read found the form", async () => {
    expect(await whyOf({ genericOpen: form })).toEqual([{ kind: "form", page: PAGE }, undefined]);
  });

  // Ashby's own page (NS-373) is read by the general filler, but pausing Ashby pauses it too.
  const ASHBY_URL =
    "https://jobs.ashbyhq.com/globex/00000000-0000-4000-8000-000000000001/application";

  it("asks Ashby's own switch too before reading Ashby's application page", async () => {
    const world = fakeWorld({ genericOpen: form });
    await readGenericPage(world.ports, { candidateId, applyUrl: ASHBY_URL });
    expect(world.checks).toEqual([
      "auto_apply",
      "adapter:generic",
      "adapter:ashby",
      genericDependency("jobs.ashbyhq.com"),
    ]);
  });

  it("opens nothing on Ashby's application page while Ashby is paused", async () => {
    const world = fakeWorld({ genericOpen: form, switchesOff: ["adapter:ashby"] });
    const read = await readGenericPage(world.ports, { candidateId, applyUrl: ASHBY_URL });
    expect([read, world.driverCalls.open]).toEqual([{ kind: "off", what: "adapter:ashby" }, 0]);
  });
});

it.each([
  ["lever", "jobs.lever.co", "/example/00000000-0000-4000-8000-000000000011/apply"],
  ["lever", "jobs.eu.lever.co", "/example/00000000-0000-4000-8000-000000000011/apply"],
  ["workable", "apply.workable.com", "/example/j/A210/apply/"],
] as const)(
  "respects the %s switch and rejects cross-tenant redirects on %s",
  async (ats, host, path) => {
    const input = { candidateId, applyUrl: `https://${host}${path}` };
    const off = fakeWorld({ genericOpen: form, switchesOff: [`adapter:${ats}`] });
    expect(await readGenericPage(off.ports, input)).toEqual({
      kind: "off",
      what: `adapter:${ats}`,
    });
    expect(off.driverCalls.open).toBe(0);
    const moved = fakeWorld({
      genericOpen: async () => ({
        kind: "form",
        url: input.applyUrl.replace("example", "other"),
        page: { ...PAGE, actionHost: host },
      }),
    });
    expect(await readGenericPage(moved.ports, input)).toEqual({ kind: "not_a_form" });
  },
);
