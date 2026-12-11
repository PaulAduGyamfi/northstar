import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  type CheckPorts,
  type DatabaseFacts,
  gatherFacts,
  isHeadlessShell,
  settingNames,
  settingOf,
  settingsFacts,
  switchList,
} from "./facts.js";
import { checkItems, renderProblems, renderReport, settingsCheckItems } from "./report.js";
import { reachOf } from "./run.js";

// `pnpm beta:check` (NS-295) on fakes: no files, database or Temporal. Every secret-looking value
// below is invented, and each test that sees one checks it never reaches the printed report.

const SECRET = "s3cret-value-never-printed";
const HASH = "a".repeat(64);

// Settings filled in as a finished setup would have them.
const GOOD_ENV = {
  DATABASE_URL: `postgres://northstar_app:${SECRET}@127.0.0.1:5432/northstar`,
  NORTHSTAR_SIGNIN_KEY_SHA256: HASH,
  ANTHROPIC_API_KEY: `sk-${SECRET}`,
  GOOGLE_OAUTH_CLIENT_ID: `${SECRET}.apps.example.com`,
  GOOGLE_OAUTH_CLIENT_SECRET: SECRET,
};

const READY_DB: DatabaseFacts = {
  reach: "ok",
  migrations: { applied: 119, expected: 119 },
  profile: {
    resume: true,
    contact: true,
    settings: 3,
    requiredAnswers: true,
    pushSubscribed: true,
    preferences: true,
    watches: 2,
    google: "connected",
  },
  switched: [],
  watchedSources: ["greenhouse"],
  features: {},
};

// A synthetic VAPID key pair, made for this run only (NS-378).
function vapidEnv(): {
  PUSH_VAPID_PUBLIC_KEY: string;
  PUSH_VAPID_PRIVATE_KEY: string;
  PUSH_VAPID_SUBJECT: string;
} {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const jwk = privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([
    Buffer.from([4]),
    Buffer.from(jwk.x ?? "", "base64url"),
    Buffer.from(jwk.y ?? "", "base64url"),
  ]);
  return {
    PUSH_VAPID_PUBLIC_KEY: pub.toString("base64url"),
    PUSH_VAPID_PRIVATE_KEY: jwk.d ?? "",
    PUSH_VAPID_SUBJECT: "mailto:push@example.com",
  };
}

// Everything that lets an application go out (NS-378): a browser named, notifications set up, and
// in the app the board poll, preparing and sending turned on.
const FINISHED_ENV = {
  ...GOOD_ENV,
  ...vapidEnv(),
  WORKER_CHROMIUM_PATH: "/opt/chromium/chrome",
};
// The settings file turning the three switches off (each starts on since NS-398).
const SWITCHES_OFF = {
  WORKER_BOARD_POLL: "off",
  WORKER_JOB_PIPELINE: "off",
  WORKER_APPLY_BROWSER: "off",
};

const FINISHED_DB: DatabaseFacts = {
  ...READY_DB,
  features: { board_poll: "on", job_pipeline: "on", apply_browser: "on" },
};

function ports(over: Partial<CheckPorts> = {}): CheckPorts {
  return {
    env: GOOD_ENV,
    appFileExists: async () => true,
    ownerFileNames: async () => ["POSTGRES_PASSWORD", "DATABASE_MIGRATION_URL", "POSTGRES_USER"],
    database: async () => READY_DB,
    temporal: async () => "ok",
    browserRuns: async () => true,
    ...over,
  };
}

const finished = (over: Partial<CheckPorts> = {}) =>
  ports({ env: FINISHED_ENV, database: async () => FINISHED_DB, ...over });

const report = async (p: CheckPorts) => renderReport(checkItems(await gatherFacts(p)));

describe("settingNames (NS-295)", () => {
  it("keeps only the name before each = and drops every value and comment", () => {
    const names = settingNames(
      `# a comment with ${SECRET}\nPOSTGRES_PASSWORD=${SECRET}\n\nexport DATABASE_MIGRATION_URL = postgres://o:${SECRET}@h/db\r\nnot a setting\n`,
    );
    expect([names, JSON.stringify(names).includes(SECRET)]).toEqual([
      ["POSTGRES_PASSWORD", "DATABASE_MIGRATION_URL"],
      false,
    ]);
  });
});

