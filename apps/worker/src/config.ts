import { isAbsolute } from "node:path";
import { type ApplyLimits, loadApplyLimits } from "@northstar/db";
import {
  DEFAULT_RECEIPT_CONFIRM_MINUTES,
  type FeatureKey,
  featureEnvText,
  loadGoogleReadsClient,
  loadGoogleWritesClient,
  MAX_RECEIPT_CONFIRM_MINUTES,
} from "@northstar/domain";
import { loadPrepConfig, type PrepConfig } from "@northstar/funnel";
import { loadVapidConfig, type VapidConfig } from "@northstar/gateways";
import { type LlmBudget, type LlmConfig, loadLlmBudget, loadLlmConfig } from "@northstar/llm";
import {
  type AlertConfig,
  type JobDataConfig,
  loadAlertConfig,
  loadJobDataConfig,
} from "@northstar/sources";
import { loadPoolLimits, type PoolLimits } from "./pools.js";

// The worker process's settings (NS-225), read in one place. The entry point passes its
// environment in; app code never reads `process.env` (AGENTS.md). An error names the setting and
// what it must be, never the value.

export type WorkerConfig = {
  // Temporal's gRPC frontend, `host:port`, on this machine only.
  temporalAddress: string;
  temporalNamespace: string;
  // The apply-browser pool runs only when Paul turns it on: off, nothing can be submitted.
  // Since NS-319 slice 2 this is only the settings file's starting value: the pool follows the
  // setting in effect (Paul's stored `apply_browser`, else this), read every 30 s
  // (browser-pool.ts). Kept so a bad value still stops the worker at start.
  applyBrowser: { on: false } | { on: true; chromiumPath: string };
  // The installed Chromium the pool runs (WORKER_CHROMIUM_PATH), or null when none is named: then
  // the pool can't start, whatever the setting says.
  chromiumPath: string | null;
  // Open a real browser window for a send on a site whose check a person answers (NS-597,
  // ADR-0098, WORKER_VISIBLE_CHECK_BROWSER). Off unless Paul sets it: it needs a display.
  visibleCheckBrowser: boolean;
  pools: PoolLimits;
  applyLimits: ApplyLimits;
  // Web push (NS-193, ADR-0032): Paul's VAPID key pair, or null while push is off (unset).
  push: VapidConfig | null;
  pushZone?: string;
  // How long a pressed may-have-gone submission waits for its mail receipt before its handoff is
  // escalated to a pushed needs_human (NS-604, ADR-0102): WORKER_RECEIPT_CONFIRM_MINUTES, default
  // DEFAULT_RECEIPT_CONFIRM_MINUTES, capped at the ending push window. A bad value stops the worker
  // at start, naming the setting. 0 disables the grace (escalate at once).
  receiptConfirmMinutes: number;
  // The job pipeline's starter (NS-280 slice 3): on by default since NS-398. On, it queues ready
  // jobs in the queue band (at most dailyCap a UTC day, never over APPLY-007's 25) and starts a
  // pipeline run per queued application. Nothing is submitted without the Gate's approval.
  // Since NS-319 this is only the settings file's value, kept so a bad one still stops the worker
  // at start (ADR-0035 item 2); the starter reads the setting in effect on each pass (features.ts).
  jobPipeline: { on: false } | { on: true; dailyCap: number };
  // Answer drafts in the job pipeline (NS-281 slice 3c-2): on by default since NS-398. On, the
  // package step drafts an answer for a question the bank can't answer yet and files it with the
  // Gate for him (never auto-approved), through the Claude API with the spend cap. Approved drafts
  // are banked either way.
  answerDrafts: { on: false } | { on: true; llm: LlmConfig; budget: LlmBudget };
  // Since NS-319 slice 3 `answerDrafts` is only the settings file's starting value: each package
  // that stops reads the setting in effect (Paul's stored `answer_drafts`, else this). The Claude
  // key and spend caps drafting runs with are read whenever a real key is set, so Paul can turn
  // drafting on in the app; null without one, and then nothing is drafted whatever the setting.
  draftingLlm: DraftingLlm | null;
  // The board poll's alert defaults (NS-294): its pass reads each watched board when its tier says
  // it is due, as `jobs run` does, then scores and runs the fresh-job alert pass with these
  // defaults (Paul's stored alert settings still win, field by field). Since NS-351 whether it runs
  // is Paul's `board_poll`
  // setting, read on every pass (WORKER_BOARD_POLL is its starting setting in `featureEnv`), so
  // the ALERT_* defaults are read whatever it says. A bad one never stops the worker: the poll
  // still runs and scores, and only alerts wait (`alertProblem` names the setting, never a value).
  boardPoll: { alerts: AlertConfig | null; alertProblem: string | null };
  // The environment's text for each feature setting Paul can change in the app (NS-319,
  // ADR-0035): the starting setting, which his stored value overrides on every pass. Non-secret
  // values only (on, off, a number); unset keys are absent.
  featureEnv: Partial<Record<FeatureKey, string>>;
  // Reading Gmail and Calendar with the stored read-only grant (NS-320 slice 3, ADR-0040): its own
  // OAuth client and the vault key's file, or null while either is unset. Then the worker never
  // reads with it, whatever Paul connected.
  googleReads: GoogleReads | null;
  // Putting approved drafts and prep blocks in place with the stored write grant (NS-415 slice 3,
  // ADR-0052): its own OAuth client (refused when shared with the reads or per-run client) and the
  // vault key's file, or null while either is unset. Optional so a config built by hand needs none.
  googleWrites?: GoogleReads | null;
  // Job embeddings after the board poll's scoring (NS-355): the OpenAI key (it stays in the
  // settings file) and the spend caps, or null while no real key is set. Whether embeddings run is
  // Paul's `job_embeddings` setting, read on every pass; without a key nothing is ever sent.
  // Optional so a config built by hand (tests) needs no key.
  embedding?: EmbeddingKey | null;
  // Interview prep planning (NS-355 slice 2): WORKER_PREP_PLAN, on by default once a zone is named
  // (NS-427); then `funnel prep`'s own settings (PREP_TIME_ZONE, else ALERT_TIME_ZONE, required; PREP_WORKING_HOURS;
  // PREP_BUFFER_MINUTES). A missing or bad one never stops the worker: no loop starts, and
  // `problem` names the setting, never a value.
  // Optional so a config built by hand (tests) needs none.
  prep?: { config: PrepConfig | null; problem: string | null };
  // The job-data provider (NS-514, NS-527): `JOB_DATA`, its key and the daily and monthly request
  // caps (`loadJobDataConfig`; a bad value stops the worker at start, naming the setting, never
  // its value). Its poll starts only while on with a real key. Optional so a config built by
  // hand (tests) has none.
  jobData?: JobDataConfig;
};

