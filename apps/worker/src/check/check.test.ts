import { describe, expect, it } from "vitest";
import {
  type CheckPorts,
  type DatabaseFacts,
  gatherFacts,
  settingNames,
  settingsFacts,
  switchList,
} from "./facts.js";
import { checkItems, renderReport } from "./report.js";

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
  profile: { resume: true, contact: true, settings: 3, preferences: true, watches: 2 },
  switched: [],
  watchedSources: ["greenhouse"],
};

function ports(over: Partial<CheckPorts> = {}): CheckPorts {
  return {
    env: GOOD_ENV,
    appFileExists: async () => true,
    ownerFileNames: async () => ["POSTGRES_PASSWORD", "DATABASE_MIGRATION_URL", "POSTGRES_USER"],
    database: async () => READY_DB,
    temporal: async () => "ok",
    ...over,
  };
}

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
    const r = await report(ports());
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

  it("tells you to run pnpm start when the database or the background work isn't answering", async () => {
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
      r.text.includes("Run: pnpm start (it starts it for you)."),
    ]).toEqual([true, true, true, true]);
  });

  it("says when the database refused the app's password", async () => {
    const r = await report(ports({ database: async () => ({ reach: "refused" }) }));
    expect(r.text).toContain("The database didn't accept Northstar's password.");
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
          profile: { resume: false, contact: false, settings: 0, preferences: false, watches: 0 },
        }),
      }),
    );
    expect([
      r.failed,
      r.text.includes("Add your resume"),
      r.text.includes("profile contact set"),
      r.text.includes("jobs prefs set titles"),
      r.text.includes("jobs watch add"),
      r.text.includes("5 things marked ○ still need setting up."),
    ]).toEqual([false, true, true, true, true, true]);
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
    const r = await report(ports({ env: { ...GOOD_ENV, WORKER_BOARD_POLL: "on" } }));
    expect([
      r.text.includes(
        "Checking your job boards for new jobs: on (WORKER_BOARD_POLL=on in .env.app).",
      ),
      r.text.includes(
        "Preparing applications for your approval: off. To turn it on, set WORKER_JOB_PIPELINE=on",
      ),
    ]).toEqual([true, true]);
  });

  it("lists every safety switch in words, sending applications first", async () => {
    const r = await report(
      ports({
        database: async () => ({ ...READY_DB, switched: [{ subsystem: "auto_apply", on: false }] }),
      }),
    );
    const lines = r.text.split("\n").filter((l) => l.startsWith("    "));
    expect(lines.slice(0, 2)).toEqual(["    Sending applications: off", "    Sending emails: on"]);
    expect(r.text).toContain("Reading greenhouse job boards: on");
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
      { subsystem: "outreach_send", on: true },
      { subsystem: "inbox_auto_label", on: true },
      { subsystem: "push", on: true },
      { subsystem: "source:greenhouse", on: true },
      { subsystem: "source:lever", on: false },
      { subsystem: "agent:mail-classify", on: false },
    ]);
  });
});
