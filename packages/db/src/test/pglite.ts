import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import {
  type ApplicationStatus,
  BUILT_IN_KIND_RULES,
  type CandidateId,
  PROFILE_RULE_NAME,
  PROFILE_RULE_SITES,
  type ProfileSite,
  profileSiteSwitch,
} from "@northstar/domain";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { inject } from "vitest";
import type { Db } from "../db.js";
import { setKillSwitch } from "../kill-switch-write.js";
import * as schema from "../schema.js";

// Test helpers, also built into dist and exported as `@northstar/db/testing` so other packages'
// tests (the Apply Gateway, NS-120) can run against the real write paths. Never imported by
// application code. A package using it points Vitest's globalSetup at dist/test/global-setup.js.

// The migrated, empty data directory that global-setup.ts built once for this run, read once per
// test file. No test hook applies migrations: that work made the first beforeEach of a file pass
// Vitest's 10 s hook limit when CI ran every package's tests at once.
let snapshot: Promise<Blob> | undefined;

// A fresh in-memory Postgres (PGlite, ADR-0012) with every committed migration applied, and no
// rows: each test gets its own copy of the snapshot. It never touches a server, so the "_test
// database names only" rule can't be broken from here.
//
// In a package whose Vitest setup calls `shareTestDbPerFile()` (packages/db, NS-368), every call
// in one test file gets the same database instead, emptied first by `reset` below, and its
// `close` does nothing: the setup file closes it after the file's last test. Starting a PGlite
// costs about half a second, and with one per test the busiest CI runs passed Vitest's 10 s hook
// limit in whichever file was starting one at the time.
export async function createTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  if (!sharing) return freshTestDb();
  if (shared !== null) {
    await shared.reset();
    // A test that changed the schema (a trigger, function, role or grant of its own) left what no
    // reset undoes: start this test on a fresh database instead.
    if ((await structureOf(shared.db)) !== sharedStructure) {
      await shared.close();
      shared = null;
    }
  }
  if (shared === null) await startShared();
  if (shared === null) throw new Error("the shared test database didn't start");
  return { db: shared.db, close: async () => {} };
}

// Starts the file's shared database now, if sharing and none is open (NS-370). The setup file
// calls it when it loads, before the file's first test: starting PGlite from the snapshot takes
// about a second, and twenty or more times that when CI runs every package's tests at once, which
// is why the first test of a file was the one that passed Vitest's 10 s hook limit. Loading a
// setup file is no hook, so the first test's createTestDb only empties the tables. A test that
// changed the schema still makes the next createTestDb start a fresh one; three tests do.
export async function startSharedTestDb(): Promise<void> {
  if (sharing && shared === null) await startShared();
}

// How many shared databases this file started, for the test that holds the start out of hooks.
let sharedStarts = 0;
export function sharedTestDbStarts(): number {
  return sharedStarts;
}

async function startShared(): Promise<void> {
  sharedStarts += 1;
  const started = await reusableFrom(await freshTestDb());
  sharedStructure = await structureOf(started.db);
  shared = started;
}