export type EmbeddingKey = { apiKey: string; budget: LlmBudget };

export type GoogleReads = {
  client: { clientId: string; clientSecret: string };
  // VAULT_MASTER_KEY_FILE: the key is read from it for each pass only.
  vaultKeyFile: string;
};

const DEFAULT_ADDRESS = "127.0.0.1:7233";
const DEFAULT_NAMESPACE = "default";
// The compose stack binds Temporal to 127.0.0.1 (NS-104) and the connection has no TLS, so only a
// literal loopback address is accepted (not `localhost`, which the hosts file can point
// anywhere): a typo can't send workflow traffic over the network.
const ADDRESS = /^(127\.0\.0\.1|\[::1\]):([0-9]{1,5})$/;
const NAMESPACE = /^[A-Za-z0-9._-]{1,64}$/;

// Unset and empty both mean "use the default".
const raw = (env: Record<string, string | undefined>, name: string): string | undefined => {
  const v = env[name];
  return v === undefined || v === "" ? undefined : v;
};

function address(env: Record<string, string | undefined>): string {
  const value = raw(env, "TEMPORAL_ADDRESS") ?? DEFAULT_ADDRESS;
  const m = ADDRESS.exec(value);
  const port = m ? Number(m[2]) : 0;
  if (!(port >= 1 && port <= 65535)) {
    throw new Error("TEMPORAL_ADDRESS: host:port on this machine (127.0.0.1 or [::1])");
  }
  return value;
}

