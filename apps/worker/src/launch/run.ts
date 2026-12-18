import { stripVTControlCharacters } from "node:util";
import {
  appLoginCommand,
  FIRST_RUN_WORDS,
  type FirstRunPorts,
  prepareSettings,
} from "./first-run.js";
import { type ServiceName, serviceLines } from "./output.js";

// `pnpm start` (NS-295 slice 2): the whole of Northstar in one command and one terminal. In order:
// the settings check, the database and services (the one allowed compose form), the database
// updates, the full check (problems only), a build, then the server (API), the app (web) and the
// worker side by side with labelled, quiet output, and the link to open. Ctrl-C stops all three
// and keeps every piece of data; `pnpm stop` then stops the database and services (never
// `down -v`). Plain code over ports, so it is tested without Docker, pnpm or child processes.
// Since #794 it first makes what a first run needs and no person has to (`first-run.ts`: the
// settings files and keys, and after the updates the app's database login), filling only
// placeholders. It passes no setting on: each child loads the settings file it needs (the apps
// `.env.app`, the database updates and compose `.env`), as when run one by one.

// One command: the program, its arguments, the folder it runs in (relative to the repo root) and
// any extra settings it needs (never a secret: the children read their own files).
export type Command = {
  program: string;
  args: string[];
  cwd: string;
  env?: Record<string, string>;
  // Text for the command's input (the database login's statement), never its arguments.
  input?: string;
};

// "missing": the program isn't installed (Docker, most likely).
export type RunResult = { code: number } | { missing: true };

export type Exit = { code: number | null; signal: string | null };

export type Child = {
  exited: Promise<Exit>;
  // Asks the child to stop (SIGTERM), or ends it (SIGKILL) when `force`.
  stop: (force: boolean) => void;
};

export type LaunchPorts = {
  // Runs a command to its end. `show`: its output goes to the terminal (the check's own plain
  // lines); otherwise it is kept out of sight, and a failure names the command that shows it.
  run: (command: Command, show: boolean) => Promise<RunResult>;
  // Starts a long-running app; every output line goes to `onLine`.
  spawn: (command: Command, onLine: (line: string) => void) => Child;
  // Whether the address answers within `ms`.
  waitFor: (
    url: string,
    ms: number,
    ownsReady: () => boolean,
    cancelled: () => boolean,
  ) => Promise<boolean>;
  portAvailable: (port: number) => Promise<boolean>;
  // Resolves after `ms`.
  sleep: (ms: number) => Promise<void>;
  // Calls `handler` once on Ctrl-C (SIGINT) or SIGTERM.
  onStop: (handler: () => void) => void;
  print: (text: string) => void;
  // The Node.js that runs the launcher, so the children use the same one.
  node: string;
  // The settings files, the keys and the Claude key question (#794).
  settings: FirstRunPorts;
};

// Where Paul opens Northstar: the web app's own name (ADR-0018: sign-in works only there).
export const APP_LINK = "http://northstar.localhost:3100";
// The same app on the address it listens on, to know when it answers.
const APP_READY_URL = "http://127.0.0.1:3100/";
// How long the app may take to answer before the launcher says it is slow.
const READY_MS = 90_000;
// How long the apps get to stop on Ctrl-C before they are ended.
const STOP_MS = 10_000;
// A child's exit and Ctrl-C arrive together; this lets Ctrl-C be seen first, so a stop isn't
// mistaken for a crash.
const SETTLE_MS = 300;

const CHECK = ["--env-file-if-exists=.env.app", "apps/worker/dist/bin.js", "check"];

export function steps(node: string) {
  return {
    settings: { program: node, args: [...CHECK, "--settings"], cwd: "." },
    stack: {
      program: "docker",
      args: ["compose", "-f", "docker-compose.yml", "up", "-d", "--wait"],
      cwd: ".",
    },
    migrate: {
      program: "pnpm",
      args: ["--silent", "--filter", "@northstar/db", "db:migrate"],
      cwd: ".",
    },
    ready: { program: node, args: [...CHECK, "--ready"], cwd: "." },
    build: {
      program: "pnpm",
      args: [
        "--silent",
        "turbo",
        "run",
        "build",
        "--filter=@northstar/api",
        "--filter=@northstar/web",
        "--filter=@northstar/worker",
        "--output-logs=errors-only",
      ],
      cwd: ".",
    },
  } satisfies Record<string, Command>;
}

