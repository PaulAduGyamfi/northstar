import { describe, expect, it } from "vitest";
import { memorySettings } from "../test/settings-files.js";
import { FIRST_RUN_WORDS } from "./first-run.js";
import { lineSplitter, REPEAT_MS, serviceLines, shownLine } from "./output.js";
import {
  APP_LINK,
  type Child,
  type Command,
  type Exit,
  type LaunchPorts,
  launch,
  type RunResult,
  readyLine,
  stopStack,
  WORDS,
} from "./run.js";

// `pnpm start` and `pnpm stop` (NS-295 slice 2) on fakes: no Docker, pnpm, child process or
// network. Each fake child exits only when the test (or a stop) says so.

type FakeChild = Child & { name: string; exit: (e: Exit) => void; stops: boolean[] };

function fakes(options: {
  results?: Partial<Record<string, RunResult>>;
  answers?: boolean;
  occupied?: boolean;
  exitImmediately?: string;
  silent?: string[];
  // Lines the worker prints once it has started.
  workerSays?: string[];
  // Children that ignore a polite stop (they end only when forced).
  stubborn?: string[];
  // The short wait after an app's exit (by default it passes at once).
  settle?: () => Promise<void>;
  // The settings files (#794); none by default, so the first run makes nothing in these tests.
  files?: Parameters<typeof memorySettings>[0];
}) {
  const settings = memorySettings(options.files ?? {});
  const ran: string[] = [];
  // Each command's input, in order (the app login's statement, NS-430).
  const inputs: string[] = [];
  const printed: string[] = [];
  const children: FakeChild[] = [];
  let stop: () => void = () => {};
  let afterReady: () => void = () => {};
  const readySeen = new Promise<void>((resolve) => {
    afterReady = resolve;
  });
  const keyOf = (c: Command) => [c.program, ...c.args].join(" ");
  const ports: LaunchPorts = {
    node: "node",
    portAvailable: async () => !options.occupied,
    run: async (command) => {
      const key = keyOf(command);
      ran.push(key);
      inputs.push("input" in command && typeof command.input === "string" ? command.input : "");
      const match = Object.entries(options.results ?? {}).find(([part]) => key.includes(part));
      return match?.[1] ?? { code: 0 };
    },
    spawn: (command, onLine) => {
      let resolveExit: (e: Exit) => void = () => {};
      const exited = new Promise<Exit>((resolve) => {
        resolveExit = resolve;
      });
      const name = command.cwd;
      const child: FakeChild = {
        name,
        exited,
        stops: [],
        exit: (e) => resolveExit(e),
        stop: (force) => {
          child.stops.push(force);
          if (force || !(options.stubborn ?? []).includes(name)) {
            resolveExit({ code: null, signal: force ? "SIGKILL" : "SIGTERM" });
          }
        },
      };
      if (!options.silent?.includes(name)) {
        onLine(
          name === "apps/web"
            ? "✓ Ready in 123ms"
            : JSON.stringify({ msg: name === "apps/api" ? "api listening" : "worker started" }),
        );
      }
      if (name === "apps/worker") for (const line of options.workerSays ?? []) onLine(line);
      if (name === options.exitImmediately) child.exit({ code: 1, signal: null });
      children.push(child);
      return child;
    },
    waitFor: async (_url, _ms, ownsReady) => {
      afterReady();
      return (options.answers ?? true) && ownsReady();
    },
    // The settle wait passes at once; the stop wait only after the apps had a turn to stop.
    sleep: (ms) => (ms < 1_000 ? (options.settle?.() ?? Promise.resolve()) : tick()),
    onStop: (handler) => {
      stop = handler;
    },
    print: (text) => printed.push(text),
    settings: settings.ports,
  };
  return { ports, ran, inputs, printed, children, readySeen, pressCtrlC: () => stop(), settings };
}

