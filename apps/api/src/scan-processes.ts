import { fork, spawn } from "node:child_process";
import { AlertProgress, AlertResult, type BoardResult, type Progress } from "./manual-scan.js";

// The same CLI and board lease as the background poll. Wait for stdout to
// close before interpreting the summary, which can arrive after process exit.
export function pollBoards(): Promise<BoardResult> {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--env-file-if-exists=../../.env.app", "dist/bin.js", "poll"],
      {
        cwd: new URL("../../../packages/sources/", import.meta.url),
        stdio: ["ignore", "pipe", "ignore"],
      },
    );
    let summary = "";
    child.stdout.on("data", (chunk: Buffer) => {
      if (summary.length < 4096) summary += chunk.toString("utf8").slice(0, 4096 - summary.length);
    });
    child.once("error", () => resolve("failed"));
    child.once("close", (code) => {
      if (code !== 0) resolve("failed");
      else if (summary.includes("Another board poll is running")) resolve("busy");
      else if (summary.includes("No boards due.")) resolve("nothing_due");
      else resolve("done");
    });
  });
}

// Run only the worker's read-only alert command. No grant, mail or user input
// crosses the IPC channel. A missing result or unexpected exit fails closed.
export function scanAlerts(progress: (counts: Progress) => void): Promise<AlertResult> {
  return new Promise((resolve) => {
    const worker = new URL("../../worker/", import.meta.url);
    const child = fork(new URL("dist/bin.js", worker), ["scan-alerts"], {
      cwd: worker,
      execArgv: ["--env-file-if-exists=../../.env.app"],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    // Allow the Gmail client's retries. A large inbox may take longer than
    // this overall, so reset the timeout on each progress report.
    const watchdog = setTimeout(() => child.kill(), 10 * 60_000);
    let result: AlertResult | undefined;
    child.on("message", (message) => {
      const update = AlertProgress.safeParse(message);
      if (update.success) {
        watchdog.refresh();
        progress(update.data);
      } else result = AlertResult.safeParse(message).data;
    });
    child.once("error", () => {
      clearTimeout(watchdog);
      resolve({ state: "failed" });
    });
    child.once("close", (code) => {
      clearTimeout(watchdog);
      resolve(code === 0 && result ? result : { state: "failed" });
    });
  });
}