describe("settingsFacts (NS-295)", () => {
  it("answers with names and yes or no only, never a value", () => {
    const facts = settingsFacts(GOOD_ENV, true, ["POSTGRES_PASSWORD", "DATABASE_MIGRATION_URL"]);
    expect([facts, JSON.stringify(facts).includes(SECRET)]).toEqual([
      {
        appFile: true,
        ownerFile: true,
        appMissing: [],
        signinKeyShape: true,
        ownerInApps: [],
        ownerMissing: [],
      },
      false,
    ]);
  });

  it("counts a setting still holding the example's change-me as missing", () => {
    const facts = settingsFacts(
      { ...GOOD_ENV, DATABASE_URL: "postgres://northstar_app:change-me@127.0.0.1:5432/northstar" },
      true,
      [],
    );
    expect(facts.appMissing).toEqual(["DATABASE_URL"]);
  });

  it("names the owner's settings when they are in the apps' environment", () => {
    const facts = settingsFacts({ ...GOOD_ENV, POSTGRES_PASSWORD: SECRET }, true, []);
    expect(facts.ownerInApps).toEqual(["POSTGRES_PASSWORD"]);
  });
});

describe("the setup check's report (NS-295)", () => {
  it("passes a finished setup and prints no setting's value", async () => {
    const r = await report(finished());
    expect([r.failed, r.text.includes(SECRET), r.text.includes(HASH)]).toEqual([
      false,
      false,
      false,
    ]);
    expect(r.text).toContain("Northstar is ready to start, and everything is set up.");
  });

  it("asks for the sign-in key with pnpm keys when the key line is missing", async () => {
    const r = await report(
      ports({ env: { ...GOOD_ENV, NORTHSTAR_SIGNIN_KEY_SHA256: "change-me" } }),
    );
    expect([
      r.failed,
      r.text.includes("Northstar needs your sign-in key."),
      r.text.includes("pnpm keys"),
    ]).toEqual([true, true, true]);
  });

  it("says the settings file is missing and checks nothing that needs it", async () => {
    let databaseRead = false;
    const r = await report(
      ports({
        env: {},
        appFileExists: async () => false,
        database: async () => {
          databaseRead = true;
          return READY_DB;
        },
      }),
    );
    expect([
      r.failed,
      r.text.includes("Northstar's settings file (.env.app) isn't there yet."),
      databaseRead,
    ]).toEqual([true, true, false]);
  });

  it("refuses to touch the database while the owner's password is in the apps' settings", async () => {
    let databaseRead = false;
    const r = await report(
      ports({
        env: { ...GOOD_ENV, DATABASE_MIGRATION_URL: `postgres://owner:${SECRET}@h/db` },
        database: async () => {
          databaseRead = true;
          return READY_DB;
        },
      }),
    );
    expect([r.failed, databaseRead, r.text.includes(SECRET)]).toEqual([true, false, false]);
    expect(r.text).toContain("Move the DATABASE_MIGRATION_URL line from .env.app to .env.");
  });

  it("names a missing owner setting in .env, and a missing .env", async () => {
    const missing = await report(ports({ ownerFileNames: async () => ["POSTGRES_PASSWORD"] }));
    const none = await report(ports({ ownerFileNames: async () => null }));
    expect([
      missing.text.includes("doesn't set DATABASE_MIGRATION_URL"),
      none.text.includes("The database's own settings file (.env) isn't there yet."),
    ]).toEqual([true, true]);
  });

  it("names the command that starts the database and the background work when they aren't answering", async () => {
    const r = await report(
      ports({
        database: async () => ({ reach: "unreachable" }),
        temporal: async () => "unreachable",
      }),
    );
    expect([
      r.failed,
      r.text.includes("Northstar's database isn't answering."),
      r.text.includes("The part that runs Northstar's background work isn't answering."),
      r.text.includes(
        "Make sure Docker Desktop is open, then run: pnpm start (it starts them and checks again).",
      ),
    ]).toEqual([true, true, true, true]);
  });

  it("says when the database refused the app's password", async () => {
    const r = await report(ports({ database: async () => ({ reach: "refused" }) }));
    expect(r.text).toContain("The database didn't accept Northstar's password.");
  });

  it("points a refused password at pnpm start, never at a README step that doesn't exist (NS-430)", async () => {
    const r = await report(ports({ database: async () => ({ reach: "refused" }) }));
    expect([
      r.text.includes("Run: pnpm start. It gives Northstar's database login the password"),
      r.text.includes("database password step"),
    ]).toEqual([true, false]);
  });

  it("says updates are waiting when fewer migrations are applied than committed", async () => {
    const r = await report(
      ports({
        database: async () => ({ ...READY_DB, migrations: { applied: 117, expected: 119 } }),
      }),
    );
    expect([r.failed, r.text.includes("Northstar's database has updates waiting.")]).toEqual([
      true,
      true,
    ]);
  });

  it("lists what's left of the profile as to do, without failing the check", async () => {
    const r = await report(
      ports({
        database: async () => ({
          ...READY_DB,
          profile: {
            resume: false,
            contact: false,
            settings: 0,
            requiredAnswers: false,
            pushSubscribed: false,
            preferences: false,
            watches: 0,
            google: "not_connected",
          },
        }),
        // NS-398: the switches start on, so the file turns these three off to keep them to do,
        // and finding companies too, so the companies line stays to do (NS-430).
        env: { ...FINISHED_ENV, ...SWITCHES_OFF, DISCOVERY_SEED: "off" },
      }),
    );
    expect([
      r.failed,
      r.text.includes("Add your resume"),
      r.text.includes(
        "Settings, Your contact details (http://northstar.localhost:3100/settings/contact)",
      ),
      r.text.includes(
        "Settings, What jobs you want (http://northstar.localhost:3100/settings/jobs)",
      ),
      r.text.includes(
        "Settings, Companies to watch (http://northstar.localhost:3100/settings/companies)",
      ),
      r.text.includes(
        "Settings, Answers for application forms (http://northstar.localhost:3100/settings/answers)",
      ),
      r.text.includes("9 things marked ○ still need setting up."),
    ]).toEqual([false, true, true, true, true, true, true]);
  });

  it("counts finding companies by itself as somewhere to find jobs, with no company watched (NS-430)", async () => {
    const r = await report(
      ports({
        database: async () => ({ ...FINISHED_DB, profile: { ...READY_DB.profile, watches: 0 } }),
        env: FINISHED_ENV,
      }),
    );
    expect([
      r.text.includes("Pick at least one company to watch"),
      r.text.includes("Northstar finds companies with jobs for you by itself."),
    ]).toEqual([false, true]);
  });

  it("asks for a company to watch when finding companies is paused and none is watched (NS-430)", async () => {
    const r = await report(
      ports({
        database: async () => ({
          ...FINISHED_DB,
          profile: { ...READY_DB.profile, watches: 0 },
          switched: [{ subsystem: "source:discovery", on: false }],
        }),
        env: FINISHED_ENV,
      }),
    );
    expect(
      r.text.includes(
        "Pick at least one company to watch, or let Northstar find companies by itself.",
      ),
    ).toBe(true);
  });

  it("names a worker setting with a bad value without echoing it", async () => {
    const r = await report(ports({ env: { ...GOOD_ENV, WORKER_BOARD_POLL: SECRET } }));
    expect([
      r.failed,
      r.text.includes("The setting WORKER_BOARD_POLL in .env.app has a value Northstar can't use."),
      r.text.includes(SECRET),
    ]).toEqual([true, true, false]);
  });

  it("shows each worker setting on or off with how to change it", async () => {
    const r = await report(
      ports({ env: { ...GOOD_ENV, WORKER_BOARD_POLL: "on", WORKER_JOB_PIPELINE: "off" } }),
    );
    expect([
      r.text.includes(
        "Checking your job boards for new jobs: on (WORKER_BOARD_POLL=on in .env.app).",
      ),
      r.text.includes("Preparing applications is off, so nothing reaches you to approve."),
    ]).toEqual([true, true]);
  });

  it("names a bad ALERT_* setting as something to fix, never its value, without failing (NS-351)", async () => {
    const r = await report(ports({ env: { ...GOOD_ENV, ALERT_TIME_ZONE: SECRET } }));
    expect([
      r.failed,
      r.text.includes(
        "The setting ALERT_TIME_ZONE in .env.app has a value Northstar can't use, so it sends no fresh-job alerts.",
      ),
      r.text.includes(SECRET),
    ]).toEqual([false, true, false]);
  });

  it("shows the board poll by Paul's setting in the app, whatever the settings file says (NS-351)", async () => {
    const on = await report(
      ports({ database: async () => ({ ...READY_DB, features: { board_poll: "on" } }) }),
    );
    const off = await report(
      ports({
        env: { ...GOOD_ENV, WORKER_BOARD_POLL: "on" },
        database: async () => ({ ...READY_DB, features: { board_poll: "off" } }),
      }),
    );
    expect([
      on.text.includes("Checking your job boards for new jobs: on (turned on in the app)."),
      off.text.includes(
        "Checking your job boards for new jobs is off, so Northstar finds no new jobs.",
      ),
    ]).toEqual([true, true]);
  });

  it("shows the job pipeline on when Paul turned it on in the app, whatever the settings file says", async () => {
    const r = await report(
      ports({
        env: { ...GOOD_ENV, WORKER_JOB_PIPELINE: "off" },
        database: async () => ({ ...READY_DB, features: { job_pipeline: "on" } }),
      }),
    );
    expect(
      r.text.includes("Preparing applications for your approval: on (turned on in the app)."),
    ).toBe(true);
  });

  it("shows sending on when Paul turned it on in the app and Chromium is named (NS-319 slice 2)", async () => {
    const r = await report(
      ports({
        env: { ...GOOD_ENV, WORKER_CHROMIUM_PATH: "/opt/chromium/chrome" },
        database: async () => ({ ...READY_DB, features: { apply_browser: "on" } }),
      }),
    );
    expect(
      r.text.includes("Filling in and sending approved applications: on (turned on in the app)."),
    ).toBe(true);
  });

  it("shows answer drafts on when Paul turned them on in the app (NS-319 slice 3)", async () => {
    const r = await report(
      ports({ database: async () => ({ ...READY_DB, features: { answer_drafts: "on" } }) }),
    );
    expect(r.text).toContain(
      "Drafting answers to new application questions: on (turned on in the app).",
    );
  });

  it("says answer drafts can't run while on in the app but no Claude key is set", async () => {
    const r = await report(
      ports({
        env: { ...GOOD_ENV, ANTHROPIC_API_KEY: "change-me" },
        database: async () => ({ ...READY_DB, features: { answer_drafts: "on" } }),
      }),
    );
    expect(r.text).toContain(
      "Drafting answers to new application questions: turned on, but it can't run until ANTHROPIC_API_KEY",
    );
  });

  it("says sending can't run while it is on in the app but no Chromium is named", async () => {
    const r = await report(
      ports({ database: async () => ({ ...READY_DB, features: { apply_browser: "on" } }) }),
    );
    expect(r.text).toContain(
      "Filling in and sending approved applications is on, but WORKER_CHROMIUM_PATH in .env.app doesn't say where Chromium is installed",
    );
  });

  it("lists every safety switch in words, sending applications first", async () => {
    const r = await report(
      finished({
        database: async () => ({
          ...FINISHED_DB,
          switched: [{ subsystem: "auto_apply", on: false }],
        }),
      }),
    );
    const lines = r.text.split("\n").filter((l) => l.startsWith("    "));
    expect(lines.slice(0, 2)).toEqual([
      "    Sending applications (auto_apply): off",
      "    Phone and browser notifications (push): on",
    ]);
    expect(r.text).toContain("Reading Greenhouse job boards (source:greenhouse): on");
  });
});