// Lets the launcher reach its next wait.
const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("pnpm start (NS-295 slice 2)", () => {
  it("runs the settings check, the stack, the updates, the full check and a build, in that order", async () => {
    const f = fakes({});
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    expect(f.ran).toEqual([
      "node --env-file-if-exists=.env.app apps/worker/dist/bin.js check --settings",
      "docker compose -f docker-compose.yml up -d --wait",
      "pnpm --silent --filter @northstar/db db:migrate",
      "node --env-file-if-exists=.env.app apps/worker/dist/bin.js check --ready",
      "pnpm --silent turbo run build --filter=@northstar/api --filter=@northstar/web --filter=@northstar/worker --output-logs=errors-only",
    ]);
  });

  it("starts the server, the app and the worker, each from its own folder", async () => {
    const f = fakes({});
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    expect(f.children.map((c) => c.name)).toEqual(["apps/api", "apps/web", "apps/worker"]);
  });

  it("prints the link to open once the app answers", async () => {
    const f = fakes({});
    const done = launch(f.ports);
    await f.readySeen;
    await tick();
    f.pressCtrlC();
    await done;
    expect(f.printed).toContain(WORDS.open);
  });

  it("names northstar.localhost as the link, where sign-in works", () => {
    expect(APP_LINK).toBe("http://northstar.localhost:3100");
  });

  it("says the app is slow, with the link, when it doesn't answer in time", async () => {
    const f = fakes({ answers: false });
    const done = launch(f.ports);
    await f.readySeen;
    await tick();
    f.pressCtrlC();
    await done;
    expect(f.printed).toContain(WORDS.slow);
  });

  it("stops every app on Ctrl-C, says the data is kept and exits cleanly", async () => {
    const f = fakes({});
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    expect([await done, f.children.map((c) => c.stops), f.printed.at(-1)]).toEqual([
      0,
      [[false], [false], [false]],
      WORDS.stopped,
    ]);
  });

  it("ends an app that doesn't stop when asked", async () => {
    const f = fakes({ stubborn: ["apps/worker"] });
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    expect(f.children.map((c) => c.stops)).toEqual([
      [false, true],
      [false, true],
      [false, true],
    ]);
  });

  it("stops the rest and says so in plain words when one app stops unexpectedly", async () => {
    const f = fakes({});
    const done = launch(f.ports);
    await f.readySeen;
    f.children[0]?.exit({ code: 1, signal: null });
    expect([await done, f.printed.at(-1), f.children.map((c) => c.stops.length)]).toEqual([
      1,
      WORDS.crashed("server"),
      [1, 1, 1],
    ]);
  });

  it("calls the worker the background worker when it stops unexpectedly", () => {
    expect(WORDS.crashed("worker")).toBe(
      "Northstar's background worker stopped unexpectedly, so Northstar is stopping. The lines above may say why. To try again, run: pnpm start",
    );
  });

  it("treats an app's exit seen just before Ctrl-C as a stop, not a crash", async () => {
    let settle: () => void = () => {};
    const settled = new Promise<void>((resolve) => {
      settle = resolve;
    });
    const f = fakes({ settle: () => settled });
    const done = launch(f.ports);
    await f.readySeen;
    f.children[2]?.exit({ code: 0, signal: null });
    // The launcher sees the exit first and is waiting out the settle time when Ctrl-C lands.
    await tick();
    f.pressCtrlC();
    settle();
    expect([await done, f.printed.at(-1)]).toEqual([0, WORDS.stopped]);
  });

  it("leaves the app's info lines out of the terminal", async () => {
    const f = fakes({});
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    expect(f.printed.some((p) => p.includes("listening"))).toBe(false);
  });

  it("prints a problem the worker repeats only once (NS-534)", async () => {
    const problem = '{"level":"warn","msg":"heartbeat failed"}';
    const f = fakes({ workerSays: [problem, problem] });
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    expect(f.printed.filter((p) => p.includes("heartbeat"))).toEqual(["[worker] heartbeat failed"]);
  });

  it("starts nothing more when the settings check finds a problem (it printed the fix)", async () => {
    const f = fakes({ results: { "--settings": { code: 1 } } });
    expect([await launch(f.ports), f.ran.length, f.children.length]).toEqual([1, 1, 0]);
  });

  it("asks for Docker Desktop when Docker isn't installed", async () => {
    const f = fakes({ results: { "docker compose": { missing: true } } });
    expect([await launch(f.ports), f.printed.at(-1), f.ran.length]).toEqual([1, WORDS.noDocker, 2]);
  });

  it("asks to open Docker Desktop, and names the command with the details, when the stack won't start", async () => {
    const f = fakes({ results: { "docker compose": { code: 1 } } });
    expect([await launch(f.ports), f.printed.at(-1)]).toEqual([
      1,
      "Northstar couldn't start its database and services. Make sure Docker Desktop is open and running, then run: pnpm start\n  To see the details, run: docker compose -f docker-compose.yml up -d --wait",
    ]);
  });

  it("names the command with the details when the database updates fail", async () => {
    const f = fakes({ results: { "db:migrate": { code: 1 } } });
    expect([await launch(f.ports), f.printed.at(-1), f.ran.length]).toEqual([
      1,
      WORDS.migrateFailed,
      3,
    ]);
  });

  it("starts no app when the full check finds a problem", async () => {
    const f = fakes({ results: { "--ready": { code: 1 } } });
    expect([await launch(f.ports), f.ran.length, f.children.length]).toEqual([1, 4, 0]);
  });

  it("starts no app and names the command with the details when the build fails", async () => {
    const f = fakes({ results: { "turbo run build": { code: 2 } } });
    expect([await launch(f.ports), f.printed.at(-1), f.children.length]).toEqual([
      1,
      WORDS.buildFailed,
      0,
    ]);
  });
});

