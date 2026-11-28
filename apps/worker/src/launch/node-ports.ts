import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { lineSplitter } from "./output.js";
import type { Child, Command, Exit, LaunchPorts, RunResult } from "./run.js";

// The launcher's ports on real child processes (NS-295 slice 2). `env` is the launcher's own
// environment, handed in by bin.ts (the only file that reads process.env); the launcher loads no
// settings file, so it holds no secret, and each child loads its own.

// How long one "is the app answering yet?" request may take, and the pause between them.
const PROBE_MS = 2_000;
const PROBE_GAP_MS = 1_000;

export function nodePorts(env: Record<string, string | undefined>, root: URL): LaunchPorts {
  const cwdOf = (command: Command) => fileURLToPath(new URL(`${command.cwd}/`, root));
  const envOf = (command: Command) => ({ ...env, ...command.env });
  return {
    node: process.execPath,
    print: (text) => console.log(text),
    run: (command, show) =>
      new Promise<RunResult>((resolve) => {
        const child = spawn(command.program, command.args, {
          cwd: cwdOf(command),
          env: envOf(command),
          stdio: show ? ["ignore", "inherit", "inherit"] : "ignore",
        });
        child.on("error", (error: NodeJS.ErrnoException) =>
          resolve(error.code === "ENOENT" ? { missing: true } : { code: 1 }),
        );
        child.on("close", (code) => resolve({ code: code ?? 1 }));
      }),
    spawn: (command, onLine) => {
      const child = spawn(command.program, command.args, {
        cwd: cwdOf(command),
        env: envOf(command),
        stdio: ["ignore", "pipe", "pipe"],
      });
      for (const stream of [child.stdout, child.stderr]) {
        const lines = lineSplitter(onLine);
        stream.setEncoding("utf8");
        stream.on("data", (chunk: string) => lines.push(chunk));
        stream.on("end", () => lines.end());
      }
      const exited = new Promise<Exit>((resolve) => {
        child.on("error", () => resolve({ code: 1, signal: null }));
        child.on("exit", (code, signal) => resolve({ code, signal }));
      });
      const stopper: Child["stop"] = (force) => {
        // Only a child still running is signalled.
        if (child.exitCode === null && child.signalCode === null) {
          child.kill(force ? "SIGKILL" : "SIGTERM");
        }
      };
      return { exited, stop: stopper };
    },
    waitFor: async (url, ms) => {
      const until = Date.now() + ms;
      while (Date.now() < until) {
        // Any answer counts (a redirect to sign-in included): the app is up.
        const answered = await fetch(url, {
          redirect: "manual",
          signal: AbortSignal.timeout(PROBE_MS),
        }).then(
          () => true,
          () => false,
        );
        if (answered) return true;
        await new Promise((resolve) => setTimeout(resolve, PROBE_GAP_MS));
      }
      return false;
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    onStop: (handler) => {
      let called = false;
      // Kept for every later Ctrl-C too, so a second press doesn't end the launcher before the
      // apps (it ends them itself after its wait).
      const once = () => {
        if (!called) {
          called = true;
          handler();
        }
      };
      process.on("SIGINT", once);
      process.on("SIGTERM", once);
    },
  };
}