function namespace(env: Record<string, string | undefined>): string {
  const value = raw(env, "TEMPORAL_NAMESPACE") ?? DEFAULT_NAMESPACE;
  if (!NAMESPACE.test(value)) {
    throw new Error("TEMPORAL_NAMESPACE: 1 to 64 letters, digits, '.', '_' or '-'");
  }
  return value;
}

function applyBrowser(env: Record<string, string | undefined>): WorkerConfig["applyBrowser"] {
  const value = raw(env, "WORKER_APPLY_BROWSER") ?? "off";
  if (value === "off") return { on: false };
  if (value !== "on") throw new Error("WORKER_APPLY_BROWSER: on or off");
  // playwright-core downloads no browser (ADR-0028): the installed one must be named.
  const path = chromiumPath(env);
  if (path === null) {
    throw new Error(
      "WORKER_CHROMIUM_PATH: the installed Chromium's absolute path, which sending applications needs",
    );
  }
  return { on: true, chromiumPath: path };
}

// Read whenever it is set, so Paul can turn sending on in the app (NS-319 slice 2) with the path
// already named; a relative path is refused at start, never guessed.
function chromiumPath(env: Record<string, string | undefined>): string | null {
  const value = raw(env, "WORKER_CHROMIUM_PATH");
  if (value === undefined) return null;
  if (!isAbsolute(value)) {
    throw new Error(
      "WORKER_CHROMIUM_PATH: the installed Chromium's absolute path, which sending applications needs",
    );
  }
  return value;
}

function visibleCheckBrowser(env: Record<string, string | undefined>): boolean {
  const value = raw(env, "WORKER_VISIBLE_CHECK_BROWSER") ?? "off";
  if (value !== "on" && value !== "off") throw new Error("WORKER_VISIBLE_CHECK_BROWSER: on or off");
  return value === "on";
}

// The queueing cap when Paul doesn't set one: APPLY-007's ceiling (Paul, 2026-12-10, #794).
// Every application still waits for his OK or a rule he set.
export const DEFAULT_QUEUE_DAILY_CAP = 25;
// APPLY-007's ceiling: never more than 25 a day.
const MAX_QUEUE_DAILY_CAP = 25;

function jobPipeline(env: Record<string, string | undefined>): WorkerConfig["jobPipeline"] {
  const value = raw(env, "WORKER_JOB_PIPELINE") ?? "off";
  if (value === "off") return { on: false };
  if (value !== "on") throw new Error("WORKER_JOB_PIPELINE: on or off");
  const capText = raw(env, "WORKER_QUEUE_DAILY_CAP") ?? String(DEFAULT_QUEUE_DAILY_CAP);
  const dailyCap = Number(capText);
  if (!/^[0-9]{1,2}$/.test(capText) || dailyCap < 1 || dailyCap > MAX_QUEUE_DAILY_CAP) {
    throw new Error("WORKER_QUEUE_DAILY_CAP: a whole number from 1 to 25");
  }
  return { on: true, dailyCap };
}

// The mail-receipt confirmation window (NS-604, ADR-0102): a whole number of minutes from 0 to the
// ceiling, the default when unset. A bad or over-cap value stops the worker at start, naming the
// setting, never its value, as the other WORKER_* numbers do.
function receiptConfirmMinutes(env: Record<string, string | undefined>): number {
  const text = raw(env, "WORKER_RECEIPT_CONFIRM_MINUTES");
  if (text === undefined) return DEFAULT_RECEIPT_CONFIRM_MINUTES;
  const minutes = Number(text);
  if (!/^[0-9]{1,4}$/.test(text) || minutes > MAX_RECEIPT_CONFIRM_MINUTES) {
    throw new Error(
      `WORKER_RECEIPT_CONFIRM_MINUTES: a whole number of minutes from 0 to ${MAX_RECEIPT_CONFIRM_MINUTES}`,
    );
  }
  return minutes;
}

// The board poll's settings (NS-294; NS-351). WORKER_BOARD_POLL must still read on or off: a bad
// value stops the worker at start (ADR-0035 item 2). The machine's own zone is the default zone,
// as for the jobs CLI.
function boardPoll(
  env: Record<string, string | undefined>,
  machineZone: string,
): WorkerConfig["boardPoll"] {
  const value = raw(env, "WORKER_BOARD_POLL") ?? "off";
  if (value !== "on" && value !== "off") throw new Error("WORKER_BOARD_POLL: on or off");
  const alerts = loadAlertConfig(env, machineZone);
  return alerts.ok
    ? { alerts: alerts.value, alertProblem: null }
    : { alerts: null, alertProblem: alerts.setting };
}