describe("pnpm stop (NS-295 slice 2)", () => {
  it("stops the database and services with compose stop, which keeps the data", async () => {
    const f = fakes({});
    expect([await stopStack(f.ports), f.ran, f.printed]).toEqual([
      0,
      ["docker compose -f docker-compose.yml stop"],
      [WORDS.stackStopped],
    ]);
  });

  it("never runs down, which removes the containers, or down -v, which deletes the data", async () => {
    const f = fakes({});
    await stopStack(f.ports);
    expect(f.ran.some((r) => r.includes("down"))).toBe(false);
  });

  it("asks to open Docker Desktop when the stack won't stop", async () => {
    const f = fakes({ results: { "docker compose": { code: 1 } } });
    expect([await stopStack(f.ports), f.printed]).toEqual([1, [WORDS.stopFailed]]);
  });
});

describe("what pnpm start shows from the apps (NS-295 slice 2)", () => {
  it("labels a plain line with the app's name", () => {
    expect(shownLine("worker", "something happened")).toBe("[worker] something happened");
  });

  it("leaves out structured info lines", () => {
    expect(shownLine("server", '{"level":"info","msg":"api listening","port":8787}')).toBe(null);
  });

  it("keeps a structured error as its message and the setting its reason names", () => {
    expect(
      shownLine(
        "server",
        '{"level":"error","msg":"api did not start","reason":"NORTHSTAR_SIGNIN_KEY_SHA256: required"}',
      ),
    ).toBe("[server] api did not start (check the setting NORTHSTAR_SIGNIN_KEY_SHA256)");
  });

  it("never shows an error's raw reason, which may quote an address or a parameter", () => {
    expect(
      shownLine(
        "worker",
        '{"level":"error","msg":"worker stopped","reason":"connect ECONNREFUSED to db.example.com as someone"}',
      ),
    ).toBe("[worker] worker stopped");
  });

  it("shows the worker's warning that a bad ALERT_* setting turned alerts off (NS-351)", () => {
    expect(
      shownLine(
        "worker",
        '{"level":"warn","msg":"fresh-job alerts are off","reason":"ALERT_TIME_ZONE"}',
      ),
    ).toBe("[worker] fresh-job alerts are off (check the setting ALERT_TIME_ZONE)");
  });

  it("keeps a structured warning without a reason as its message", () => {
    expect(shownLine("worker", '{"level":"warn","msg":"heartbeat failed","errorClass":"X"}')).toBe(
      "[worker] heartbeat failed",
    );
  });

  it("leaves out the web app's own address, which sign-in doesn't use", () => {
    expect(shownLine("app", "   - Local:        http://127.0.0.1:3100")).toBe(null);
  });

  it("keeps the same words from another app", () => {
    expect(shownLine("worker", "- Local: x")).toBe("[worker] - Local: x");
  });

  it("leaves out Node's notices about a library's own code (NS-534)", () => {
    const notices = [
      "(node:12) [DEP0176] DeprecationWarning: fs.F_OK is deprecated, use fs.constants.F_OK instead",
      "(Use `node --trace-deprecation ...` to show where the warning was created)",
      "(node:12) Warning: something to know",
    ];
    expect(notices.map((line) => shownLine("worker", line))).toEqual([
      null,
      null,
      "[worker] (node:12) Warning: something to know",
    ]);
  });

  it("says a repeated problem once an hour, with how many were left out (NS-534)", () => {
    let now = 0;
    const show = serviceLines("worker", () => now);
    const problem = '{"level":"warn","msg":"heartbeat failed"}';
    const other = '{"level":"warn","msg":"loop state not recorded"}';
    expect([problem, problem, other, problem].map(show)).toEqual([
      "[worker] heartbeat failed",
      null,
      "[worker] loop state not recorded",
      null,
    ]);
    now = REPEAT_MS;
    expect(show(problem)).toBe("[worker] heartbeat failed (and 2 more since it was last shown)");
  });

  it("shows the same task failing for another cause or another application at once (NS-534)", () => {
    const show = serviceLines("worker", () => 0);
    const failed = (errorClass: string, workflowId: string) =>
      show(JSON.stringify({ level: "warn", msg: "a task failed", errorClass, workflowId }));
    expect([
      failed("A", "one"),
      failed("B", "one"),
      failed("A", "two"),
      failed("A", "one"),
    ]).toEqual([
      "[worker] a task failed",
      "[worker] a task failed",
      "[worker] a task failed",
      null,
    ]);
  });

  it.each([
    [{ submitResults: ["application_blocked"] }, "Ashby refused the application"],
    [{ submitResults: ["graphql_error"] }, "Ashby answered with an error"],
    [{ submitResults: ["api_error"] }, "Ashby answered with an error"],
    [{ submitResults: ["form_returned"] }, "Ashby sent the form back"],
    [{ submitResults: ["success_reported"] }, "Ashby reported success"],
    [{ submitResults: ["body_unavailable"] }, "Ashby's answer couldn't be read"],
    [{ submitResults: ["a_new_code"] }, "Ashby's answer couldn't be read"],
    [{ submitResults: [], submitStatuses: [200] }, "Ashby's answer couldn't be read"],
    [{ submitResults: [], submitStatuses: [] }, "Northstar saw no answer from Ashby"],
    [{ submitRequests: 0 }, "Ashby: Northstar didn't see an application go out"],
    [
      { submitRequests: 2, submitResults: ["application_blocked"] },
      "Ashby refused the application; 2 requests went out, and an answer may be missing",
    ],
  ])("says what Ashby answered to a send, never as proof: %o (NS-553)", (seen, words) => {
    const show = serviceLines("worker", () => 0);
    const line = JSON.stringify({ msg: "Ashby post-click network", submitRequests: 1, ...seen });
    const shown = `[worker] ${words} (not proof: look for a receipt or email before applying again)`;
    // Each line is about one send: the same answer to the next one is shown too.
    expect([show(line), show(line)]).toEqual([shown, shown]);
  });

  it("says where Greenhouse's emailed code step stopped, from fixed codes only", () => {
    const tail = " (not proof: look for a receipt or email before applying again)";
    const show = (line: Record<string, unknown>) => shownLine("worker", JSON.stringify(line));
    expect([
      show({ msg: "Greenhouse code wait", window: "paused" }),
      show({ msg: "Greenhouse code wait", window: "opened", wait: "verified", kind: "code" }),
      show({
        msg: "Greenhouse code wait",
        window: "opened",
        wait: "needs_human",
        reason: "ambiguous_content",
      }),
      show({
        msg: "Greenhouse code wait",
        window: "opened",
        wait: "late",
        reason: "jo@example.com",
      }),
      show({ msg: "Greenhouse code step", boxes: 0, typed: true, pressed: true }),
      show({ msg: "Greenhouse code step", boxes: 0, typed: false, pressed: false }),
      show({ msg: "Greenhouse code step", boxes: -1, typed: false, pressed: false }),
      show({
        msg: "Verification mail watch",
        offered: 2,
        readsOk: 30,
        lastError: null,
        judged: { not_verification: 1, ambiguous_window: 1, "jo@example.com": 4 },
      }),
      show({ msg: "Form stop", pressed: false, cause: "country showed no options" }),
      show({ msg: "Form stop", pressed: true, cause: "StepTimeout" }),
      show({ msg: "Form stop", cause: "<b>jo@example.com</b>" }),
    ]).toEqual([
      `[worker] Greenhouse code: your mail couldn't be watched${tail}`,
      `[worker] Greenhouse code: the code email came and was read${tail}`,
      `[worker] Greenhouse code: the code email couldn't be read safely (ambiguous_content)${tail}`,
      `[worker] Greenhouse code: no usable code email came in time${tail}`,
      `[worker] Greenhouse code: typed, and Submit pressed once more${tail}`,
      `[worker] Greenhouse asked for an emailed code, and none was typed${tail}`,
      `[worker] Greenhouse kept the form without its code step as recorded${tail}`,
      `[worker] Mail watch: 30 reads worked, 2 emails looked at (not_verification 1, ambiguous_window 1)${tail}`,
      `[worker] The form stopped before Submit was pressed: country showed no options${tail}`,
      `[worker] The form step stopped after Submit may have been pressed: StepTimeout${tail}`,
      `[worker] The form step stopped after Submit may have been pressed: unread${tail}`,
    ]);
  });

  it("says whether it saw a Lever form go out, never as proof (NS-553)", () => {
    const line = (posted: boolean) => JSON.stringify({ msg: "Lever post-click form", posted });
    expect([shownLine("worker", line(true)), shownLine("worker", line(false))]).toEqual([
      "[worker] Lever: Northstar let the form go out (not proof: look for a receipt or email before applying again)",
      "[worker] Lever: Northstar didn't see the form go out (not proof: look for a receipt or email before applying again)",
    ]);
  });

  it.each([
    [
      { checkAsked: 2, checkAnswered: true },
      "; Lever's own check answered, and the form still didn't go out",
    ],
    [
      { checkAsked: 2, checkAnswered: true, sendRefused: 1 },
      "; Northstar's own guard refused the page's send",
    ],
    [{ checkAsked: 2, checkAnswered: false }, "; Lever's own check was asked and didn't answer"],
    [{ checkAsked: 0, checkAnswered: false }, "; Lever's own check was never asked"],
    [{ checkAsked: 1, checkAnswered: "unread" }, ""],
  ])("says why a Lever form stayed, from fixed values alone: %o (NS-569)", (seen, why) => {
    const line = JSON.stringify({ msg: "Lever post-click form", posted: false, ...seen });
    expect(shownLine("worker", line)).toBe(
      `[worker] Lever: Northstar didn't see the form go out${why} (not proof: look for a receipt or email before applying again)`,
    );
    // A form that went out says nothing about the check.
    const sent = JSON.stringify({ msg: "Lever post-click form", posted: true, ...seen });
    expect(shownLine("worker", sent)).toBe(
      "[worker] Lever: Northstar let the form go out (not proof: look for a receipt or email before applying again)",
    );
  });

  it.each([
    [
      { endedOn: "receipt", answer: "new_page", status: 200 },
      "; the page ended on Lever's receipt address",
    ],
    [
      { endedOn: "form", answer: "new_page", status: 422 },
      "; Lever answered by showing the form again (status 422)",
    ],
    [
      { endedOn: "form", answer: "new_page", status: null },
      "; Lever answered by showing the form again",
    ],
    [
      { endedOn: "form", answer: "same_page", status: null },
      "; Lever hadn't answered when Northstar stopped waiting",
    ],
    [
      { endedOn: "form", answer: "waiting", status: null },
      "; Lever hadn't answered when Northstar stopped waiting",
    ],
    [
      { endedOn: "form", answer: "new_page", status: 1e21 },
      "; Lever answered by showing the form again",
    ],
    [{ endedOn: "form", answer: "unread", status: null }, ""],
    [{ endedOn: "other", answer: "new_page", status: 200 }, "; the page ended on another address"],
    [{ endedOn: "https://x.example/secret", answer: "new_page", status: "text" }, ""],
  ])(
    "says how Lever answered a form that went out, from fixed values alone: %o (NS-575)",
    (seen, how) => {
      const line = JSON.stringify({ msg: "Lever post-click form", posted: true, ...seen });
      expect(shownLine("worker", line)).toBe(
        `[worker] Lever: Northstar let the form go out${how} (not proof: look for a receipt or email before applying again)`,
      );
    },
  );

  it("says in one line that the server didn't answer the web app (NS-534)", () => {
    const show = serviceLines("app", () => 0);
    const dump = ["    at ignore-listed frames {", "  errno: -111,", "  code: 'ECONNREFUSED'", "}"];
    const lines = [
      "Failed to proxy http://127.0.0.1:8787/verification Error: connect ECONNREFUSED 127.0.0.1:8787",
      ...dump,
      "",
      "Error: connect ECONNREFUSED 127.0.0.1:8787",
      ...dump,
      "something else broke",
      "  with its own detail",
    ];
    expect(lines.map(show).filter((shown) => shown !== null)).toEqual([
      "[app] the server didn't answer (normal while Northstar starts)",
      "[app] something else broke",
      "[app]   with its own detail",
    ]);
  });

  it("leaves out blank lines", () => {
    expect(shownLine("app", "   ")).toBe(null);
  });

  it("joins a line split across chunks and keeps the unfinished last one for the end", () => {
    const lines: string[] = [];
    const s = lineSplitter((l) => lines.push(l));
    s.push("one\ntw");
    s.push("o\nthr");
    s.end();
    expect(lines).toEqual(["one", "two", "thr"]);
  });
});

