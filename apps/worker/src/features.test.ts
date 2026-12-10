import { describe, expect, it } from "vitest";
import { answerDraftsOn, applyBrowserOn, jobPipelineSetting } from "./features.js";

// The job pipeline's setting in effect for one pass (NS-319, ADR-0035).

describe("jobPipelineSetting", () => {
  it("is off with nothing stored and nothing in the environment", () => {
    expect(jobPipelineSetting({}, {})).toEqual({ on: false });
  });

  it("turns on from Paul's stored setting while the environment says off, with the default cap", () => {
    expect(jobPipelineSetting({ job_pipeline: "on" }, { job_pipeline: "off" })).toEqual({
      on: true,
      dailyCap: 25,
    });
  });

  it("stays off when Paul turned it off while the environment says on", () => {
    expect(jobPipelineSetting({ job_pipeline: "off" }, { job_pipeline: "on" })).toEqual({
      on: false,
    });
  });

  it("follows the environment again once Paul puts it back to the starting setting", () => {
    expect(
      jobPipelineSetting({ job_pipeline: null }, { job_pipeline: "on", queue_daily_cap: "3" }),
    ).toEqual({ on: true, dailyCap: 3 });
  });

  it("takes Paul's stored daily cap over the environment's", () => {
    expect(
      jobPipelineSetting({ job_pipeline: "on", queue_daily_cap: "12" }, { queue_daily_cap: "3" }),
    ).toEqual({ on: true, dailyCap: 12 });
  });

  it("reads an environment cap past 25 as the default, never over APPLY-007", () => {
    expect(jobPipelineSetting({ job_pipeline: "on" }, { queue_daily_cap: "99" })).toEqual({
      on: true,
      dailyCap: 25,
    });
  });
});

// Sending applications in effect (NS-319 slice 2): the browser pool follows it every 30 s.
describe("applyBrowserOn", () => {
  it("is off with nothing stored and nothing in the environment", () => {
    expect(applyBrowserOn({}, {})).toBe(false);
  });

  it("turns on from Paul's stored setting while the environment says off", () => {
    expect(applyBrowserOn({ apply_browser: "on" }, { apply_browser: "off" })).toBe(true);
  });

  it("stays off when Paul turned it off while the environment says on", () => {
    expect(applyBrowserOn({ apply_browser: "off" }, { apply_browser: "on" })).toBe(false);
  });

  it("follows the environment once Paul puts it back to the starting setting", () => {
    expect(applyBrowserOn({ apply_browser: null }, { apply_browser: "on" })).toBe(true);
  });
});

// Answer drafting in effect (NS-319 slice 3): read each time a package stops.
describe("answerDraftsOn", () => {
  it("is off with nothing stored and nothing in the environment", () => {
    expect(answerDraftsOn({}, {})).toBe(false);
  });

  it("turns on from Paul's stored setting while the environment says off", () => {
    expect(answerDraftsOn({ answer_drafts: "on" }, { answer_drafts: "off" })).toBe(true);
  });

  it("stays off when Paul turned it off while the environment says on", () => {
    expect(answerDraftsOn({ answer_drafts: "off" }, { answer_drafts: "on" })).toBe(false);
  });
});
