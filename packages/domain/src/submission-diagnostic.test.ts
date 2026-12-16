import { describe, expect, it } from "vitest";
import {
  keptScreenshot,
  MAX_DIAGNOSTIC_SCREENSHOT_BYTES,
  MAX_TRACE_STEPS,
  SubmissionTrace,
  traceRecorder,
} from "./submission-diagnostic.js";

// The stopped submission's trace and screenshot rules (NS-358). Synthetic bytes only.

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

describe("traceRecorder", () => {
  it("records each step with how it ended, and the ending's reason", () => {
    const trace = traceRecorder();
    trace.start("open");
    trace.end("done");
    trace.start("fill");
    trace.end("done");
    trace.start("submit");
    trace.end("challenge");
    expect(trace.read("captcha")).toEqual({
      reason: "captcha",
      steps: [
        { step: "open", outcome: "done" },
        { step: "fill", outcome: "done" },
        { step: "submit", outcome: "challenge" },
      ],
    });
  });

  it("gives the steps reached without a reason, a running one read as failed", () => {
    const trace = traceRecorder();
    trace.start("open");
    trace.end("done");
    trace.start("fill");
    trace.end("done");
    trace.start("submit");
    expect(trace.steps()).toEqual([
      { step: "open", outcome: "done" },
      { step: "fill", outcome: "done" },
      { step: "submit", outcome: "failed" },
    ]);
  });

  it("reads a step still running when the driver threw as failed, never as finished", () => {
    const trace = traceRecorder();
    trace.start("open");
    trace.end("done");
    trace.start("submit");
    expect(trace.read("driver_error").steps).toEqual([
      { step: "open", outcome: "done" },
      { step: "submit", outcome: "failed" },
    ]);
  });

  it("closes a step left running as failed when the next one starts", () => {
    const trace = traceRecorder();
    trace.start("submit");
    trace.start("close");
    trace.end("done");
    expect(trace.read("driver_error").steps).toEqual([
      { step: "submit", outcome: "failed" },
      { step: "close", outcome: "done" },
    ]);
  });

  it("keeps at most the newest steps a trace allows", () => {
    const trace = traceRecorder();
    for (let i = 0; i < MAX_TRACE_STEPS + 3; i += 1) {
      trace.start(i === MAX_TRACE_STEPS + 2 ? "close" : "open");
      trace.end("done");
    }
    const steps = trace.read("driver_error").steps;
    expect([steps.length, steps.at(-1)]).toEqual([
      MAX_TRACE_STEPS,
      { step: "close", outcome: "done" },
    ]);
  });
});

describe("SubmissionTrace", () => {
  it("refuses a step, outcome or field outside the fixed codes", () => {
    const parse = (value: unknown) => SubmissionTrace.safeParse(value).success;
    expect([
      parse({ reason: "captcha", steps: [{ step: "open", outcome: "done" }] }),
      parse({ reason: "captcha", steps: [{ step: "type", outcome: "done" }] }),
      parse({ reason: "captcha", steps: [{ step: "open", outcome: "ok" }] }),
      parse({ reason: "anything", steps: [] }),
      parse({ reason: "captcha", steps: [], value: "Ada" }),
    ]).toEqual([true, false, false, false, false]);
  });
});

describe("keptScreenshot", () => {
  it("keeps a PNG within the limit and drops anything else, never cutting it", () => {
    const tooBig = new Uint8Array(MAX_DIAGNOSTIC_SCREENSHOT_BYTES + 1);
    tooBig.set(PNG.subarray(0, 8));
    expect([
      keptScreenshot(PNG),
      keptScreenshot(tooBig),
      keptScreenshot(new Uint8Array([0xff, 0xd8, 0xff])),
      keptScreenshot(new Uint8Array()),
      keptScreenshot(null),
    ]).toEqual([PNG, null, null, null, null]);
  });
});
