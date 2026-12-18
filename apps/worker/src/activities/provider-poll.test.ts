import type { ProviderPassResult } from "@northstar/sources";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { LOOP_ACTIVITIES } from "./loop-pass.js";
import { createProviderPollActivities, type ProviderPollPorts } from "./provider-poll.js";

// The job-data provider's poll activity (NS-527) on fakes: no database, no network.

const CANDIDATE = "8c1f2a3b-4d5e-4f60-8a7b-9c0d1e2f3a4b";

const jobs = (over: Partial<Extract<ProviderPassResult, { status: "jobs" }>> = {}) =>
  ({
    status: "jobs",
    asked: 2,
    dropped: 0,
    created: 1,
    merged: 0,
    unchanged: 1,
    refused: 0,
    failed: 0,
    unsaved: 0,
    ...over,
  }) as const;

function harness(
  pass: ProviderPollPorts["pass"],
  score: ProviderPollPorts["score"] = async () => 0,
) {
  const scored: string[] = [];
  const scoreErrors: string[] = [];
  const letters: { key: string }[] = [];
  const ports: ProviderPollPorts = {
    pass,
    score: async (candidateId) => {
      scored.push(candidateId);
      return score(candidateId);
    },
    beat: () => {},
    recordLetter: async ({ key }) => {
      letters.push({ key });
      return { ok: true, value: { id: "letter", created: true } } as never;
    },
    onScoreError: (errorClass) => scoreErrors.push(errorClass),
  };
  return { activities: createProviderPollActivities(ports), scored, scoreErrors, letters };
}

describe("pollProvider", () => {
  it("scores right after a pass that saved or merged jobs, so they reach the queue", async () => {
    const h = harness(async () => jobs());
    const result = await h.activities.pollProvider({ candidateId: CANDIDATE });
    expect([result, h.scored]).toEqual([jobs(), [CANDIDATE]]);
  });

  it("scores nothing after a pass that saved nothing new", async () => {
    const h = harness(async () => jobs({ created: 0, merged: 0, unchanged: 2 }));
    await h.activities.pollProvider({ candidateId: CANDIDATE });
    expect(h.scored).toEqual([]);
  });

  it("answers busy while another sourcing pass holds the lease, asking nothing", async () => {
    const h = harness(async () => ({ status: "busy" }));
    expect([await h.activities.pollProvider({ candidateId: CANDIDATE }), h.scored]).toEqual([
      { status: "busy" },
      [],
    ]);
  });

  it("never fails a pass whose scoring threw: the jobs are saved, and the class is logged", async () => {
    const h = harness(
      async () => jobs(),
      async () => {
        throw new TypeError("database down");
      },
    );
    expect([await h.activities.pollProvider({ candidateId: CANDIDATE }), h.scoreErrors]).toEqual([
      jobs(),
      ["TypeError"],
    ]);
  });

  it("fails the attempt with only the error's class when the pass throws, so Temporal retries", async () => {
    const h = harness(async () => {
      throw new RangeError("select * from job where title = 'secret'");
    });
    const error = await h.activities.pollProvider({ candidateId: CANDIDATE }).catch((e) => e);
    expect([
      error instanceof ApplicationFailure,
      (error as ApplicationFailure).type,
      (error as ApplicationFailure).message,
      (error as ApplicationFailure).nonRetryable,
    ]).toEqual([true, "ProviderPollFailed", "RangeError", false]);
  });

  it("never runs a second pass for the same candidate beside the first", async () => {
    let release: () => void = () => {};
    const h = harness(
      () =>
        new Promise((resolve) => {
          release = () => resolve(jobs());
        }),
    );
    const first = h.activities.pollProvider({ candidateId: CANDIDATE });
    const second = await h.activities.pollProvider({ candidateId: CANDIDATE });
    release();
    expect([second, await first]).toEqual([{ status: "running" }, jobs()]);
  });

  it("refuses a candidate id that isn't a uuid, without retrying", async () => {
    const h = harness(async () => jobs());
    const error = await h.activities.pollProvider({ candidateId: "nope" }).catch((e) => e);
    expect([
      (error as ApplicationFailure).type,
      (error as ApplicationFailure).nonRetryable,
    ]).toEqual(["InvalidInput", true]);
  });

  it("records one letter under the key the workflow names", async () => {
    const h = harness(async () => jobs());
    await h.activities.recordProviderPollFailure({
      candidateId: CANDIDATE,
      key: "provider_poll:r:3",
    });
    expect(h.letters).toEqual([{ key: "provider_poll:r:3" }]);
  });
});

describe("Status's reading of a provider pass", () => {
  const read = (r: unknown) => LOOP_ACTIVITIES.pollProvider?.outcome(r);

  it("reads off on purpose as off, trouble (an open breaker too) as failed, and everything else as ran", () => {
    expect(
      [
        { status: "off" },
        { status: "no_key" },
        { status: "paused" },
        { status: "no_titles" },
        { status: "refused" },
        { status: "failed", code: "rate_limited" },
        { status: "held_back" },
        { status: "capped" },
        { status: "busy" },
        jobs(),
      ].map(read),
    ).toEqual(["off", "off", "off", "off", "failed", "failed", "failed", "ran", "ran", "ran"]);
  });

  it("names the provider_poll loop", () => {
    expect(LOOP_ACTIVITIES.pollProvider?.loop({ candidateId: CANDIDATE })).toBe("provider_poll");
  });
});