describe("the setup check's report, after review (NS-295)", () => {
  it("names a bad worker setting whose error has no colon", async () => {
    const r = await report(ports({ env: { ...GOOD_ENV, APPLY_DAILY_CAP: "99" } }));
    expect([
      r.failed,
      r.text.includes("The setting APPLY_DAILY_CAP in .env.app has a value Northstar can't use."),
    ]).toEqual([true, true]);
  });

  it("says one worker setting is wrong, in a whole sentence, when the error names none", async () => {
    const items = checkItems({ ...(await gatherFacts(ports())), badWorkerSetting: "" });
    expect(renderReport(items).text).toContain(
      "One of the worker settings in .env.app has a value Northstar can't use.",
    );
  });

  it("says the database isn't set up yet and how to set it up", async () => {
    const r = await report(ports({ database: async () => ({ reach: "not_set_up" }) }));
    expect([
      r.failed,
      r.text.includes("Northstar's database isn't set up yet."),
      r.text.includes("Run: pnpm start (it applies them)."),
    ]).toEqual([true, true, true]);
  });

  it("asks for the two Google settings once, as one thing to set up", async () => {
    const env = { ...FINISHED_ENV, GOOGLE_OAUTH_CLIENT_ID: "", GOOGLE_OAUTH_CLIENT_SECRET: "" };
    const r = await report(finished({ env }));
    expect([
      r.text.split("isn't set up to sign in to Google yet").length - 1,
      r.text.includes("Set GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET in .env.app"),
      r.text.includes("One thing marked ○ still needs setting up."),
    ]).toEqual([1, true, true]);
  });

  it("points to the app to turn on sending, and names where Chromium must be set (NS-319 slice 2)", async () => {
    const r = await report(ports({ env: { ...GOOD_ENV, WORKER_APPLY_BROWSER: "off" } }));
    expect([
      r.text.includes(
        "Filling in and sending approved applications is off, so nothing you approve goes out.",
      ),
      r.text.includes("Also set WORKER_CHROMIUM_PATH in .env.app to where Chromium is installed."),
      r.text.includes("/settings/features"),
    ]).toEqual([true, true, true]);
  });

  it("points at the README, not a runbook or command that doesn't exist yet", async () => {
    const r = await report(ports({ appFileExists: async () => false, env: {} }));
    expect([
      r.text.includes('the "Getting started" section of README.md'),
      r.text.includes("docs/runbooks"),
      r.text.includes("pnpm start"),
    ]).toEqual([true, false, false]);
  });
});

