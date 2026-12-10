import { constants } from "node:fs";
import { access, readFile, stat } from "node:fs/promises";
import {
  connectDb,
  countLivePushSubscriptions,
  type Db,
  listWatches,
  loadDbConfig,
  REQUIRED_FACTUAL_FIELDS,
  readContact,
  readFeatureSettings,
  readGoogleGrantStatus,
  readKillSwitches,
  readMigrationState,
  readPreferences,
  readProfileSettings,
  readScoringProfile,
  schema,
} from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import { Connection } from "@temporalio/client";
import { type DatabaseFacts, gatherFacts, OWNER_SETTINGS, settingNames } from "./facts.js";
import {
  checkItems,
  type Reachable,
  renderProblems,
  renderReport,
  settingsCheckItems,
} from "./report.js";

// `pnpm beta:check` on the real files, database and Temporal (NS-295). Read-only: it connects as
// the app, reads, and writes nothing (it never creates the candidate, unlike the CLIs). It prints
// the report and returns the exit code: 1 only when something needed to start is missing.

// Seconds to wait for Temporal before calling it not answering.
const TEMPORAL_TIMEOUT = "3 seconds";
// Postgres refusing the login itself (wrong password, a role that can't log in), not a down server.
const LOGIN_REFUSED = /^28/;
// No such database (3D000) or table (42P01): the database answers, but isn't set up yet.
const NOT_SET_UP = new Set(["3D000", "42P01"]);

// "full" is `pnpm beta:check`. "settings" is `pnpm start`'s first step: only the settings files,
// with no database or Temporal read (neither is running yet), printing problems only. "ready" is
// `pnpm start`'s check once the database is up: everything, printing problems only, plus one
// line when something is still to set up.
export type CheckStage = "full" | "settings" | "ready";

export async function runCheck(
  env: Record<string, string | undefined>,
  root: URL,
  print: (text: string) => void = (text) => console.log(text),
  stage: CheckStage = "full",
): Promise<number> {
  if (stage === "settings") {
    const facts = await gatherFacts({
      env,
      appFileExists: () => exists(new URL(".env.app", root)),
      ownerFileNames: () => ownerNames(root),
      // Not read in this stage: nothing is started yet.
      database: async () => ({ reach: "unreachable" }),
      temporal: async () => "unreachable",
      browserRuns: browserRuns,
    });
    const report = renderProblems(settingsCheckItems(facts));
    if (report.text !== "") print(report.text);
    return report.failed ? 1 : 0;
  }
  const facts = await gatherFacts({
    env,
    appFileExists: () => exists(new URL(".env.app", root)),
    ownerFileNames: () => ownerNames(root),
    database: () => readDatabase(env),
    temporal: (address) => temporalAnswers(address),
    browserRuns: browserRuns,
  });
  const report =
    stage === "ready" ? renderProblems(checkItems(facts), true) : renderReport(checkItems(facts));
  if (report.text !== "") print(report.text);
  return report.failed ? 1 : 0;
}

// Names only: `settingNames` keeps the text before each `=`, and only the owner's two names are
// kept from that; every value is dropped where it is read.
async function ownerNames(root: URL): Promise<string[] | null> {
  const text = await readFile(new URL(".env", root), "utf8").catch(() => null);
  return text === null ? null : settingNames(text).filter((n) => OWNER_SETTINGS.includes(n));
}

const exists = (url: URL) =>
  access(url).then(
    () => true,
    () => false,
  );

// Whether a file is at the path and this user may run it (NS-378). It is never run: a browser
// started here would need the sandbox's network rules. The path is only passed to the file system.
export async function browserRuns(path: string): Promise<boolean> {
  try {
    if (!(await stat(path)).isFile()) return false;
    await access(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function readDatabase(env: Record<string, string | undefined>): Promise<DatabaseFacts> {
  const { db, close } = connectDb(loadDbConfig(env));
  try {
    return await readDatabaseFacts(db);
  } finally {
    await close().catch(() => {});
  }
}

// What the check reads from the database, as the app, select only. Exported for its PGlite test.
export async function readDatabaseFacts(db: Db): Promise<DatabaseFacts> {
  let rows: { id: string }[];
  try {
    // The first read also tells whether the database answers and takes the app's login.
    rows = await db.select({ id: schema.candidate.id }).from(schema.candidate).limit(1);
  } catch (error) {
    return { reach: reachOf(pgCode(error)) };
  }
  const migrations = await readMigrationState(db);
  const row = rows[0];
  if (row === undefined) {
    // Nothing set up yet: the first command Paul runs creates the candidate.
    return {
      reach: "ok",
      migrations,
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
      switched: [],
      watchedSources: [],
      features: {},
    };
  }
  const candidateId = CandidateId.parse(row.id);
  const [resume, contact, settings, preferences, watches, switches] = await Promise.all([
    readScoringProfile(db, candidateId),
    readContact(db, candidateId),
    readProfileSettings(db, candidateId),
    readPreferences(db, candidateId),
    listWatches(db, candidateId),
    readKillSwitches(db, candidateId),
  ]);
  const answered = new Set(settings.map((s) => s.field));
  // A count only, never an endpoint or key (NS-378). Read apart: a database still waiting for
  // NS-193's update has no subscription table, and "unknown" makes no line of its own.
  const pushSubscribed = await countLivePushSubscriptions(db, candidateId)
    .then((n) => n > 0)
    .catch(() => null);
  // Read apart: a database still waiting for NS-319's update has no feature_setting yet, and the
  // check's own line about updates already says so.
  const features = await readFeatureSettings(db, candidateId).catch(() => ({}));
  // The same for NS-320's grant table: read apart, "unknown" until its update is applied.
  const google = await readGoogleGrantStatus(db, candidateId)
    .then((g) => (!g.connected ? "not_connected" : g.broken ? "broken" : "connected"))
    .catch(() => "unknown" as const);
  return {
    reach: "ok",
    migrations,
    profile: {
      resume: resume !== null,
      contact: contact !== null,
      settings: settings.length,
      // The same two answers Today's checklist asks for (NS-378), not just any one.
      requiredAnswers: REQUIRED_FACTUAL_FIELDS.every((f) => answered.has(f)),
      pushSubscribed,
      // Preferences count once they name at least one job title to look for.
      preferences: (preferences?.titles.length ?? 0) > 0,
      watches: watches.length,
      google,
    },
    switched: switches.map((s) => ({ subsystem: s.subsystem, on: s.enabled })),
    watchedSources: watches.map((w) => w.ats),
    features,
  };
}

// A failed first read, by its SQLSTATE: no such database or table (Northstar's updates were never
// applied), the login refused (28…, which is also a role that doesn't exist yet before the first
// updates), or no answer at all.
export function reachOf(code: string): "refused" | "not_set_up" | "unreachable" {
  if (NOT_SET_UP.has(code)) return "not_set_up";
  return LOGIN_REFUSED.test(code) ? "refused" : "unreachable";
}

async function temporalAnswers(address: string): Promise<Reachable> {
  try {
    const connection = await Connection.connect({ address, connectTimeout: TEMPORAL_TIMEOUT });
    await connection.close().catch(() => {});
    return "ok";
  } catch {
    return "unreachable";
  }
}

// The Postgres error code (SQLSTATE), or "" when there is none (no answer at all).
function pgCode(error: unknown): string {
  const own = (error as { code?: unknown }).code;
  const cause = (error as { cause?: { code?: unknown } }).cause?.code;
  const code = typeof own === "string" ? own : cause;
  return typeof code === "string" ? code : "";
}
