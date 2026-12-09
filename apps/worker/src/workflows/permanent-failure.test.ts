import { ActivityFailure, ApplicationFailure, RetryState } from "@temporalio/common";
import { describe, expect, it } from "vitest";
import { isPermanentFailure } from "./permanent-failure.js";
import { PERMANENT } from "./types.js";

// How a workflow tells a permanent activity failure from one that used up its retries (NS-357).

const failed = (cause: Error) =>
  new ActivityFailure(
    "activity failed",
    "readGoogle",
    "1",
    RetryState.NON_RETRYABLE_FAILURE,
    "w",
    cause,
  );

describe("isPermanentFailure", () => {
  it("is true for an activity that threw a permanent error", () => {
    expect(
      isPermanentFailure(failed(ApplicationFailure.nonRetryable("GmailError", PERMANENT))),
    ).toBe(true);
  });

  it("is false for a retryable failure, another type, a bare error or nothing", () => {
    expect([
      isPermanentFailure(failed(ApplicationFailure.retryable("GmailError", "GoogleReadFailed"))),
      isPermanentFailure(failed(ApplicationFailure.nonRetryable("bad id", "InvalidInput"))),
      isPermanentFailure(ApplicationFailure.nonRetryable("GmailError", PERMANENT)),
      isPermanentFailure(undefined),
    ]).toEqual([false, false, false, false]);
  });
});