describe("settingOf (NS-295)", () => {
  it("takes the setting name a config error starts with, with or without a colon", () => {
    expect([
      settingOf(new Error("WORKER_BOARD_POLL: on or off")),
      settingOf(new Error("APPLY_DAILY_CAP must be a whole number")),
      settingOf(new Error("PUSH_VAPID_SUBJECT must be a mailto: or https: URL")),
      settingOf(new Error("something else went wrong")),
      settingOf("not an error"),
    ]).toEqual(["WORKER_BOARD_POLL", "APPLY_DAILY_CAP", "PUSH_VAPID_SUBJECT", "", ""]);
  });
});

describe("reachOf (NS-295)", () => {
  it("reads a refused login, a database not set up yet and no answer apart", () => {
    expect([
      reachOf("28P01"),
      reachOf("28000"),
      reachOf("3D000"),
      reachOf("42P01"),
      reachOf(""),
    ]).toEqual(["refused", "refused", "not_set_up", "not_set_up", "unreachable"]);
  });
});

describe("switchList (NS-295)", () => {
  it("shows the fixed switches, one per watched kind of board, then any other switch flipped", () => {
    expect(
      switchList(
        [
          { subsystem: "agent:mail-classify", on: false },
          { subsystem: "source:lever", on: false },
        ],
        ["lever", "greenhouse", "lever"],
      ),
    ).toEqual([
      { subsystem: "auto_apply", on: true },
      { subsystem: "push", on: true },
      { subsystem: "source:greenhouse", on: true },
      { subsystem: "source:lever", on: false },
      { subsystem: "agent:mail-classify", on: false },
    ]);
  });
});

