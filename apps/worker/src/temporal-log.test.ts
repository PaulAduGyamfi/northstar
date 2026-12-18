import { ApplicationFailure } from "@temporalio/common";
import { Runtime } from "@temporalio/worker";
import { describe, expect, it } from "vitest";
import { shownLine } from "./launch/output.js";
import { installTemporalLog, temporalLine } from "./temporal-log.js";

const line = (level: "INFO" | "WARN", message: string, meta: Record<string, unknown> = {}) =>
  temporalLine({ level, message, meta, timestampNanos: 0n });

describe("what Temporal logs in the worker (NS-534)", () => {
  it("says a failed task in one line that names the setting to check", () => {
    const failed = line("WARN", "Activity failed", {
      activityType: "readGoogle",
      workflowId: "google-reads-inbox",
      taskToken: "opaque-task-id",
      error: ApplicationFailure.retryable(
        "RECRUITER_EXTRACT must be on or off",
        "GoogleReadFailed",
      ),
    });
    expect([failed.includes("\n"), failed.includes("opaque-task-id")]).toEqual([false, false]);
    expect(shownLine("worker", failed)).toBe(
      "[worker] a background task failed (readGoogle: GoogleReadFailed) (check the setting RECRUITER_EXTRACT)",
    );
  });

  it("never keeps the message of an error our activities didn't word", () => {
    const failed = line("WARN", "Activity failed", {
      activityType: "readGoogle",
      error: new TypeError("person@example.com wrote something"),
    });
    expect(JSON.parse(failed)).toEqual({
      level: "warn",
      msg: "a background task failed (readGoogle: TypeError)",
      errorClass: "TypeError",
    });
  });

  it("says which error failed a task, also one that gave its class no name", () => {
    class DailyLimit extends Error {}
    const causes = [
      ApplicationFailure.retryable("GmailError", "GoogleReadFailed"),
      new DailyLimit(),
    ];
    expect(
      causes.map((error) =>
        shownLine("worker", line("WARN", "Activity failed", { activityType: "readGoogle", error })),
      ),
    ).toEqual([
      "[worker] a background task failed (readGoogle: GmailError)",
      "[worker] a background task failed (readGoogle: DailyLimit)",
    ]);
  });

  it("cuts an error's text off Temporal's own message", () => {
    const told = "Failed to parse activity args: person@example.com";
    const logged = line("WARN", `Error while processing ActivityTask.start: ${told}`, {
      error: ApplicationFailure.fromError(new TypeError("x"), { message: told }),
    });
    expect(JSON.parse(logged)).toEqual({
      level: "warn",
      msg: "Error while processing ActivityTask.start",
      errorClass: "TypeError",
    });
  });

  it("leaves Temporal's start-up reports out of pnpm start", () => {
    for (const logged of [
      line("INFO", "asset workflow-bundle.js 1 MiB\nwebpack compiled successfully"),
      line("INFO", "Worker state changed", { state: "RUNNING" }),
      line("WARN", "No workflows registered, not polling for workflow tasks"),
    ]) {
      expect(shownLine("worker", logged)).toBe(null);
    }
  });

  it("is the logger Temporal's own runtime uses once installed", async () => {
    const lines: string[] = [];
    installTemporalLog((written) => lines.push(written));
    const runtime = Runtime.instance();
    runtime.logger.debug("hidden");
    runtime.logger.warn("Worker is slow");
    expect(lines).toEqual(['{"level":"warn","msg":"Worker is slow"}']);
    await runtime.shutdown();
  });
});