// A fingerprint of what a test could change about the database itself rather than its rows:
// tables (with row-level security) and their columns (with column grants), constraints, triggers
// (and whether each is on), functions (with their settings), schemas' grants, roles, memberships
// and table and function grants. Not covered: RLS policies and role settings beyond login and
// superuser, which no test changes. Equal before and after a test means a reset leaves what a fresh database would.
async function structureOf(db: Db): Promise<string> {
  const result = (await db.execute(sql`
    select md5(coalesce(string_agg(x, '|' order by x), '')) as sum from (
      select 'c:' || c.relname || ':' || c.relkind::text || ':' || coalesce(c.relacl::text, '')
        || ':' || c.relrowsecurity::text as x
        from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
      union all
      select 'a:' || a.attrelid::regclass::text || ':' || a.attname || ':' || a.atttypid::text
        || ':' || a.attnotnull::text || ':' || coalesce(a.attacl::text, '')
        from pg_attribute a join pg_class c on c.oid = a.attrelid
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and a.attnum > 0 and not a.attisdropped
      union all
      select 'k:' || conrelid::regclass::text || ':' || conname || ':' || md5(pg_get_constraintdef(oid))
        from pg_constraint where connamespace = 'public'::regnamespace
      union all
      select 't:' || tgrelid::regclass::text || ':' || tgname || ':' || tgenabled::text
        from pg_trigger where not tgisinternal
      union all
      select 'p:' || p.oid::regprocedure::text || ':' || md5(p.prosrc) || ':'
        || coalesce(p.proacl::text, '') || ':' || p.prosecdef::text
        || ':' || coalesce(p.proconfig::text, '')
        from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname not in ('pg_catalog', 'information_schema')
      union all
      select 'n:' || nspname || ':' || coalesce(nspacl::text, '') from pg_namespace
      union all
      select 'r:' || rolname || ':' || rolcanlogin::text || ':' || rolsuper::text from pg_roles
      union all
      select 'm:' || r.rolname || ':' || m.rolname
        from pg_auth_members am join pg_roles r on r.oid = am.roleid
        join pg_roles m on m.oid = am.member
      union all
      select 'u:' || current_user
    ) parts`)) as unknown as { rows: { sum: string }[] };
  return result.rows[0]?.sum ?? "";
}

// Always a fresh database of its own, even where the package shares one per file: for a test
// that closes its database on purpose (to make a write fail).
export function createIsolatedTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  return freshTestDb();
}

async function freshTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  snapshot ??= readFile(inject("pgliteSnapshot")).then((bytes) => new Blob([bytes]));
  const client = new PGlite({ extensions: { vector }, loadDataDir: await snapshot });
  const db = drizzle({ client, schema });
  return { db, close: () => client.close() };
}

type Reusable = { db: Db; reset: () => Promise<void>; close: () => Promise<void> };

// Set by a package's Vitest setup file, once per test file (setup files run before each file).
let sharing = false;
let shared: Reusable | null = null;
// The shared database's structure when it started, for the check above.
let sharedStructure = "";

// Called from a Vitest setup file: createTestDb shares one database per test file from here on.
export function shareTestDbPerFile(): void {
  sharing = true;
}

// Called from the same setup file's afterAll: closes the file's shared database, if one was made.
export async function closeSharedTestDb(): Promise<void> {
  const open = shared;
  shared = null;
  if (open) await open.close();
}

// One database for a whole test file, emptied between tests (NS-368). Starting a PGlite from the
// snapshot costs about half a second even on a quiet machine, and when CI runs every package's
// tests at once a file whose every test started its own could pass Vitest's 10 s hook limit.
// `reset` returns the database to the snapshot's state: every table empty, every identity counter
// back at its start (the migrations insert no rows), and the session's settings (the Gate's test
// clock) cleared. Triggers are held off for the reset only: the append-only guards refuse
// TRUNCATE, and nothing here is a write path under test.
export async function createReusableTestDb(): Promise<Reusable> {
  return reusableFrom(await freshTestDb());
}

async function reusableFrom({
  db,
  close,
}: {
  db: Db;
  close: () => Promise<void>;
}): Promise<Reusable> {
  const tables = (await db.execute(
    sql`select quote_ident(tablename) as name from pg_tables where schemaname = 'public' order by tablename`,
  )) as unknown as { rows: { name: string }[] };
  const names = tables.rows.map((row) => `public.${row.name}`).join(", ");
  const reset = async () => {
    // A test that acted as another role (SET ROLE northstar_app) must not leave the reset without
    // the owner's rights.
    await db.execute(sql`reset session authorization`);
    await db.execute(sql`reset role`);
    try {
      await db.execute(sql`set session_replication_role = replica`);
      await db.execute(sql.raw(`truncate ${names} restart identity cascade`));
    } finally {
      // RESET ALL also puts session_replication_role back, so triggers fire again in the next
      // test, even after a failed truncate.
      await db.execute(sql`reset all`);
    }
    // A test that turned a table's own triggers off (ALTER TABLE … DISABLE TRIGGER) changed the
    // table, not the session: turn them back on, so every guard fires in the next test.
    const disabled = (await db.execute(
      sql`select distinct quote_ident(c.relname) as name from pg_trigger t
          join pg_class c on c.oid = t.tgrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and not t.tgisinternal and t.tgenabled = 'D'`,
    )) as unknown as { rows: { name: string }[] };
    for (const row of disabled.rows) {
      await db.execute(sql.raw(`alter table public.${row.name} enable trigger user`));
    }
  };
  return { db, reset, close };
}