describe("switchList for features Northstar doesn't have (NS-313)", () => {
  it("leaves them out while on, and shows one still paused so it can be resumed", () => {
    expect(
      switchList(
        [
          { subsystem: "outreach_send", on: true },
          { subsystem: "inbox_auto_label", on: false },
        ],
        [],
      ),
    ).toEqual([
      { subsystem: "auto_apply", on: true },
      { subsystem: "push", on: true },
      { subsystem: "inbox_auto_label", on: false },
    ]);
  });
});

describe("pnpm start's two stages of the check (NS-295 slice 2)", () => {
  const facts = (over: Partial<CheckPorts> = {}) => gatherFacts(ports(over));

  it("prints nothing for the settings stage when the settings are fine", async () => {
    expect(renderProblems(settingsCheckItems(await facts()))).toEqual({ text: "", failed: false });
  });

  it("lists only what stops Northstar from starting, with its fix, in the settings stage", async () => {
    const r = renderProblems(settingsCheckItems(await facts({ appFileExists: async () => false })));
    expect([
      r.failed,
      r.text.startsWith("Northstar can't start yet:\n  ✗ "),
      r.text.includes("✓"),
    ]).toEqual([true, true, false]);
  });

  it("leaves the database and background work out of the settings stage", async () => {
    const r = settingsCheckItems(
      await facts({
        database: async () => ({ reach: "unreachable" }),
        temporal: async () => "unreachable",
      }),
    );
    expect(r.some((i) => i.text.includes("database") || i.text.includes("background work"))).toBe(
      false,
    );
  });

  it("says in one line where to see what's still to set up, once Northstar can start", async () => {
    const env = { ...GOOD_ENV, ANTHROPIC_API_KEY: "" };
    expect(renderProblems(checkItems(await facts({ env })), true)).toEqual({
      text: "Some of Northstar isn't set up yet. To see what, run: pnpm beta:check",
      failed: false,
    });
  });

  it("never prints a setting's value among the problems", async () => {
    const env = { ...GOOD_ENV, NORTHSTAR_SIGNIN_KEY_SHA256: SECRET };
    expect(renderProblems(checkItems(await facts({ env })), true).text.includes(SECRET)).toBe(
      false,
    );
  });
});

