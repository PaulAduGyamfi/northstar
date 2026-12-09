// From @temporalio/common, which @temporalio/workflow re-exports: the same classes inside the
// bundle, and importable by a unit test outside a workflow.
import { ActivityFailure, ApplicationFailure } from "@temporalio/common";
import { PERMANENT } from "./types.js";

// Whether an activity's failure was a permanent error (NS-357): the activity threw it as a
// non-retryable ApplicationFailure of type PERMANENT, so Temporal tried it once. Plain code, used
// by workflows to record a letter that says retrying won't help.
export function isPermanentFailure(error: unknown): boolean {
  return (
    error instanceof ActivityFailure &&
    error.cause instanceof ApplicationFailure &&
    error.cause.type === PERMANENT
  );
}