describe("pnpm start's first run (#794)", () => {
  const OWNER = "POSTGRES_USER=northstar\nPOSTGRES_DB=northstar\n";
  const appEnvironment = (password: string) =>
    `DATABASE_URL=postgres://northstar_app:${password}@127.0.0.1:5432/northstar\n`;
  const MARKER = "# ===== Apps: copy everything below into .env.app =====\n";
  const LOGIN = "docker compose -f docker-compose.yml exec -T postgres psql";

  it("gives the app's database login its password right after the updates, before the full check", async () => {
    const f = fakes({ files: { ".env": OWNER, ".env.app": appEnvironment("abc123") } });
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    const login = f.ran.findIndex((r) => r.startsWith(LOGIN));
    expect([
      login,
      f.ran[login - 1]?.includes("db:migrate"),
      f.ran[login + 1]?.includes("check --ready"),
    ]).toEqual([3, true, true]);
  });

  it("gives a login that can already log in the new password when .env.app was made again (NS-430)", async () => {
    const example = `${OWNER}${MARKER}${appEnvironment("change-me")}`;
    const f = fakes({ files: { ".env.example": example, ".env": OWNER } });
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    const login = f.ran.findIndex((r) => r.startsWith(LOGIN));
    expect([login > -1, f.inputs[login]?.includes("AND NOT rolcanlogin")]).toEqual([true, false]);
  });

  it("gives the login a fresh password when DATABASE_URL's was set back to the placeholder (NS-430)", async () => {
    const example = `${OWNER}${MARKER}${appEnvironment("change-me")}`;
    const f = fakes({
      files: { ".env.example": example, ".env": OWNER, ".env.app": appEnvironment("change-me") },
    });
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    const login = f.ran.findIndex((r) => r.startsWith(LOGIN));
    expect([login > -1, f.inputs[login]?.includes("AND NOT rolcanlogin")]).toEqual([true, false]);
  });

  it("keeps the login's own password when .env.app already had one (NS-430)", async () => {
    const f = fakes({ files: { ".env": OWNER, ".env.app": appEnvironment("abc123") } });
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    const login = f.ran.findIndex((r) => r.startsWith(LOGIN));
    expect(f.inputs[login]?.includes("AND NOT rolcanlogin")).toBe(true);
  });

  it("asks nothing of the database while the app's password is still the placeholder", async () => {
    const f = fakes({ files: { ".env": OWNER, ".env.app": appEnvironment("change-me") } });
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    expect(f.ran.some((r) => r.startsWith(LOGIN))).toBe(false);
  });

  it("stops with one plain sentence when the database login can't be given its password", async () => {
    const f = fakes({
      files: { ".env": OWNER, ".env.app": appEnvironment("abc123") },
      results: { "exec -T postgres": { code: 1 } },
    });
    expect([await launch(f.ports), f.printed.at(-1), f.children.length]).toEqual([
      1,
      FIRST_RUN_WORDS.loginFailed,
      0,
    ]);
  });

  it("makes the settings files before the settings check reads them", async () => {
    const example = `${OWNER}POSTGRES_PASSWORD=change-me\n${MARKER}${appEnvironment("change-me")}NORTHSTAR_SIGNIN_KEY_SHA256=change-me\n`;
    const f = fakes({ files: { ".env.example": example } });
    const done = launch(f.ports);
    await f.readySeen;
    f.pressCtrlC();
    await done;
    expect([
      f.settings.printed.includes(FIRST_RUN_WORDS.made),
      f.settings.store[".env.app"]?.includes("change-me"),
    ]).toEqual([true, false]);
  });

  it("says to sign in with the key shown above, under the link, when it made one", async () => {
    const f = fakes({
      files: { ".env.example": `${OWNER}${MARKER}NORTHSTAR_SIGNIN_KEY_SHA256=change-me\n` },
    });
    const done = launch(f.ports);
    await f.readySeen;
    await tick();
    f.pressCtrlC();
    await done;
    const open = f.printed.indexOf(WORDS.open);
    expect([open > -1, f.printed[open + 1]]).toEqual([true, WORDS.signInAbove]);
  });

  it("says nothing about a sign-in key when it made none", async () => {
    const f = fakes({ files: { ".env": OWNER, ".env.app": appEnvironment("abc123") } });
    const done = launch(f.ports);
    await f.readySeen;
    await tick();
    f.pressCtrlC();
    await done;
    expect(f.printed.includes(WORDS.signInAbove)).toBe(false);
  });
});

