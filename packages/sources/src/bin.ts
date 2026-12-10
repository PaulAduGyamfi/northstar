import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  addWatch,
  connectDb,
  dbSpendMeter,
  discoverBoard,
  dueWatches,
  listDuplicateSuggestions,
  listJobs,
  listWatches,
  loadDbConfig,
  readAlertCandidates,
  readAlertSettings,
  readAtomTexts,
  readCompanyDomains,
  readDedupeCandidates,
  readEmbeddableJobs,
  readEmbeddingHashes,
  readFeatureSettings,
  readFitScore,
  readJobAtsSources,
  readJobsToCheck,
  readKnownBoards,
  readPreferences,
  readScorableJobs,
  readScoreKeys,
  readScoringProfile,
  recordAlertHeld,
  recordFreshAlert,
  recordPostingCheck,
  recordRescore,
  releasePollLease,
  removeWatch,
  retryWatch,
  saveFitScore,
  saveIngestedJob,
  saveJobEmbedding,
  saveJobForm,
  savePollResult,
  savePreferences,
  setAlertSettings,
  setCompanyDomain,
  setJobField,
  soleCandidate,
  takePollLease,
  withdrawClosedApplications,
} from "@northstar/db";
import {
  createAnthropicClient,
  createEmbedClient,
  createLlmGateway,
  type LlmGateway,
  loadLlmBudget,
  loadLlmConfig,
} from "@northstar/llm";
import { sql } from "drizzle-orm";
import {
  AlertSettingError,
  alertPass,
  freshSince,
  loadAlertConfig,
  scoreThenAlert,
} from "./alerts.js";
import { readGreenhouseForm } from "./ats/greenhouse-form.js";
import { dbDiscover } from "./boards/discover-db.js";
import { SEED_DAILY_CAP, seedBoards } from "./boards/seed.js";
import { main } from "./cli.js";
import { parseDiscoverySeed } from "./discover-cli.js";
import { suggestDuplicates } from "./dupes.js";
import { embedAfterScore, embedPass } from "./embed-pass.js";
import { blockedLine, EmbeddingSettingError, embeddingSettings } from "./embed-settings.js";
import { assistFor, hasClaudeKey, jobMatchAssistOn } from "./fit/assist.js";
import { scorePending } from "./fit/run.js";
import { type IngestDeps, ingestText, ingestUrl } from "./ingest.js";
import { jobExtractRoute } from "./job-extract-route.js";
import { checkPass } from "./liveness.js";
import { pollDue } from "./poll.js";
import { dbPollGuard } from "./poll-guard.js";

const DAY_MS = 24 * 60 * 60 * 1000;

