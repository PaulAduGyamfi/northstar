import { randomUUID } from "node:crypto";
import { CandidateId, type GenericFormPage } from "@northstar/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readGenericPage } from "./generic-read.js";
import {
  ASHBY_OPEN_TIMEOUT_MS,
  CLOSE_TIMEOUT_MS,
  OPEN_TIMEOUT_MS,
  openTimeoutFor,
  StepTimeout,
} from "./steps.js";
import { fakeWorld } from "./test/fakes.js";

// NS-462: Ashby's application page renders its form late (recorded between 5 s and 61 s), so its
// open gets a longer limit; every other page keeps the usual one.
describe("openTimeoutFor", () => {
  it("gives Ashby's own job site the longer open limit and every other page the usual one", () => {
    expect([
      openTimeoutFor(
        "https://jobs.ashbyhq.com/globex/00000000-0000-4000-8000-000000000001/application",
      ),
      openTimeoutFor("https://careers.example.com/jobs/42"),
      openTimeoutFor("https://jobs.ashbyhq.com.example.com/apply"),
      openTimeoutFor("not a url"),
    ]).toEqual([ASHBY_OPEN_TIMEOUT_MS, OPEN_TIMEOUT_MS, OPEN_TIMEOUT_MS, OPEN_TIMEOUT_MS]);
  });

  it("keeps Ashby's limit above its longest recorded render and, with the close, inside the producer's 4 minutes", () => {
    expect([
      ASHBY_OPEN_TIMEOUT_MS > 61_000 + 60_000,
      ASHBY_OPEN_TIMEOUT_MS + CLOSE_TIMEOUT_MS < 4 * 60_000,
    ]).toEqual([true, true]);
  });
});

// The read before approval uses that limit: a page that answers after 90 s is still read on
// Ashby's job site, while any other site's open has timed out by then.
describe("readGenericPage's open limit (NS-462)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  const candidateId = CandidateId.parse(randomUUID());
  const ASHBY = "https://jobs.ashbyhq.com/globex/00000000-0000-4000-8000-000000000001/application";
  const OTHER = "https://careers.example.com/jobs/42";
  const page = (host: string): GenericFormPage => ({
    actionHost: host,
    method: "post",
    fields: [
      {
        locator: "first_name",
        kind: "text",
        required: true,
        label: "First name",
        options: [],
        maxLength: null,
      },
    ],
  });
  const slowRead = async (applyUrl: string) => {
    vi.useFakeTimers();
    const host = new URL(applyUrl).hostname;
    const world = fakeWorld({
      genericOpen: () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ kind: "form", url: applyUrl, page: page(host) }), 90_000),
        ),
    });
    const read = readGenericPage(world.ports, { candidateId, applyUrl }).then(
      (r) => r.kind,
      (e: unknown) => (e instanceof StepTimeout ? "timed_out" : "threw"),
    );
    await vi.advanceTimersByTimeAsync(ASHBY_OPEN_TIMEOUT_MS + 1000);
    return read;
  };

  it("reads an Ashby page whose form answers after 90 s, and times out on another site", async () => {
    expect([await slowRead(ASHBY), await slowRead(OTHER)]).toEqual(["form", "timed_out"]);
  });
});
