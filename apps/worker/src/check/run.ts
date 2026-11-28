import { access, readFile } from "node:fs/promises";
import {
  connectDb,
  listWatches,
  loadDbConfig,
  readContact,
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
import { checkItems, type Reachable, renderReport } from "./report.js";

// `pnpm beta:check` on the real files, database and Temporal (NS-295). Read-only: it connects as
// the app, reads, and writes nothing (it never creates the candidate, unlike the CLIs). It prints
// the report and returns the exit code: 1 only when something needed to start is missing.

// Seconds to wait for Temporal before calling it not answering.
const TEMPORAL_TIMEOUT = "3 seconds";
// Postgres refusing the login itself (wrong password, a role that can't log in), not a down server.
const LOGIN_REFUSED = /^28/;

export async function runCheck(
  env: Record<string, string | undefined>,
  root: URL,
  print: (text: string) => void = (text) => console.log(text),
): Promise<number> {
  const facts = await gatherFacts({
    env,
    appFileExists: () => exists(new URL(".env.app", root)),
    // Names only: `settingNames` keeps the text before each `=` and drops the rest.
    ownerFileNames: async () => {
      const text = await readFile(new URL(".env", root), "utf8").catch(() => null);
      // Only whether each owner setting is named: no other name from the file is kept either.
      return text === null ? null : settingNames(text).filter((n) => OWNER_SETTINGS.includes(n));
    },
    database: () => readDatabase(env),
    temporal: (address) => temporalAnswers(address),
  });
  const report = renderReport(checkItems(facts));
  print(report.text);
  return report.failed ? 1 : 0;
}

const exists = (url: URL) =>
  access(url).then(
    () => true,
    () => false,
  );

async function readDatabase(env: Record<string, string | undefined>): Promise<DatabaseFacts> {
  const { db, close } = connectDb(loadDbConfig(env));
  try {
    let rows: { id: string }[];
    try {
      // The first read also tells whether the database answers and takes the app's login.
      rows = await db.select({ id: schema.candidate.id }).from(schema.candidate).limit(1);
    } catch (error) {
      return { reach: LOGIN_REFUSED.test(pgCode(error)) ? "refused" : "unreachable" };
    }
    const migrations = await readMigrationState(db);
    const row = rows[0];
    if (row === undefined) {
      // Nothing set up yet: the first command Paul runs creates the candidate.
      return {
        reach: "ok",
        migrations,
        profile: { resume: false, contact: false, settings: 0, preferences: false, watches: 0 },
        switched: [],
        watchedSources: [],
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
    return {
      reach: "ok",
      migrations,
      profile: {
        resume: resume !== null,
        contact: contact !== null,
        settings: settings.length,
        // Preferences count once they name at least one job title to look for.
        preferences: (preferences?.titles.length ?? 0) > 0,
        watches: watches.length,
      },
      switched: switches.map((s) => ({ subsystem: s.subsystem, on: s.enabled })),
      watchedSources: watches.map((w) => w.ats),
    };
  } finally {
    await close().catch(() => {});
  }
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