export type Seeded = {
  candidateId: string;
  companyId: string;
  jobId: string;
  applicationId: string;
};

// One synthetic candidate, company, job and application in the given status.
export async function seedApplication(db: Db, status: ApplicationStatus): Promise<Seeded> {
  const [c] = await db
    .insert(schema.candidate)
    .values({ displayName: "Test Candidate" })
    .returning();
  if (!c) throw new Error("seed: no candidate row");
  const [co] = await db
    .insert(schema.company)
    .values({ candidateId: c.id, name: "Example Corp" })
    .returning();
  if (!co) throw new Error("seed: no company row");
  const [j] = await db
    .insert(schema.job)
    .values({
      candidateId: c.id,
      companyId: co.id,
      title: "Backend Engineer",
      url: "https://jobs.example.com/backend-engineer",
    })
    .returning();
  if (!j) throw new Error("seed: no job row");
  const [a] = await db
    .insert(schema.application)
    .values({ candidateId: c.id, jobId: j.id, status })
    .returning();
  if (!a) throw new Error("seed: no application row");
  return { candidateId: c.id, companyId: co.id, jobId: j.id, applicationId: a.id };
}

// The Postgres error code (SQLSTATE) a failed query raised. Drizzle wraps driver errors, so look
// at the cause too. Returns null if the query succeeded.
export async function sqlState(query: PromiseLike<unknown>): Promise<string | null> {
  try {
    await query;
    return null;
  } catch (error) {
    const own = (error as { code?: unknown }).code;
    const cause = (error as { cause?: { code?: unknown } }).cause?.code;
    const code = typeof own === "string" ? own : cause;
    return typeof code === "string" ? code : "no-sqlstate";
  }
}

// Pins the Gate's database clock (northstar_gate_now(), migration 0016) for this connection.
// Test databases only: global-setup.ts makes the function read this setting.
export async function setGateClock(db: Db, at: Date): Promise<void> {
  await db.execute(sql`select set_config('northstar.gate_test_now', ${at.toISOString()}, false)`);
}

// Pauses the built-in rules for fixed-text kinds (ADR-0053, NS-408) for one candidate, so a test
// of Paul's own flow (a prep plan or nudge waiting in To approve) sees the request wait as it did
// before those rules were on by default.
export async function pauseBuiltInKindRules(
  db: Db,
  candidateId: CandidateId | string,
): Promise<void> {
  for (const rule of Object.values(BUILT_IN_KIND_RULES)) {
    const set = await setKillSwitch(db, {
      candidateId: candidateId as CandidateId,
      subsystem: rule.pauseSwitch,
      enabled: false,
      actor: "user",
      reason: "Paused in a test of Paul's own flow",
    });
    if (!set.ok) throw new Error("pauseBuiltInKindRules: switch refused");
  }
}

// Turns on the built-in "Your profile only" rule for job sites (NS-552, ADR-0093), as Paul does on
// Status: each site's switch is off until turned on. Every site unless the test names some.
export async function admitProfileSites(
  db: Db,
  candidateId: CandidateId | string,
  sites: readonly ProfileSite[] = PROFILE_RULE_SITES,
): Promise<void> {
  for (const site of sites) {
    const set = await setKillSwitch(db, {
      candidateId: candidateId as CandidateId,
      subsystem: profileSiteSwitch(site),
      enabled: true,
      actor: "user",
      reason: "Turned on in a test of the built-in rule",
    });
    if (!set.ok) throw new Error("admitProfileSites: switch refused");
  }
}

