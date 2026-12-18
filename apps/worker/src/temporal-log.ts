import { ApplicationFailure } from "@temporalio/common";
import { DefaultLogger, type LogEntry, Runtime } from "@temporalio/worker";

// What Temporal's SDK logs, as the worker's own one-line JSON (NS-534). Its default logger prints
// the whole error object and the bundler's report as plain text, which `pnpm start` can't sort by
// level: one wrong setting filled the terminal with stack traces.

// Expected in Northstar: the apply-browser pool runs activities only.
const EXPECTED = new Set(["No workflows registered, not polling for workflow tasks"]);

const text = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined;

// Our activities give an ApplicationFailure the class name of what went wrong, or fixed words.
const CLASS_NAME = /^[A-Z][A-Za-z]+$/;

function errorClass(error: unknown): string | undefined {
  if (error instanceof ApplicationFailure) {
    return CLASS_NAME.test(error.message) ? error.message : (error.type ?? "ApplicationFailure");
  }
  return error instanceof Error ? error.constructor.name : undefined;
}

// The SDK ends some of its own messages with an error's text ("Error while …: <text>").
const sdkWords = (message: string): string =>
  message.startsWith("Error while ") ? (message.split(": ", 1)[0] ?? message) : message;

// The fields kept are names and ids. An error's own message can quote what it read, so it is kept
// only for a failed activity's ApplicationFailure, whose message our activities choose (a class name
// or a setting); the SDK words its own with the error's text.
export function temporalLine(entry: LogEntry): string {
  const { activityType, attempt, error, taskQueue, workflowId } = entry.meta ?? {};
  const task = text(activityType);
  const failed = entry.message === "Activity failed" && task !== undefined;
  const cause = errorClass(error);
  return JSON.stringify({
    level: EXPECTED.has(entry.message) ? "info" : entry.level.toLowerCase(),
    msg: failed
      ? `a background task failed (${task}: ${cause ?? "unknown"})`
      : sdkWords(entry.message),
    taskQueue: text(taskQueue),
    workflowId: text(workflowId),
    attempt: typeof attempt === "number" ? attempt : undefined,
    errorClass: cause,
    reason: failed && error instanceof ApplicationFailure ? error.message : undefined,
  });
}

// Before the first NativeConnection or Worker: the SDK takes its logger once per process.
export function installTemporalLog(write: (line: string) => void = console.error): void {
  Runtime.install({ logger: new DefaultLogger("INFO", (entry) => write(temporalLine(entry))) });
}