export function services(node: string): Record<ServiceName, Command> {
  return {
    server: {
      program: node,
      args: ["--env-file-if-exists=../../.env.app", "dist/bin.js"],
      cwd: "apps/api",
    },
    app: {
      program: node,
      args: [
        "node_modules/next/dist/bin/next",
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        "3100",
      ],
      cwd: "apps/web",
      env: { NEXT_TELEMETRY_DISABLED: "1" },
    },
    worker: {
      program: node,
      args: ["--env-file-if-exists=../../.env.app", "dist/bin.js"],
      cwd: "apps/worker",
    },
  };
}

// Each app in the words a person uses.
const SERVICE_WORDS: Record<ServiceName, string> = {
  server: "server",
  app: "app",
  worker: "background worker",
};

export const WORDS = {
  starting: "Starting Northstar…",
  portBusy:
    "Port 3100 is already in use. If Northstar is open in another terminal, stop it there first. Otherwise close the app using that port, then run: pnpm start",
  stack: "Starting the database and services (the first time can take a few minutes)…",
  noDocker:
    "Northstar needs Docker to run its database. Install Docker Desktop, open it, then run: pnpm start",
  stackFailed:
    "Northstar couldn't start its database and services. Make sure Docker Desktop is open and running, then run: pnpm start\n  To see the details, run: docker compose -f docker-compose.yml up -d --wait",
  migrate: "Updating the database…",
  migrateFailed:
    "Northstar couldn't update its database. To see the details, run: pnpm --filter @northstar/db db:migrate",
  build: "Getting the apps ready…",
  buildFailed: "Northstar couldn't get its apps ready. To see the details, run: pnpm build",
  open: `Northstar is running. Open ${APP_LINK} in your browser.\nTo stop it, press Ctrl-C.`,
  signInAbove: "Sign in with the sign-in key shown above.",
  slow: `The app is taking longer than usual to start. Try opening ${APP_LINK} in a minute.\nTo stop Northstar, press Ctrl-C.`,
  stopping: "Stopping Northstar…",
  stopped:
    "Northstar has stopped. Your data is kept.\nThe database and services are still running; to stop them too, run: pnpm stop",
  crashed: (name: ServiceName) =>
    `Northstar's ${SERVICE_WORDS[name]} stopped unexpectedly, so Northstar is stopping. The lines above may say why. To try again, run: pnpm start`,
  stackStopped: "The database and services have stopped. Your data is kept.",
  stopFailed:
    "Northstar couldn't stop its database and services. Make sure Docker Desktop is open, then run: pnpm stop",
};

export async function launch(ports: LaunchPorts): Promise<number> {
  const s = steps(ports.node);
  ports.print(WORDS.starting);
  if (!(await ports.portAvailable(3100))) return fail(ports, WORDS.portBusy);
  const first = await prepareSettings(ports.settings);
  // The check prints its own plain lines; a failure there has said what to do.
  if (!ok(await ports.run(s.settings, true))) return 1;
  ports.print(WORDS.stack);
  const stack = await ports.run(s.stack, false);
  if ("missing" in stack) return fail(ports, WORDS.noDocker);
  if (stack.code !== 0) return fail(ports, WORDS.stackFailed);
  ports.print(WORDS.migrate);
  if (!ok(await ports.run(s.migrate, false))) return fail(ports, WORDS.migrateFailed);
  // The updates made the app's login; it gets the apps file's password once, while it can't log
  // in, or again when the file still holds the one this start wrote (NS-430: the apps' file was
  // made again).
  const login = appLoginCommand(
    await ports.settings.read(".env"),
    await ports.settings.read(".env.app"),
    ports.settings.random(16),
    first.appPasswordSha256,
  );
  if (login !== null && !ok(await ports.run(login, false))) {
    return fail(ports, FIRST_RUN_WORDS.loginFailed);
  }
  if (!ok(await ports.run(s.ready, true))) return 1;
  ports.print(WORDS.build);
  if (!ok(await ports.run(s.build, false))) return fail(ports, WORDS.buildFailed);
  return runServices(ports, first.signinKeyMade);
}

