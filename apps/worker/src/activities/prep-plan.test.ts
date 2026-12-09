import { CandidateId } from "@northstar/domain";
import type { PrepPlanReport } from "@northstar/funnel";
import { ApplicationFailure } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { createPrepPlanActivities, type PrepPlanPorts, prepPlanLetter } from "./prep-plan.js";

// The worker's prep planning pass (NS-355 slice 2) on fakes: no database or Temporal.

const CANDIDATE = "00000000-0000-4000-8000-0000000000c1";
const REPORT: PrepPlanReport = {
  timeZone: "UTC",
  proposed: 2,
  notProposed: 1,
  filed: 2,
  newPlans: [
    {
      interviewStart: new Date("2026-12-14T15:00:00Z"),
      blocks: [
        {
          kind: "prep",
          start: new Date("2026-12-13T09:00:00Z"),
          end: new Date("2026-12-13T09:45:00Z"),
        },
      ],
    },
  ],
  waiting: 3,
  notFiled: 0,
  calendarBusy: null,
};

function fakes(plan: PrepPlanPorts["plan"]) {
  const letters: { candidateId: string; key: string }[] = [];
  const ports: PrepPlanPorts = {
    plan,
    recordLetter: async (letter) => {
      letters.push(letter);
      return { ok: true, value: { id: "l1", replayed: false } } as never;
    },
  };
  return { activities: createPrepPlanActivities(ports), letters };
}

describe("planPrep (NS-355 slice 2)", () => {
  it("answers counts only, never an interview's or a block's time", async () => {
    const f = fakes(async () => REPORT);
    expect(await f.activities.planPrep({ candidateId: CANDIDATE })).toEqual({
      ran: true,
      proposed: 2,
      notProposed: 1,
      filed: 2,
      waiting: 3,
      notFiled: 0,
    });
  });

  it("plans nothing while the prep settings are bad", async () => {
    const f = fakes(null);
    expect(await f.activities.planPrep({ candidateId: CANDIDATE })).toEqual({
      ran: false,
      why: "not_set_up",
    });
  });

  it("fails the attempt by error class only, so a retry runs", async () => {
    const f = fakes(async () => {
      throw new TypeError("connect refused db.example.com:5432");
    });
    const failure = await f.activities.planPrep({ candidateId: CANDIDATE }).catch((e) => e);
    expect([
      failure instanceof ApplicationFailure,
      failure.message,
      failure.type,
      failure.nonRetryable,
    ]).toEqual([true, "TypeError", "PrepPlanFailed", false]);
  });

  it("plans nothing while another pass for the same candidate is still running", async () => {
    let release: () => void = () => {};
    const f = fakes(
      () =>
        new Promise<PrepPlanReport>((resolve) => {
          release = () => resolve(REPORT);
        }),
    );
    const first = f.activities.planPrep({ candidateId: CANDIDATE });
    const second = await f.activities.planPrep({ candidateId: CANDIDATE });
    release();
    expect([second, (await first).ran]).toEqual([{ ran: false, why: "busy" }, true]);
  });

  it("refuses a candidate id that isn't a uuid, without retrying", async () => {
    const f = fakes(async () => REPORT);
    const failure = await f.activities.planPrep({ candidateId: "not-a-uuid" }).catch((e) => e);
    expect([failure.type, failure.nonRetryable]).toEqual(["InvalidInput", true]);
  });
});

describe("recordPrepPlanFailure (NS-355 slice 2)", () => {
  it("records the pass's letter under its key", async () => {
    const f = fakes(async () => REPORT);
    await f.activities.recordPrepPlanFailure({ candidateId: CANDIDATE, key: "prep_plan:run-1" });
    expect(f.letters).toEqual([{ candidateId: CANDIDATE, key: "prep_plan:run-1" }]);
  });

  it("refuses a key that isn't a pass key", async () => {
    const f = fakes(async () => REPORT);
    const failure = await f.activities
      .recordPrepPlanFailure({ candidateId: CANDIDATE, key: "other:1" })
      .catch((e) => e);
    expect([failure.type, f.letters]).toEqual(["InvalidInput", []]);
  });

  it("files the letter as a calendar.prep_plan on the candidate, with its attempts", () => {
    const id = CandidateId.parse(CANDIDATE);
    expect(prepPlanLetter(id, "prep_plan:run-1")).toEqual({
      candidateId: id,
      kind: "calendar.prep_plan",
      subject: `candidate:${CANDIDATE}`,
      reasonCode: "plan_pass_failed",
      attempts: 3,
      idempotencyKey: "prep_plan:run-1",
    });
  });
});