// The feature settings' starting values, with DISCOVERY_SEED checked first (NS-382): it is the one
// switch on by default, so a mistyped value (`false`, `0`) would read as on. A bad value stops the
// worker at start, naming it, as WORKER_BOARD_POLL does.
function discoverySeedChecked(
  env: Record<string, string | undefined>,
): Partial<Record<FeatureKey, string>> {
  const value = raw(env, "DISCOVERY_SEED");
  if (value !== undefined && value !== "on" && value !== "off") {
    throw new Error("DISCOVERY_SEED: on or off");
  }
  return featureEnvText(env);
}

export type DraftingLlm = { llm: LlmConfig; budget: LlmBudget };

// The key and caps for drafting: always when the file turns drafting on (a missing key stops the
// worker, as before); otherwise only when a real key is set (unset or the placeholder is null).
function draftingLlm(
  env: Record<string, string | undefined>,
  answers: WorkerConfig["answerDrafts"],
): DraftingLlm | null {
  if (answers.on) return { llm: answers.llm, budget: answers.budget };
  const key = raw(env, "ANTHROPIC_API_KEY");
  if (key === undefined || key === "change-me") return null;
  return {
    llm: loadLlmConfig({ ANTHROPIC_API_KEY: key }),
    budget: loadLlmBudget({
      LLM_DAILY_CAP_USD: env.LLM_DAILY_CAP_USD,
      LLM_MONTHLY_CAP_USD: env.LLM_MONTHLY_CAP_USD,
      LLM_ROUTE_DAILY_CAPS_USD: env.LLM_ROUTE_DAILY_CAPS_USD,
    }),
  };
}

// The OpenAI key and the spend caps, only when a real key is set (unset or the placeholder is
// null). A malformed cap then stops the worker at start, as it does for drafting.
function embeddingKey(settings: Record<string, string | undefined>): EmbeddingKey | null {
  const key = raw(settings, "OPENAI_API_KEY");
  if (key === undefined || key === "change-me") return null;
  return {
    apiKey: key,
    budget: loadLlmBudget({
      LLM_DAILY_CAP_USD: settings.LLM_DAILY_CAP_USD,
      LLM_MONTHLY_CAP_USD: settings.LLM_MONTHLY_CAP_USD,
      LLM_ROUTE_DAILY_CAPS_USD: settings.LLM_ROUTE_DAILY_CAPS_USD,
    }),
  };
}

// Read only while drafting is on in the file: the key and the caps stay unread otherwise.
function answerDrafts(env: Record<string, string | undefined>): WorkerConfig["answerDrafts"] {
  const value = raw(env, "WORKER_ANSWER_DRAFTS") ?? "off";
  if (value === "off") return { on: false };
  if (value !== "on") throw new Error("WORKER_ANSWER_DRAFTS: on or off");
  return {
    on: true,
    llm: loadLlmConfig({ ANTHROPIC_API_KEY: env.ANTHROPIC_API_KEY }),
    budget: loadLlmBudget({
      LLM_DAILY_CAP_USD: env.LLM_DAILY_CAP_USD,
      LLM_MONTHLY_CAP_USD: env.LLM_MONTHLY_CAP_USD,
      LLM_ROUTE_DAILY_CAPS_USD: env.LLM_ROUTE_DAILY_CAPS_USD,
    }),
  };
}

// Both the reads client and the vault key's file, or null. A half-set client still stops the
// worker at start (the loader names the settings, never a value).
export function googleReads(settings: Record<string, string | undefined>): GoogleReads | null {
  const client = loadGoogleReadsClient(settings);
  const keyFile = raw(settings, "VAULT_MASTER_KEY_FILE");
  if (client === null || keyFile === undefined || keyFile === "change-me") return null;
  return { client, vaultKeyFile: keyFile };
}

