import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { createServer as createSocketServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { browserRuns } from "../check/run.js";
import type { FirstRunPorts, SettingsFile } from "./first-run.js";
import { lineSplitter } from "./output.js";
import type { Child, Command, Exit, LaunchPorts, RunResult } from "./run.js";

// The launcher's ports on real child processes (NS-295 slice 2). `env` is the launcher's own
// environment, handed in by bin.ts (the only file that reads process.env). The launcher loads no
// settings file into it, so no child gets a secret from the launcher: each loads its own. The
// first run's settings ports (#794, below) write and read those files, never passing them on.

// How long one "is the app answering yet?" request may take, and the pause between them.
const PROBE_MS = 2_000;
const PROBE_GAP_MS = 1_000;

export function nodePorts(env: Record<string, string | undefined>, root: URL): LaunchPorts {
  const cwdOf = (command: Command) => fileURLToPath(new URL(`${command.cwd}/`, root));
  const envOf = (command: Command) => ({ ...env, ...command.env });
  return {
    node: process.execPath,
    print: (text) => console.log(text),
    settings: settingsPorts(root, homedir()),
    run: (command, show) =>
      new Promise<RunResult>((resolve) => {
        const out = show ? "inherit" : "ignore";
        const child = spawn(command.program, command.args, {
          cwd: cwdOf(command),
          env: envOf(command),
          stdio: [command.input === undefined ? "ignore" : "pipe", out, out],
        });
        child.on("error", (error: NodeJS.ErrnoException) =>
          resolve(error.code === "ENOENT" ? { missing: true } : { code: 1 }),
        );
        child.on("close", (code) => resolve({ code: code ?? 1 }));
        if (command.input !== undefined && child.stdin !== null) {
          // A child that ends before reading it must not crash the launcher.
          child.stdin.on("error", () => {});
          child.stdin.end(command.input);
        }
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
    portAvailable: (port) =>
      new Promise<boolean>((resolve) => {
        const socket = createSocketServer();
        socket.once("error", () => resolve(false));
        socket.listen({ port, host: "127.0.0.1", exclusive: true }, () =>
          socket.close(() => resolve(true)),
        );
      }),
    waitFor: async (url, ms, ownsReady, cancelled) => {
      const until = Date.now() + ms;
      while (Date.now() < until && !cancelled()) {
        // A response alone may belong to an older process. Owned children must be ready too.
        const answered = await fetch(url, {
          redirect: "manual",
          signal: AbortSignal.timeout(PROBE_MS),
        }).then(
          (response) => response.status < 500,
          () => false,
        );
        if (answered && ownsReady()) return true;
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

// Only this user may read the files made here (the settings hold passwords and keys).
const PRIVATE_FILE = 0o600;
const PRIVATE_FOLDER = 0o700;

// The first run's settings files in the repo root and the vault key under the home folder (#794).
// A file is made with `wx`, so one that appeared meanwhile is never written over.
export function settingsPorts(root: URL, home: string): FirstRunPorts {
  const pathOf = (name: SettingsFile) => fileURLToPath(new URL(name, root));
  return {
    read: (name) => readFile(pathOf(name), "utf8").catch(() => null),
    create: (name, text) => createPrivate(pathOf(name), text),
    replace: async (name, text) => {
      // Written beside it, then moved over it, so a crash never leaves half a file.
      const temp = `${pathOf(name)}.${randomBytes(6).toString("hex")}.tmp`;
      try {
        await writeFile(temp, text, { flag: "wx", mode: PRIVATE_FILE });
        await rename(temp, pathOf(name));
      } catch (error) {
        await rm(temp, { force: true });
        throw error;
      }
    },
    vaultKeyFile: async (text) => {
      // Outside the repo, so the key never sits next to the code it opens.
      const folder = join(home, ".northstar");
      await mkdir(folder, { recursive: true, mode: PRIVATE_FOLDER });
      const path = join(folder, "vault.key");
      await createPrivate(path, text);
      return path;
    },
    random: (bytes) => randomBytes(bytes),
    findBrowser: () => findBrowser(home),
    askSecret: askHidden,
    print: (text) => console.log(text),
  };
}

// Where a full Chromium or Chrome usually is: Playwright's own Chromium (newest first; never its
// headless shell, which lives in another folder), then the system's. Each is only looked at
// (`browserRuns`: a file this user may run), never run.
export async function findBrowser(home: string): Promise<string | null> {
  const cache = join(home, ".cache", "ms-playwright");
  const builds = (await readdir(cache).catch(() => [] as string[]))
    .map((name) => ({ name, n: Number(/^chromium-(\d+)$/.exec(name)?.[1] ?? Number.NaN) }))
    .filter((b) => Number.isInteger(b.n))
    .sort((a, b) => b.n - a.n)
    .flatMap((b) =>
      ["chrome-linux64", "chrome-linux"].map((d) => join(cache, b.name, d, "chrome")),
    );
  const system = ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const path of [...builds, ...system]) {
    if (await browserRuns(path)) return path;
  }
  return null;
}

async function createPrivate(path: string, text: string): Promise<boolean> {
  try {
    await writeFile(path, text, { flag: "wx", mode: PRIVATE_FILE });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return false;
    throw error;
  }
}

// Reads one line from the terminal without showing it; null with no terminal (nothing to ask).
// Ctrl-C answers empty, as a skip. Backspace removes a character.
export function askHidden(prompt: string): Promise<string | null> {
  const input = process.stdin;
  if (!input.isTTY) return Promise.resolve(null);
  process.stdout.write(prompt);
  return new Promise((resolve) => {
    let typed = "";
    let done = false;
    // The terminal always gets its echo back, even when the launcher ends while asking.
    const restore = () => {
      if (input.isTTY) input.setRawMode(false);
    };
    const finish = (answer: string) => {
      if (done) return;
      done = true;
      input.off("data", onData);
      input.off("end", skip);
      input.off("error", skip);
      process.off("exit", restore);
      restore();
      input.pause();
      process.stdout.write("\n");
      resolve(answer);
    };
    // The input ended or failed: nothing more can be typed, so it is a skip.
    const skip = () => finish("");
    const onData = (chunk: Buffer) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\r" || char === "\n") return finish(typed);
        if (char === "\u0003") return finish("");
        if (char === "\u007f" || char === "\b") typed = typed.slice(0, -1);
        else if (char >= " ") typed += char;
      }
    };
    process.once("exit", restore);
    input.once("end", skip);
    input.once("error", skip);
    input.setRawMode(true);
    input.resume();
    input.on("data", onData);
  });
}