describe("the Gmail and Calendar line (NS-320 slice 4)", () => {
  // The reads client and the vault key's file, as a finished setup would have them.
  const READS_ENV = {
    ...GOOD_ENV,
    GOOGLE_READS_OAUTH_CLIENT_ID: "1-test.apps.googleusercontent.com",
    GOOGLE_READS_OAUTH_CLIENT_SECRET: SECRET,
    VAULT_MASTER_KEY_FILE: "/keys/test.key",
  };
  const withGoogle = (google: "connected" | "not_connected" | "broken" | "unknown") =>
    ports({
      env: READS_ENV,
      database: async () => ({ ...READY_DB, profile: { ...READY_DB.profile, google } }),
    });

  it("says Gmail and Calendar are connected, without failing or printing a value", async () => {
    const r = await report(withGoogle("connected"));
    expect([
      r.failed,
      r.text.includes("Gmail and Calendar are connected: Northstar reads them on its own."),
      r.text.includes(SECRET),
    ]).toEqual([false, true, false]);
  });

  it("asks Paul to reconnect when Google refused the stored sign-in, as a step to do", async () => {
    const r = await report(withGoogle("broken"));
    expect([
      r.failed,
      r.text.includes("Reconnect Gmail and Calendar: your Google sign-in stopped working"),
      r.text.includes("(http://northstar.localhost:3100/settings/google), and choose Reconnect."),
    ]).toEqual([false, true, true]);
  });

  it("asks Paul to connect when the reads are set up but nothing is connected", async () => {
    const r = await report(withGoogle("not_connected"));
    expect([
      r.failed,
      r.text.includes("Connect Gmail and Calendar"),
      r.text.includes("choose Connect."),
    ]).toEqual([false, true, true]);
  });

  it("says only the calendar is read while the Claude key is missing", async () => {
    const r = await report(
      ports({
        env: { ...READS_ENV, ANTHROPIC_API_KEY: "change-me" },
        database: async () => ({
          ...READY_DB,
          profile: { ...READY_DB.profile, google: "connected" },
        }),
      }),
    );
    expect([
      r.failed,
      r.text.includes(
        "only your calendar is read on its own: sorting email needs your Claude key.",
      ),
      r.text.includes("Northstar reads them on its own."),
    ]).toEqual([false, true, false]);
  });

  it("says it wasn't checked while the database waits for its update", async () => {
    const r = await report(withGoogle("unknown"));
    expect(r.text.includes("Whether Gmail and Calendar are connected wasn't checked")).toBe(true);
  });

  it("names the settings to add when the reads aren't set up, never asking to connect", async () => {
    const r = await report(ports());
    expect([
      r.text.includes("Reading Gmail and Calendar on its own: not set up."),
      r.text.includes(
        "GOOGLE_READS_OAUTH_CLIENT_ID, GOOGLE_READS_OAUTH_CLIENT_SECRET and VAULT_MASTER_KEY_FILE",
      ),
      r.text.includes("Connect Gmail and Calendar"),
    ]).toEqual([true, true, false]);
  });
});