// The per-site breaker's tests (NS-572): moves a candidate's switch rows back to `at`, so attempts
// a test writes after it count as after Paul's newest "on" (a switch row is stamped by now()).
export async function backdateKillSwitches(
  db: Db,
  candidateId: CandidateId | string,
  at: Date,
): Promise<void> {
  await withTriggersOff(db, () =>
    db.execute(sql`update kill_switch set set_at = ${at} where candidate_id = ${candidateId}`),
  );
}

// Makes an approval decision read as the built-in "Your profile only" rule's on `site` (NS-572),
// with triggers off: the Gate's own path needs a whole stored package a breaker test doesn't read.
export async function asProfileRuleDecision(
  db: Db,
  decisionId: string,
  site: ProfileSite,
): Promise<void> {
  await withTriggersOff(db, async () => {
    await db.execute(sql`update approval_decision
      set decided_by = 'policy', rule_name = ${PROFILE_RULE_NAME} where id = ${decisionId}`);
    await db.execute(sql`update approval_request set facts = ${JSON.stringify({ site })}::jsonb
      where id = (select request_id from approval_decision where id = ${decisionId})`);
  });
}

// One finished attempt the built-in rule approved on `site` (NS-572), written straight into the
// ledger with triggers off: its own request and decision, a press row unless `pressed` is false.
export async function seedProfileRuleAttempt(
  db: Db,
  input: {
    candidateId: CandidateId | string;
    applicationId: string;
    site: ProfileSite;
    reason: string;
    at: Date;
    pressed?: boolean;
  },
): Promise<string> {
  const { candidateId, applicationId, site, reason, at } = input;
  const requestId = randomUUID();
  const decisionId = randomUUID();
  const submissionId = randomUUID();
  await withTriggersOff(db, async () => {
    await db.execute(sql`
      insert into approval_request (id, candidate_id, kind, subject, content_sha256, facts, actor, idempotency_key, requested_at)
      values (${requestId}, ${candidateId}, 'application_package', ${`application_package:${randomUUID()}`},
        ${"a".repeat(64)}, ${JSON.stringify({ site })}::jsonb, 'agent:apply', ${randomUUID()}, ${at})`);
    await db.execute(sql`
      insert into approval_decision (id, candidate_id, request_id, decision, decided_by, rule_name, decided_at, effective_at)
      values (${decisionId}, ${candidateId}, ${requestId}, 'approved', 'policy', ${PROFILE_RULE_NAME}, ${at}, ${at})`);
    await db.execute(sql`
      insert into apply_submission (id, candidate_id, application_id, decision_id, ats, requisition_key, idempotency_key, status, reason, started_at, finished_at)
      values (${submissionId}, ${candidateId}, ${applicationId}, ${decisionId}, 'greenhouse',
        ${`greenhouse:${randomUUID()}`}, ${`application:${randomUUID()}:submit`}, 'needs_human', ${reason}, ${at}, ${at})`);
    if (input.pressed ?? true) {
      await db.execute(sql`
        insert into apply_submission_press (submission_id, candidate_id, pressed_at)
        values (${submissionId}, ${candidateId}, ${at})`);
    }
  });
  return submissionId;
}

// Runs a test's setup with triggers off (NS-423): for a setup that edits a row of a history table
// (`job_source`, `fit_score`, `search_preference`), which the database refuses otherwise. CHECKs and
// unique indexes still hold; foreign keys don't (they are triggers too), so never lean on one here. Triggers come back on whatever the setup does.
export async function withTriggersOff<T>(db: Db, setup: () => Promise<T>): Promise<T> {
  await db.execute(sql`set session_replication_role = replica`);
  try {
    return await setup();
  } finally {
    await db.execute(sql`reset session_replication_role`);
  }
}
