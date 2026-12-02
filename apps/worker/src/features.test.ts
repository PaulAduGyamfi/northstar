import { describe, expect, it } from "vitest";
import { jobPipelineSetting } from "./features.js";

// The job pipeline's setting in effect for one pass (NS-319, ADR-0035).

describe("jobPipelineSetting", () => {
  it("is off with nothing stored and nothing in the environment", () => {
    expect(jobPipelineSetting({}, {})).toEqual({ on: false });
  });

  it("turns on from Paul's stored setting while the environment says off, with the default cap", () => {
    expect(jobPipelineSetting({ job_pipeline: "on" }, { job_pipeline: "off" })).toEqual({
      on: true,
      dailyCap: 5,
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
      dailyCap: 5,
    });
  });
});