async function runServices(ports: LaunchPorts, signinKeyMade: boolean): Promise<number> {
  let stopping = false;
  const stopRequested = new Promise<"stop">((resolve) =>
    ports.onStop(() => {
      stopping = true;
      resolve("stop");
    }),
  );
  const readyNames = new Set<ServiceName>();
  let childEnded = false;
  const running = (Object.entries(services(ports.node)) as [ServiceName, Command][]).map(
    ([name, command]) => {
      const show = serviceLines(name, () => performance.now());
      const child = ports.spawn(command, (line) => {
        if (readyLine(name, line)) readyNames.add(name);
        const shown = show(line);
        if (shown !== null) ports.print(shown);
      });
      return {
        name,
        child,
        exit: child.exited.then((exit) => {
          childEnded = true;
          return { name, exit };
        }),
      };
    },
  );
  const firstExit = Promise.race(running.map((r) => r.exit));
  const ready = ports
    .waitFor(
      APP_READY_URL,
      READY_MS,
      () => readyNames.size === 3 && !childEnded && !stopping,
      () => childEnded || stopping,
    )
    .then((answered) => ({ answered }));
  const early = await Promise.race([ready, firstExit, stopRequested]);
  if (typeof early === "object" && "answered" in early && !childEnded && !stopping) {
    ports.print(early.answered ? WORDS.open : WORDS.slow);
    if (signinKeyMade) ports.print(WORDS.signInAbove);
  }
  const ended = await Promise.race([firstExit, stopRequested]);
  // A Ctrl-C reaches the apps too, and their exits may be seen first: wait a moment for it.
  await ports.sleep(SETTLE_MS);
  const crashed = ended !== "stop" && !stopping ? ended.name : null;
  if (crashed !== null) ports.print(WORDS.crashed(crashed));
  else ports.print(WORDS.stopping);
  await stopAll(ports, running);
  if (crashed !== null) return 1;
  ports.print(WORDS.stopped);
  return 0;
}

// Asks every app to stop, and ends any still running after STOP_MS.
async function stopAll(
  ports: LaunchPorts,
  running: { child: Child; exit: Promise<unknown> }[],
): Promise<void> {
  for (const r of running) r.child.stop(false);
  const all = Promise.all(running.map((r) => r.exit)).then(() => "done" as const);
  if ((await Promise.race([all, ports.sleep(STOP_MS)])) !== "done") {
    for (const r of running) r.child.stop(true);
    await all;
  }
}

// `pnpm stop`: the database and services stop, and every volume (the data) stays. Never `down`,
// which would remove the containers, and never `down -v`, which deletes the data.
export async function stopStack(ports: Pick<LaunchPorts, "run" | "print">): Promise<number> {
  const result = await ports.run(
    { program: "docker", args: ["compose", "-f", "docker-compose.yml", "stop"], cwd: "." },
    false,
  );
  if ("missing" in result || result.code !== 0) return fail(ports, WORDS.stopFailed);
  ports.print(WORDS.stackStopped);
  return 0;
}

const ok = (result: RunResult) => !("missing" in result) && result.code === 0;

function fail(ports: Pick<LaunchPorts, "print">, words: string): number {
  ports.print(words);
  return 1;
}

// Only recognizable startup announcements on this child's pipe establish ownership.
export function readyLine(service: ServiceName, line: string): boolean {
  const text = stripVTControlCharacters(line).trim();
  if (service === "app") return /^(?:✓|✔) Ready in \d+(?:\.\d+)?(?:ms|s)$/.test(text);
  try {
    const value = JSON.parse(text) as { msg?: unknown };
    return value?.msg === (service === "server" ? "api listening" : "worker started");
  } catch {
    return false;
  }
}