// The writes client and the vault key's file, or null (NS-415 slice 3). The loader refuses a
// half-set client or one shared with the reads or per-run client, naming settings only.
function googleWrites(settings: Record<string, string | undefined>): GoogleReads | null {
  const client = loadGoogleWritesClient(settings);
  const keyFile = raw(settings, "VAULT_MASTER_KEY_FILE");
  if (client === null || keyFile === undefined || keyFile === "change-me") return null;
  return { client, vaultKeyFile: keyFile };
}

// Prep planning in the worker (NS-355 slice 2): WORKER_PREP_PLAN=on or off (a bad value stops the
// worker at start, as for the other WORKER_* switches). Unset, it is on once Paul named a zone
// (NS-427 item 3) and off without one, silently: he never asked for prep, so there is nothing to
// warn about. On, it needs `funnel prep`'s own settings and, like the command, a zone Paul named
// (PREP_TIME_ZONE, else ALERT_TIME_ZONE): a plan is stored once per interview, so it is never made
// in a guessed zone. A missing or bad one never stops the worker; the problem is only ever a
// setting's name. It only proposes plans to the Gate; it never reads or writes a calendar.
function prep(settings: Record<string, string | undefined>): NonNullable<WorkerConfig["prep"]> {
  const own = raw(settings, "PREP_TIME_ZONE");
  const alert = raw(settings, "ALERT_TIME_ZONE");
  // The default follows whether a zone was named, never the machine's zone.
  const named = own !== undefined || alert !== undefined;
  const value = raw(settings, "WORKER_PREP_PLAN") ?? (named ? "on" : "off");
  if (value !== "on" && value !== "off") throw new Error("WORKER_PREP_PLAN: on or off");
  if (value === "off") return { config: null, problem: null };
  try {
    const config = loadPrepConfig({
      PREP_TIME_ZONE: own ?? alert,
      PREP_WORKING_HOURS: raw(settings, "PREP_WORKING_HOURS"),
      PREP_BUFFER_MINUTES: raw(settings, "PREP_BUFFER_MINUTES"),
    });
    return { config, problem: null };
  } catch (error) {
    // The loader's message starts with the setting's name and never holds its value. A zone it
    // refused is named where it came from.
    const name = error instanceof Error ? /^[A-Z_]+/.exec(error.message)?.[0] : undefined;
    const zoneName =
      own === undefined && alert !== undefined ? "ALERT_TIME_ZONE" : "PREP_TIME_ZONE";
    return {
      config: null,
      problem: name === "PREP_TIME_ZONE" ? zoneName : (name ?? "PREP_SETTINGS"),
    };
  }
}

// Drafted cover letters (NS-390): Paul's `cover_letters` setting, read each time a package stops
// (`coverLettersOn`); WORKER_COVER_LETTERS is only its starting setting, in `featureEnv`. A value
// other than on or off stops the worker at start, naming it, so a typo is never silently off.
function checkCoverLetters(settings: Record<string, string | undefined>): void {
  const value = raw(settings, "WORKER_COVER_LETTERS");
  if (value !== undefined && value !== "on" && value !== "off") {
    throw new Error("WORKER_COVER_LETTERS: on or off");
  }
}

export function loadWorkerConfig(
  env: Record<string, string | undefined>,
  machineZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone,
): WorkerConfig {
  const drafts = answerDrafts(env);
  checkCoverLetters(env);
  return {
    temporalAddress: address(env),
    temporalNamespace: namespace(env),
    applyBrowser: applyBrowser(env),
    chromiumPath: chromiumPath(env),
    visibleCheckBrowser: visibleCheckBrowser(env),
    pools: loadPoolLimits(env),
    applyLimits: loadApplyLimits(env),
    push: loadVapidConfig(env),
    receiptConfirmMinutes: receiptConfirmMinutes(env),
    ...(raw(env, "ALERT_TIME_ZONE")
      ? { pushZone: boardPoll(env, machineZone).alerts?.timeZone ?? "UTC" }
      : {}),
    jobPipeline: jobPipeline(env),
    answerDrafts: drafts,
    draftingLlm: draftingLlm(env, drafts),
    boardPoll: boardPoll(env, machineZone),
    featureEnv: discoverySeedChecked(env),
    googleReads: googleReads(env),
    googleWrites: googleWrites(env),
    embedding: embeddingKey(env),
    prep: prep(env),
    jobData: loadJobDataConfig(env),
  };
}