// Entry point for `pnpm --filter @northstar/sources jobs …`. The only place in this package that
// reads process.env (DATABASE_URL, and ANTHROPIC_API_KEY only when a page needs the model; from
// .env.app, NS-235).
const { db, close } = connectDb(loadDbConfig(process.env));
// The LLM spend caps, read at startup so a bad value shows at once (NS-176, ADR-0021).
const llmBudget = loadLlmBudget({
  LLM_DAILY_CAP_USD: process.env.LLM_DAILY_CAP_USD,
  LLM_MONTHLY_CAP_USD: process.env.LLM_MONTHLY_CAP_USD,
  LLM_ROUTE_DAILY_CAPS_USD: process.env.LLM_ROUTE_DAILY_CAPS_USD,
});
// Set on `jobs run`'s first wait (waitOrStop below). Declared before main runs: a `let` declared
// later in the module isn't initialized yet while the top-level await is still running.
let stop: AbortController | undefined;
try {
  // Fail before fetching anything if the database isn't reachable.
  await db.execute(sql`select 1`);
  const candidateId = await soleCandidate(db);
  // Built on first use, so a job read through an ATS API or JSON-LD needs no API key.
  let gateway: LlmGateway | undefined;
  const lazyGateway: LlmGateway = {
    call: (route, input) => {
      gateway ??= createLlmGateway({
        client: createAnthropicClient(
          loadLlmConfig({ ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY }),
        ),
        now: () => performance.now(),
        // The route's agent:<route> switch and the anthropic breaker (NS-174), on the same
        // stored switches and breakers board polling uses.
        guard: dbPollGuard(db, candidateId),
        budget: {
          // The LLM spend cap (NS-176, ADR-0021): low routes pause first, fresh ones run longest.
          caps: llmBudget,
          meter: dbSpendMeter(db, () => candidateId),
        },
      });
      return gateway.call(route, input);
    },
  };
  const deps: IngestDeps = {
    resolve: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
    fetch,
    now: () => new Date(),
    gateway: lazyGateway,
    route: jobExtractRoute(),
    store: {
      candidates: () => readDedupeCandidates(db, candidateId),
      save: (input) => saveIngestedJob(db, { candidateId, ...input }),
    },
    // Automatic company discovery (NS-317): boards a saved posting names join the watchlist.
    discover: dbDiscover(
      db,
      () => candidateId,
      () => new Date(),
    ),
  };
  // Fresh-job alerts (NS-163): settings read once, refused by name when bad.
  const alertConfig = loadAlertConfig(
    process.env,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  if (!alertConfig.ok) throw new AlertSettingError(alertConfig.setting);
  const defaults = alertConfig.value;
  const alerts = () => {
    // One clock for the pass: the read's window and every decision use the same now.
    const now = new Date();
    return alertPass(
      {
        // Only jobs that could still alert (NS-199): fresh ones and held ones.
        candidates: () => readAlertCandidates(db, candidateId, freshSince(now)),
        watches: () => listWatches(db, candidateId),
        alert: (input) => recordFreshAlert(db, { ...input, candidateId }),
        hold: (input) => recordAlertHeld(db, { ...input, candidateId }),
        // Paul's stored settings over the ALERT_* defaults, read each pass (NS-199 slice 2).
        settings: () => readAlertSettings(db, candidateId),
      },
      now,
      defaults,
    );
  };
  // One scoring pass over the current preferences and resume import (NS-116), then the alert
  // pass over what it scored (NS-163).
  // The job-match model helps with what the rules left unmatched (NS-191) while Paul's
  // `job_match_assist` is on (read each pass, else JOB_MATCH_ASSIST, else on) and a Claude key is
  // set, through the same gateway as `jobs add` (its switch, breaker and spend cap).
  const scoreOnly = async () =>
    scorePending({
      preferences: () => readPreferences(db, candidateId),
      profile: () => readScoringProfile(db, candidateId),
      jobs: () => readScorableJobs(db, candidateId),
      keys: (preferenceId, profileSourceId) =>
        readScoreKeys(db, { candidateId, preferenceId, profileSourceId }),
      save: (input) => saveFitScore(db, { ...input, candidateId, now: new Date() }),
      assist: assistFor(
        jobMatchAssistOn(await readFeatureSettings(db, candidateId), process.env.JOB_MATCH_ASSIST),
        hasClaudeKey(process.env.ANTHROPIC_API_KEY),
        lazyGateway,
      ),
    });
  // Job embeddings (NS-129 slice 3, ADR-0033): off unless on (Paul's setting in the app since
  // NS-319 slice 5, else JOB_EMBEDDINGS), and then only with a real key and a threshold. Read at
  // startup, so a bad file value shows at once by name; a failed read stops the command, never on.
  const embeddingState = embeddingSettings(process.env, await readFeatureSettings(db, candidateId));
  const embeddings =
    embeddingState.kind === "on"
      ? { apiKey: embeddingState.apiKey, threshold: embeddingState.threshold }
      : null;
  // On in the app but missing the key or threshold: one line, and nothing is sent.
  if (embeddingState.kind === "blocked") console.log(blockedLine(embeddingState.missing));
  // DISCOVERY_SEED (NS-330): on or off, named when anything else.
  const discoverySeed = parseDiscoverySeed(process.env.DISCOVERY_SEED);
  if (discoverySeed === null) throw new AlertSettingError("DISCOVERY_SEED");
  const embedClient =
    embeddings === null
      ? null
      : createEmbedClient({
          apiKey: embeddings.apiKey,
          // The `agent:job-embed` switch and the `openai` breaker, on the stored switches.
          guard: dbPollGuard(db, candidateId),
          // The shared spend cap: embeddings are `low`, the first work held back.
          budget: { caps: llmBudget, meter: dbSpendMeter(db, () => candidateId) },
        });
  const embedAfter = async () => {
    if (embeddings === null || embedClient === null) return;
    const threshold = embeddings.threshold;
    await embedAfterScore(
      () =>
        embedPass({
          jobs: () => readEmbeddableJobs(db, candidateId),
          hashes: (ids) => readEmbeddingHashes(db, candidateId, ids),
          embed: (texts) => embedClient.embed(texts),
          save: async (jobId, textSha256, embedding) => {
            const saved = await saveJobEmbedding(db, { candidateId, jobId, textSha256, embedding });
            return saved.ok ? saved.value.status : "refused";
          },
          suggest: (jobId) => suggestDuplicates(db, candidateId, jobId, { threshold }),
        }),
      (line) => console.log(line),
    );
  };
  // Scoring, then alerts, then (while on) embeddings: neither later step ever fails the score.
  const score = async () => {
    const run = await scoreThenAlert(scoreOnly, alerts, (name) =>
      console.log(`Alerts didn't run (${name}); the next pass retries.`),
    );
    await embedAfter();
    return run;
  };
  process.exitCode = await main({
    argv: process.argv.slice(2),
    print: (line) => console.log(printable(line)),
    now: () => new Date(),
    addUrl: (url) => ingestUrl(deps, url),
    addText: (url, text) => ingestText(deps, url, text),
    // pnpm runs scripts from the package folder; resolve the path from where Paul ran pnpm.
    readText: (path) => readFile(resolve(process.env.INIT_CWD ?? process.cwd(), path), "utf8"),
    list: () => listJobs(db, candidateId),
    set: (jobId, field, value) => setJobField(db, { candidateId, jobId, field, value }),
    alerts: {
      defaults,
      read: () => readAlertSettings(db, candidateId),
      save: (change) => setAlertSettings(db, { candidateId, change }),
    },
    // Finding company boards through Common Crawl's index (NS-330 slice 2), off unless
    // DISCOVERY_SEED=on. Every request goes through the stored switches and breakers.
    discover: {
      enabled: discoverySeed,
      seed: () =>
        seedBoards({
          resolve: deps.resolve,
          fetch,
          guard: dbPollGuard(db, candidateId),
          now: () => new Date(),
          sleep: (ms) => sleep(ms),
          known: () => readKnownBoards(db, candidateId),
          preferences: () => readPreferences(db, candidateId),
          // Crawled boards are ATS boards only (never the HN thread or a feed).
          add: async (b) =>
            b.ats === "hn_hiring" || b.ats === "feed"
              ? "known"
              : discoverBoard(db, {
                  candidateId,
                  board: { ats: b.ats, board: b.board, url: b.url },
                  dailyCap: SEED_DAILY_CAP,
                  via: "crawl",
                  now: new Date(),
                }),
        }),
    },
    // Duplicate suggestions from job embeddings (NS-129 slice 3), for Paul to compare.
    dupes: { list: () => listDuplicateSuggestions(db, candidateId) },
    // A company's own mail domains, entered by Paul (NS-252).
    domains: {
      read: () => readCompanyDomains(db, candidateId),
      save: (companyId, domain, action) =>
        setCompanyDomain(db, { candidateId, companyId, domain, action }),
    },
    // A saved Greenhouse job's form (NS-227), read through the same safe fetcher as `jobs add`.
    form: {
      sources: (jobId) => readJobAtsSources(db, candidateId, jobId),
      readGreenhouse: (t) => readGreenhouseForm(deps, t),
      save: (jobId, questions) =>
        saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions, actor: "user" }),
    },
    // Liveness (NS-173, SRC-010): jobs not tried in a day, at most 50 a pass.
    check: () =>
      checkPass(
        {
          resolve: deps.resolve,
          fetch,
          guard: dbPollGuard(db, candidateId),
          store: {
            due: (now) =>
              readJobsToCheck(db, candidateId, {
                checkedBefore: new Date(now.getTime() - DAY_MS),
                // A closed job is re-checked weekly, so a wrong closure can come back.
                closedCheckedBefore: new Date(now.getTime() - 7 * DAY_MS),
                limit: 50,
              }),
            record: (job, outcome) =>
              recordPostingCheck(db, { candidateId, jobId: job.jobId, ats: job.ats, outcome }),
            withdrawClosed: () => withdrawClosedApplications(db, candidateId),
          },
        },
        new Date(),
      ),
    boards: {
      add: (target, tier) =>
        addWatch(db, {
          candidateId,
          now: new Date(),
          watch: { ats: target.ats, board: target.board, url: target.url, tier },
        }),
      list: () => listWatches(db, candidateId),
      remove: (watchId) => removeWatch(db, { candidateId, watchId, now: new Date() }),
      retry: (watchId) => retryWatch(db, { candidateId, watchId, now: new Date() }),
      poll: () =>
        pollDue(
          {
            resolve: deps.resolve,
            fetch,
            // Each ATS's kill switch and breaker, `source:<ats>` (RES-008, RES-002).
            guard: dbPollGuard(db, candidateId),
            discover: deps.discover,
            store: {
              due: (now) => dueWatches(db, candidateId, now),
              candidates: deps.store.candidates,
              save: deps.store.save,
              record: (w, now, result, next) =>
                savePollResult(db, { candidateId, watchId: w.id, now, result, next }),
              // A found board saves only postings matching Paul (NS-330).
              preferences: () => readPreferences(db, candidateId),
              // One pass at a time across `jobs run` and the worker (NS-356).
              lease: {
                take: (holder) => takePollLease(db, candidateId, holder),
                release: (holder) => releasePollLease(db, candidateId, holder),
              },
            },
          },
          new Date(),
        ),
      wait: (ms) => waitOrStop(ms),
    },
    fit: {
      preferences: () => readPreferences(db, candidateId),
      savePreferences: (values) => savePreferences(db, { candidateId, values, now: new Date() }),
      score,
      recordRescore: (preference, counts) =>
        recordRescore(db, { candidateId, preference, counts, now: new Date() }),
      why: (jobId) => readFitScore(db, { candidateId, jobId }),
      atomTexts: (ids) => readAtomTexts(db, { candidateId, ids }),
    },
  });
} catch (error) {
  // Never let Node print the raw error: a database error's detail can quote a row.
  console.error(
    error instanceof AlertSettingError || error instanceof EmbeddingSettingError
      ? `jobs: the ${error.setting} setting isn't valid; see the example settings file.`
      : `jobs: ${error instanceof Error ? error.name : "an unknown error"}`,
  );
  process.exitCode = 1;
} finally {
  await close();
}

// `jobs run`'s pause between passes. Ctrl-C ends the pause and the loop; the handler is only
// installed once `jobs run` first waits, so Ctrl-C exits every other command as usual.
async function waitOrStop(ms: number): Promise<boolean> {
  if (!stop) {
    const controller = new AbortController();
    process.once("SIGINT", () => controller.abort());
    stop = controller;
  }
  if (stop.signal.aborted) return false;
  try {
    await sleep(ms, undefined, { signal: stop.signal });
    return true;
  } catch {
    return false;
  }
}

// Titles and companies come from web pages (untrusted): drop control, direction and zero-width
// characters so a name can't rewrite or reorder Paul's terminal. Tabs and newlines stay.
function printable(text: string): string {
  return text.replace(
    // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
    /[\u0000-\u0008\u000b-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩﻿]/g,
    "",
  );
}
