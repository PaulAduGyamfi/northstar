import { describe, expect, it } from "vitest";
import {
  answerDraftsOn,
  applyBrowserOn,
  coverLettersOn,
  discoverySeedOn,
  jobPipelineSetting,
} from "./features.js";

// The job pipeline's setting in effect for one pass (NS-319, ADR-0035).

describe("jobPipelineSetting", () => {
  // NS-398: every setting starts on (Paul on #842, "Turn them all on by default").
  it("is on at the default cap with nothing stored and nothing in the environment", () => {
    expect(jobPipelineSetting({}, {})).toEqual({ on: true, dailyCap: 25 });
  });

  it("is off when the settings file turns it off and nothing is stored", () => {
    expect(jobPipelineSetting({}, { job_pipeline: "off" })).toEqual({ on: false });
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
  // NS-398: on by default; the Gate still decides what is sent.
  it("is on with nothing stored and nothing in the environment", () => {
    expect(applyBrowserOn({}, {})).toBe(true);
  });

  it("is off when the settings file turns it off and nothing is stored", () => {
    expect(applyBrowserOn({}, { apply_browser: "off" })).toBe(false);
  });

  it("reads a mistyped settings file value as off, never as on", () => {
    expect(applyBrowserOn({}, { apply_browser: "false" })).toBe(false);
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
  // NS-398: on by default; nothing is drafted without a Claude key.
  it("is on with nothing stored and nothing in the environment", () => {
    expect(answerDraftsOn({}, {})).toBe(true);
  });

  it("is off when the settings file turns it off and nothing is stored", () => {
    expect(answerDraftsOn({}, { answer_drafts: "off" })).toBe(false);
  });

  it("turns on from Paul's stored setting while the environment says off", () => {
    expect(answerDraftsOn({ answer_drafts: "on" }, { answer_drafts: "off" })).toBe(true);
  });

  it("stays off when Paul turned it off while the environment says on", () => {
    expect(answerDraftsOn({ answer_drafts: "off" }, { answer_drafts: "on" })).toBe(false);
  });
});

// Finding new companies through the public web index (NS-382): on unless Paul turned it off.
describe("discoverySeedOn", () => {
  it("is on with nothing stored and nothing in the environment (Paul's choice on #794)", () => {
    expect(discoverySeedOn({}, {})).toBe(true);
  });

  it("is off when Paul turned it off in the app, whatever the environment says", () => {
    expect(discoverySeedOn({ discovery_seed: "off" }, { discovery_seed: "on" })).toBe(false);
  });

  it("is off when DISCOVERY_SEED=off and nothing is stored", () => {
    expect(discoverySeedOn({}, { discovery_seed: "off" })).toBe(false);
  });

  it("turns on from Paul's stored setting while the environment says off", () => {
    expect(discoverySeedOn({ discovery_seed: "on" }, { discovery_seed: "off" })).toBe(true);
  });
});

describe("coverLettersOn", () => {
  // NS-390: on by default like the other AI steps; Paul's stored value wins, then the file's.
  it("is on with nothing stored and nothing in the settings file", () => {
    expect(coverLettersOn({}, {})).toBe(true);
  });

  it("is off when the settings file turns it off and nothing is stored", () => {
    expect(coverLettersOn({}, { cover_letters: "off" })).toBe(false);
  });

  it("follows Paul's stored setting over the settings file", () => {
    expect([
      coverLettersOn({ cover_letters: "off" }, { cover_letters: "on" }),
      coverLettersOn({ cover_letters: "on" }, { cover_letters: "off" }),
    ]).toEqual([false, true]);
  });
});
