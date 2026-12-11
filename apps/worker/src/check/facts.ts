import type { StoredFeatures } from "@northstar/db";
import { showsSwitch } from "@northstar/domain";
import { isHeadlessShell } from "../browser-path.js";
import { loadWorkerConfig } from "../config.js";
import {
  answerDraftsOn,
  applyBrowserOn,
  boardPollOn,
  discoverySeedOn,
  jobPipelineSetting,
} from "../features.js";
import type { CheckFacts, ProfileFacts, Reachable, SettingsFacts } from "./report.js";

// The setup check's own tests and callers still import it from here.
export { isHeadlessShell };

// What `pnpm beta:check` finds (NS-295), through ports so tests need no files, database or
// Temporal. Every reader here hands back names, yes/no answers and counts only: a setting's value
// is compared where it is read and never kept, returned or printed.

// Settings the apps need in `.env.app`, the owner's that must stay in `.env` only (NS-235), and the
// owner's that `.env` must name (compose and `db:migrate`).
const APP_SETTINGS = [
  "DATABASE_URL",
  "ANTHROPIC_API_KEY",
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
];
export const OWNER_SETTINGS = ["DATABASE_MIGRATION_URL", "POSTGRES_PASSWORD"];
const SIGNIN_KEY = "NORTHSTAR_SIGNIN_KEY_SHA256";
const SHA256_HEX = /^[0-9a-f]{64}$/;
// The example file's placeholder: a value holding it was never filled in.
const PLACEHOLDER = "change-me";

// The switches always shown, as on the Status page (apps/web `switchList`). A switch for a feature
// Northstar doesn't have shows only while it is still paused (`showsSwitch`, NS-313).
const FIXED_SWITCHES = ["auto_apply", "push"];

export type CheckPorts = {
  // The apps' environment, as the worker loads it from `.env.app`.
  env: Record<string, string | undefined>;
  // Whether each settings file exists at the repo root.
  appFileExists: () => Promise<boolean>;
  // The names `.env` sets (never its values), or null when there is no `.env`.
  ownerFileNames: () => Promise<string[] | null>;
  // The database as the app: whether it answers, and what the check reads from it.
  database: () => Promise<DatabaseFacts>;
  // Whether Temporal answers at the worker's address.
  temporal: (address: string) => Promise<Reachable>;
  // Whether the file at WORKER_CHROMIUM_PATH exists and may be run (NS-378). It is never run,
  // and the path goes no further than this call.
  browserRuns: (path: string) => Promise<boolean>;
};

export type DatabaseFacts =
  | { reach: "unreachable" | "refused" | "not_set_up" }
  | {
      reach: "ok";
      migrations: { applied: number | null; expected: number };
      profile: ProfileFacts;
      switched: { subsystem: string; on: boolean }[];
      watchedSources: string[];
      // Paul's feature settings from the app (NS-319); empty when none or not readable yet.
      features: StoredFeatures;
    };

// The names a settings file sets: the text before each `=`, on lines that aren't comments. The
// rest of each line, the value, is dropped where it is read.
export function settingNames(text: string): string[] {
  const names: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim().replace(/^export\s+/, "");
    if (line === "" || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq > 0) names.push(line.slice(0, eq).trim());
  }
  return names;
}

// The settings items from the apps' environment and `.env`'s names. Values are only tested.
export function settingsFacts(
  env: Record<string, string | undefined>,
  appFile: boolean,
  ownerNames: string[] | null,
): SettingsFacts {
  const filled = (name: string) => {
    const value = env[name]?.trim() ?? "";
    return value !== "" && !value.includes(PLACEHOLDER);
  };
  return {
    appFile,
    ownerFile: ownerNames !== null,
    appMissing: APP_SETTINGS.filter((name) => !filled(name)),
    signinKeyShape: SHA256_HEX.test(env[SIGNIN_KEY]?.trim() ?? ""),
    ownerInApps: OWNER_SETTINGS.filter((name) => (env[name]?.trim() ?? "") !== ""),
    ownerMissing:
      ownerNames === null ? [] : OWNER_SETTINGS.filter((name) => !ownerNames.includes(name)),
  };
}