describe("the setup check's headless-shell warning (NS-344)", () => {
  const SHELL = "/opt/pw-browsers/chromium_headless_shell-1200/chrome-linux/chrome-headless-shell";

  it("says to set a full Chromium when the path names Playwright's headless shell, without failing", async () => {
    const r = await report(ports({ env: { ...GOOD_ENV, WORKER_CHROMIUM_PATH: SHELL } }));
    expect([
      r.failed,
      r.text.includes("names Playwright's headless shell"),
      r.text.includes("Set WORKER_CHROMIUM_PATH to a full Chromium"),
    ]).toEqual([false, true, true]);
  });

  it("warns without ever printing the path it warns about", async () => {
    const r = await report(ports({ env: { ...GOOD_ENV, WORKER_CHROMIUM_PATH: SHELL } }));
    expect([
      r.text.includes("headless shell"),
      r.text.includes(SHELL),
      r.text.includes("chromium_headless_shell-1200"),
    ]).toEqual([true, false, false]);
  });

  it("counts as one more thing to set up", async () => {
    const todos = async (path: string) =>
      checkItems(
        await gatherFacts(ports({ env: { ...GOOD_ENV, WORKER_CHROMIUM_PATH: path } })),
      ).filter((i) => i.kind === "todo").length;
    expect(
      (await todos(SHELL)) - (await todos("/opt/pw-browsers/chromium-1200/chrome-linux/chrome")),
    ).toBe(1);
  });

  it("says nothing about a headless shell for a full Chromium", async () => {
    const r = await report(
      ports({
        env: {
          ...GOOD_ENV,
          WORKER_CHROMIUM_PATH: "/opt/pw-browsers/chromium-1200/chrome-linux/chrome",
        },
      }),
    );
    expect(r.text.includes("headless shell")).toBe(false);
  });

  it("reads the name whatever its letter case or separator, Playwright's symlink included", () => {
    expect([
      isHeadlessShell("C:/PW/Chrome-Headless-Shell.exe"),
      isHeadlessShell("/opt/pw-browsers/chromium_headless_shell"),
      isHeadlessShell("/ms-playwright/chromium_headless_shell-1100/chrome-linux/headless_shell"),
      isHeadlessShell("/opt/chrome"),
    ]).toEqual([true, true, true, false]);
  });
});