describe("startup ownership", () => {
  it("refuses an occupied app port before changing settings or starting children", async () => {
    const f = fakes({ occupied: true });
    expect(await launch(f.ports)).toBe(1);
    expect(f.ran).toEqual([]);
    expect(f.children).toEqual([]);
    expect(f.printed).toContain(WORDS.portBusy);
  });
  it.each(["apps/api", "apps/web", "apps/worker"])(
    "never reports ready from another listener while %s has no startup announcement",
    async (service) => {
      const f = fakes({ silent: [service] });
      const done = launch(f.ports);
      await f.readySeen;
      await tick();
      expect(f.printed).not.toContain(WORDS.open);
      expect(f.printed).toContain(WORDS.slow);
      f.pressCtrlC();
      expect(await done).toBe(0);
    },
  );
  it("requires exact messages from the matching child", () => {
    expect(readyLine("app", "unrelated Ready in 10ms")).toBe(false);
    expect(readyLine("server", '{"msg":"worker started"}')).toBe(false);
    expect(readyLine("worker", '{"msg":"api listening"}')).toBe(false);
    expect(readyLine("app", "  ✓ Ready in 1.2s")).toBe(true);
  });
  it("can stop and start again without keeping a stale ready state", async () => {
    for (const silent of [[], ["apps/api"]]) {
      const f = fakes({ silent });
      const done = launch(f.ports);
      await f.readySeen;
      await tick();
      expect(f.printed.includes(WORDS.open)).toBe(silent.length === 0);
      f.pressCtrlC();
      expect(await done).toBe(0);
    }
  });
});

describe("startup bind races", () => {
  it.each(["apps/api", "apps/web", "apps/worker"])(
    "never reports ready when %s exits during startup",
    async (service) => {
      const f = fakes({ exitImmediately: service });
      expect(await launch(f.ports)).toBe(1);
      expect(f.printed).not.toContain(WORDS.open);
      expect(f.children.every((child) => child.stops.length > 0)).toBe(true);
      expect(f.printed.some((line) => line.includes("stopped unexpectedly"))).toBe(true);
    },
  );
});