// Every check, in order. A settings problem that keeps the database or Temporal from being read
// doesn't stop the report: those items say they weren't checked. A read that throws stops the
// whole check, and bin.ts prints its class only.
export async function gatherFacts(ports: CheckPorts): Promise<CheckFacts> {
  const settings = settingsFacts(
    ports.env,
    await ports.appFileExists(),
    await ports.ownerFileNames(),
  );
  let badWorkerSetting: string | null = null;
  let config: ReturnType<typeof loadWorkerConfig> | null = null;
  try {
    config = loadWorkerConfig(ports.env);
  } catch (error) {
    // Config errors start with the setting's name, never its value.
    badWorkerSetting = settingOf(error);
  }
  // The database is read only when the apps could connect at all: the URL is set and the
  // owner's credentials are not in their environment (loadDbConfig refuses either).
  const canConnect =
    settings.appFile &&
    settings.ownerInApps.length === 0 &&
    !settings.appMissing.includes("DATABASE_URL");
  const db: DatabaseFacts | null = canConnect ? await ports.database() : null;
  const temporal: CheckFacts["temporal"] =
    config === null ? "skipped" : await ports.temporal(config.temporalAddress);
  // A path checked as text only read as fine until every submission failed (NS-378).
  const chromiumRuns =
    config === null || config.chromiumPath === null
      ? null
      : await ports.browserRuns(config.chromiumPath);
  return {
    settings,
    badWorkerSetting,
    // A bad ALERT_* default no longer stops the worker (NS-351): say so here, by name only.
    alertProblem: config?.boardPoll.alertProblem ?? null,
    database: db === null ? "skipped" : db.reach,
    migrations: db?.reach === "ok" ? db.migrations : null,
    temporal,
    profile: db?.reach === "ok" ? db.profile : null,
    flags: {
      // Paul's setting in the app wins over the settings file (NS-351, ADR-0035).
      boardPoll:
        config === null
          ? false
          : boardPollOn(db?.reach === "ok" ? db.features : {}, config.featureEnv),
      boardPollInApp: db?.reach === "ok" && typeof db.features.board_poll === "string",
      // Whether the settings file names each switch (NS-398: unnamed, it is on by default).
      boardPollInFile: config?.featureEnv.board_poll !== undefined,
      // Paul's setting in the app wins over the settings file (NS-319, ADR-0035).
      jobPipeline:
        config === null
          ? false
          : jobPipelineSetting(db?.reach === "ok" ? db.features : {}, config.featureEnv).on,
      jobPipelineInApp: db?.reach === "ok" && typeof db.features.job_pipeline === "string",
      jobPipelineInFile: config?.featureEnv.job_pipeline !== undefined,
      // The same since NS-319 slice 2 for sending: the app's setting wins.
      applyBrowser:
        config === null
          ? false
          : applyBrowserOn(db?.reach === "ok" ? db.features : {}, config.featureEnv),
      applyBrowserInApp: db?.reach === "ok" && typeof db.features.apply_browser === "string",
      applyBrowserInFile: config?.featureEnv.apply_browser !== undefined,
      // Whether WORKER_CHROMIUM_PATH names a browser (never the path itself).
      chromiumNamed: config !== null && config.chromiumPath !== null,
      // Whether that file exists and may be run (NS-378); null when no path is named.
      chromiumRuns,
      // Whether the PUSH_VAPID_* key pair is set, so the worker can send notifications (NS-378).
      pushSetUp: config !== null && config.push !== null,
      // Whether that path names Playwright's headless shell (NS-344): its text only, never run.
      chromiumHeadlessShell:
        config !== null && config.chromiumPath !== null && isHeadlessShell(config.chromiumPath),
      // And for answer drafts since slice 3; the Claude key stays in the file.
      answerDrafts:
        config === null
          ? false
          : answerDraftsOn(db?.reach === "ok" ? db.features : {}, config.featureEnv),
      answerDraftsInApp: db?.reach === "ok" && typeof db.features.answer_drafts === "string",
      answerDraftsInFile: config?.featureEnv.answer_drafts !== undefined,
      // Whether a real Claude key is set (never the key).
      claudeKeyNamed: config !== null && config.draftingLlm !== null,
      googleReadsSetUp: config !== null && config.googleReads !== null,
      // Whether Northstar finds new companies by itself (NS-430): its setting in effect and the
      // `source:discovery` switch, the web app's `companySource` rule. Unknown reads as not.
      findingCompanies:
        config !== null &&
        db?.reach === "ok" &&
        discoverySeedOn(db.features, config.featureEnv) &&
        !db.switched.some((s) => s.subsystem === "source:discovery" && !s.on),
    },
    switches: db?.reach === "ok" ? switchList(db.switched, db.watchedSources) : [],
  };
}

// The Status page's list: the fixed switches, a source switch per watched kind of board, then any
// other switch ever flipped that `showsSwitch` allows (NS-313). No stored row means on.
export function switchList(
  switched: { subsystem: string; on: boolean }[],
  watchedSources: string[],
): { subsystem: string; on: boolean }[] {
  const state = new Map(switched.map((s) => [s.subsystem, s.on]));
  const sources = [...new Set(watchedSources.map((s) => `source:${s}`))].sort();
  const others = [...state.keys()]
    .filter((name) => !FIXED_SWITCHES.includes(name) && !sources.includes(name))
    .filter((name) => showsSwitch(name, state.get(name) ?? true))
    .sort();
  return [...FIXED_SWITCHES, ...sources, ...others].map((subsystem) => ({
    subsystem,
    on: state.get(subsystem) ?? true,
  }));
}

// The setting a config error names: the setting-shaped word it starts with ("WORKER_X: on or off",
// "APPLY_DAILY_CAP must be …"), or "" when it starts with none. Nothing after the name is kept.
export function settingOf(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  return /^[A-Z][A-Z0-9_]{2,}\b/.exec(message)?.[0] ?? "";
}