describe("the setup check's strict items (NS-378)", () => {
  // How many items the summary says are still to set up.
  const todoCount = (text: string) => {
    const m = /(One thing|(\d+) things) marked ○/.exec(text);
    return m === null ? 0 : m[2] === undefined ? 1 : Number(m[2]);
  };

  it("is clean once everything that lets an application go out is set", async () => {
    const r = await report(finished());
    expect([r.failed, todoCount(r.text)]).toEqual([false, 0]);
  });

  it("counts checking for new jobs as to set up while it's off", async () => {
    const db = { ...FINISHED_DB, features: { ...FINISHED_DB.features, board_poll: "off" } };
    const r = await report(finished({ database: async () => db }));
    expect([todoCount(r.text), r.text.includes("finds no new jobs")]).toEqual([1, true]);
  });

  it("counts preparing applications as to set up while it's off", async () => {
    const db = { ...FINISHED_DB, features: { ...FINISHED_DB.features, job_pipeline: "off" } };
    const r = await report(finished({ database: async () => db }));
    expect([todoCount(r.text), r.text.includes("nothing reaches you to approve")]).toEqual([
      1,
      true,
    ]);
  });

  it("counts sending as to set up while it's off", async () => {
    const db = { ...FINISHED_DB, features: { ...FINISHED_DB.features, apply_browser: "off" } };
    const r = await report(finished({ database: async () => db }));
    expect([todoCount(r.text), r.text.includes("nothing you approve goes out")]).toEqual([1, true]);
  });

  it("counts sending with no Chromium named as to set up", async () => {
    const r = await report(finished({ env: { ...FINISHED_ENV, WORKER_CHROMIUM_PATH: "" } }));
    expect(todoCount(r.text)).toBe(1);
  });

  it("counts a Chromium path whose file isn't there or can't be run, never printing the path", async () => {
    const asked: string[] = [];
    const r = await report(
      finished({
        browserRuns: async (path) => {
          asked.push(path);
          return false;
        },
      }),
    );
    expect([
      todoCount(r.text),
      r.text.includes("names a file that isn't there or can't be run"),
      r.text.includes("/opt/chromium/chrome"),
      asked,
    ]).toEqual([1, true, false, ["/opt/chromium/chrome"]]);
  });

  it("counts the factual answers as to set up until both questions every form asks are answered", async () => {
    const db = { ...FINISHED_DB, profile: { ...FINISHED_DB.profile, requiredAnswers: false } };
    const r = await report(finished({ database: async () => db }));
    expect([todoCount(r.text), r.text.includes("whether you need a visa sponsor")]).toEqual([
      1,
      true,
    ]);
  });

  it("counts notifications as to set up while the PUSH_VAPID_* pair isn't set", async () => {
    const env = {
      ...FINISHED_ENV,
      PUSH_VAPID_PUBLIC_KEY: "",
      PUSH_VAPID_PRIVATE_KEY: "",
      PUSH_VAPID_SUBJECT: "",
    };
    const r = await report(finished({ env }));
    expect([todoCount(r.text), r.text.includes("Notifications aren't set up")]).toEqual([1, true]);
  });

  it("counts notifications as to set up while no browser gets them", async () => {
    const db = { ...FINISHED_DB, profile: { ...FINISHED_DB.profile, pushSubscribed: false } };
    const r = await report(finished({ database: async () => db }));
    expect([todoCount(r.text), r.text.includes("Turn on notifications in a browser")]).toEqual([
      1,
      true,
    ]);
  });

  it("leaves the switches unjudged while the database can't be read, but still judges the browser file", async () => {
    const r = await report(
      finished({
        database: async () => ({ reach: "unreachable" }),
        browserRuns: async () => false,
      }),
    );
    expect([
      r.text.includes(
        "Whether finding jobs, preparing, sending and notifications are on wasn't checked",
      ),
      r.text.includes("names a file that isn't there or can't be run"),
      r.text.includes("finds no new jobs"),
      r.text.includes("Notifications aren't set up"),
    ]).toEqual([true, true, false, false]);
  });

  it("leaves the switches and notifications unjudged while a worker setting won't load", async () => {
    const r = await report(finished({ env: { ...FINISHED_ENV, WORKER_BOARD_POLL: "maybe" } }));
    expect([
      r.text.includes(
        "Whether finding jobs, preparing, sending and notifications are on wasn't checked",
      ),
      r.text.includes("finds no new jobs"),
      r.text.includes("Notifications aren't set up"),
    ]).toEqual([true, false, false]);
  });

  it("says nothing about a browser getting notifications while that table isn't there yet", async () => {
    const db = { ...FINISHED_DB, profile: { ...FINISHED_DB.profile, pushSubscribed: null } };
    const r = await report(finished({ database: async () => db }));
    expect([todoCount(r.text), r.text.includes("Notifications are on")]).toEqual([0, false]);
  });

  it("never prints the VAPID keys", async () => {
    const r = await report(finished());
    const keys = [FINISHED_ENV.PUSH_VAPID_PUBLIC_KEY, FINISHED_ENV.PUSH_VAPID_PRIVATE_KEY];
    expect(keys.some((key) => r.text.includes(key))).toBe(false);
  });
});

// NS-398: a switch neither the app nor the settings file names is on from the start.
describe("the setup check's report, with every switch on from the start (NS-398)", () => {
  it("says each switch is on from the start when nothing names it", async () => {
    const r = await report(
      ports({ env: { ...GOOD_ENV, WORKER_CHROMIUM_PATH: "/opt/chromium/chrome" } }),
    );
    expect([
      r.text.includes("Checking your job boards for new jobs: on (on from the start)."),
      r.text.includes("Preparing applications for your approval: on (on from the start)."),
      r.text.includes("Drafting answers to new application questions: on (on from the start)."),
    ]).toEqual([true, true, true]);
  });
});
