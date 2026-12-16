import { lookup } from "node:dns/promises";
import { mkdir, writeFile } from "node:fs/promises";
import {
  connectDb,
  type Db,
  dbSpendMeter,
  isSubsystemOn,
  loadDbConfig,
  queueJobForUser,
  readApprovalPolicies,
  readDedupeCandidates,
  readPipelineState,
  readPreferences,
  readRoundPackage,
  readScorableJobs,
  readScoreKeys,
  readScoringProfile,
  readStoredFile,
  recordJobAddedByUser,
  saveFitScore,
  saveIngestedJob,
  setKillSwitch,
  soleCandidate,
} from "@northstar/db";
import { type CandidateId, isPackageRule, PROFILE_SEND_SWITCH } from "@northstar/domain";
import {
  dbPorts,
  type FillOnlyOutcome,
  fillOnlyApplication,
  launchFormDriver,
  launchGenericDriver,
  readGenericPage,
} from "@northstar/gateways";
import { createAnthropicClient, createLlmGateway, type LlmGateway } from "@northstar/llm";
import { prepareGenericPackage } from "@northstar/pipeline";
import { dbPollGuard, ingestUrl, jobExtractRoute, scorePending } from "@northstar/sources";
import { createPipelineActivities } from "./activities/pipeline.js";
import { loadWorkerConfig } from "./config.js";
import { browserPorts, caresResolve, genericAddressChecks, pipelinePorts } from "./wiring.js";

// Fill-only runs (NS-459): `pnpm --filter @northstar/worker fill-only <job-url…>`. For each link
// it takes the normal path (save the job, queue it, tailor, read the form, prepare and file the
// package, open the form and fill every field) and stops before the final press, through the
// Apply Gateway's `fillOnlyApplication`, which is never handed a press that can act. It prints one
// row per job: where it stopped, the reason codes and the browser steps, never a value.
//
// Filing a package is real: it waits in To approve like any other. So a run must never let a rule
// approve it, which would let the worker send it. It refuses while Paul has a saved application
// rule, and pauses the built-in "Your profile only" rule (`agent:profile-send`) for the run,
// putting it back afterwards. A package Paul later approves himself goes out: turn them down.

export const FILL_ONLY_STAGES = ["save", "queue", "prepare", "fill", "filled"] as const;
export type FillOnlyStage = (typeof FILL_ONLY_STAGES)[number];

export type FillOnlyRow = {
  n: number;
  site: string;
  stage: FillOnlyStage;
  // Reason codes only (a refusal's kind, a needs-human code, a stop's codes).
  reasons: string[];
  // The browser's steps, as `open:done fill:failed`.
  steps: string;
  // A driver error's cause (our own fixed text, else an error's class).
  cause: string | null;
  screenshot: string | null;
};

type Stop = { ok: false; reasons: string[]; cause?: string };

export type FillResult =
  | { kind: "filled"; steps: string; png: Uint8Array | null }
  | {
      kind: "stopped";
      reasons: string[];
      steps: string;
      cause: string | null;
      png: Uint8Array | null;
    };

export type FillOnlyRunPorts = {
  savedApplicationRule: () => Promise<boolean>;
  profileSendOn: () => Promise<boolean>;
  setProfileSend: (on: boolean) => Promise<boolean>;
  // Saved and queued: the job's one application.
  job: (
    url: string,
  ) => Promise<{ ok: true; applicationId: string } | (Stop & { stage: "save" | "queue" })>;
  // The newest round's package is filed (or was already).
  prepare: (applicationId: string) => Promise<{ ok: true } | Stop>;
  fill: (applicationId: string) => Promise<FillResult | Stop>;
  keepScreenshot: (n: number, png: Uint8Array) => Promise<string | null>;
};

export type FillOnlyRun =
  | { kind: "refused"; reason: "saved_application_rule" }
  | { kind: "done"; rows: FillOnlyRow[]; restored: boolean };

export async function runFillOnly(urls: string[], ports: FillOnlyRunPorts): Promise<FillOnlyRun> {
  if (await ports.savedApplicationRule())
    return { kind: "refused", reason: "saved_application_rule" };
  const wasOn = await ports.profileSendOn();
  if (wasOn && !(await ports.setProfileSend(false))) throw new Error("ProfileRuleNotPaused");
  const rows: FillOnlyRow[] = [];
  let restored = true;
  try {
    for (const [i, url] of urls.entries()) rows.push(await oneJob(i + 1, url, ports));
  } finally {
    if (wasOn) restored = await ports.setProfileSend(true).catch(() => false);
  }
  return { kind: "done", rows, restored };
}

async function oneJob(n: number, url: string, ports: FillOnlyRunPorts): Promise<FillOnlyRow> {
  const row = (stage: FillOnlyStage, reasons: string[], extra: Partial<FillOnlyRow> = {}) => ({
    n,
    site: siteKind(url),
    stage,
    reasons,
    steps: "",
    cause: null,
    screenshot: null,
    ...extra,
  });
  let stage: FillOnlyStage = "save";
  try {
    const job = await ports.job(url);
    if (!job.ok) return row(job.stage, job.reasons);
    stage = "prepare";
    const prepared = await ports.prepare(job.applicationId);
    if (!prepared.ok) return row("prepare", prepared.reasons);
    stage = "fill";
    const filled = await ports.fill(job.applicationId);
    if ("ok" in filled) return row("fill", filled.reasons, { cause: filled.cause ?? null });
    const screenshot = filled.png === null ? null : await ports.keepScreenshot(n, filled.png);
    return filled.kind === "filled"
      ? row("filled", [], { steps: filled.steps, screenshot })
      : row("fill", filled.reasons, { steps: filled.steps, cause: filled.cause, screenshot });
  } catch (error) {
    // One job's failure never stops the rest; only its class, never a message (it can quote SQL
    // parameters or a URL).
    return row(stage, ["threw"], { cause: error instanceof Error ? error.name : "Error" });
  }
}

// The kind of site a link is on, by its host alone (the table's first column).
export function siteKind(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return "bad_link";
  }
  const on = (suffix: string) => host === suffix || host.endsWith(`.${suffix}`);
  if (host === "job-boards.greenhouse.io") return "greenhouse_current";
  if (on("greenhouse.io")) return "greenhouse";
  if (on("ashbyhq.com")) return "ashby";
  if (on("lever.co")) return "lever";
  if (on("smartrecruiters.com")) return "smartrecruiters";
  if (on("myworkdayjobs.com")) return "workday";
  if (on("workable.com")) return "workable";
  if (on("oraclecloud.com")) return "oracle";
  if (on("google.com")) return "google";
  return "career_site";
}

export function stepsText(steps: { step: string; outcome: string }[]): string {
  return steps.map((s) => `${s.step}:${s.outcome}`).join(" ");
}

export function renderTable(rows: FillOnlyRow[]): string {
  const head = ["#", "site", "stopped at", "reasons", "browser steps", "cause", "screenshot"];
  const body = rows.map((r) => [
    String(r.n),
    r.site,
    r.stage === "filled" ? "filled, not pressed" : r.stage,
    r.reasons.join(",") || "-",
    r.steps || "-",
    r.cause ?? "-",
    r.screenshot ?? "-",
  ]);
  const widths = head.map((h, i) => Math.max(h.length, ...body.map((b) => (b[i] ?? "").length)));
  const line = (cells: string[]) => cells.map((c, i) => c.padEnd(widths[i] ?? 0)).join(" | ");
  return [line(head), widths.map((w) => "-".repeat(w)).join("-|-"), ...body.map(line)].join("\n");
}

function fillResult(outcome: FillOnlyOutcome): FillResult {
  if (outcome.outcome === "filled") {
    return {
      kind: "filled",
      steps: stepsText(outcome.filled.steps),
      png: outcome.filled.screenshotPng,
    };
  }
  return {
    kind: "stopped",
    reasons: [outcome.reason, ...(outcome.missing ?? []).map((m) => `missing:${m}`)],
    steps: stepsText(outcome.diagnostic.trace.steps),
    cause: outcome.cause ?? null,
    png: outcome.diagnostic.screenshotPng,
  };
}

// The real ports: the worker's own wiring for this machine's database and browser.
export function fillOnlyPorts(
  db: Db,
  candidateId: CandidateId,
  config: ReturnType<typeof loadWorkerConfig>,
  folder: string,
): FillOnlyRunPorts {
  const fetchDeps = {
    resolve: async (host: string) => (await lookup(host, { all: true })).map((a) => a.address),
    fetch,
  };
  const llm = config.draftingLlm;
  // A page with no structure needs the job-extract model; without a Claude key such a link stops.
  const gateway: LlmGateway =
    llm === null
      ? {
          call: async () => {
            throw new Error("NoClaudeKey");
          },
        }
      : createLlmGateway({
          client: createAnthropicClient(llm.llm),
          now: () => performance.now(),
          guard: dbPollGuard(db, candidateId),
          budget: { caps: llm.budget, meter: dbSpendMeter(db, () => candidateId) },
        });
  const pipeline = pipelinePorts(
    db,
    // Fill-only starts no submission run.
    () => {
      throw new Error("NoTemporalInFillOnly");
    },
    fetchDeps,
    llm,
    config.featureEnv,
    // No rewording: pausing the profile rule would otherwise turn it on (NS-422), and a reworded
    // resume would need Paul's own approval anyway.
    { reword: () => undefined },
    config.chromiumPath,
  );
  const steps = createPipelineActivities(pipeline);
  const ids = (applicationId: string) => ({ candidateId, applicationId });
  const browser = () => {
    if (config.chromiumPath === null) return null;
    return browserPorts(candidateId, config.chromiumPath, {
      readFile: (c, sha256) => readStoredFile(db, c, sha256),
      launch: launchFormDriver,
      launchGeneric: launchGenericDriver,
      checks: genericAddressChecks(caresResolve),
    });
  };
  return {
    savedApplicationRule: async () =>
      (await readApprovalPolicies(db, candidateId)).some(isPackageRule),
    profileSendOn: () => isSubsystemOn(db, candidateId, PROFILE_SEND_SWITCH),
    setProfileSend: async (enabled) =>
      (
        await setKillSwitch(db, {
          candidateId,
          subsystem: PROFILE_SEND_SWITCH,
          enabled,
          actor: "user",
          reason: enabled ? "Fill-only run finished" : "Paused during a fill-only run",
        })
      ).ok,
    job: async (url) => {
      const saved = await ingestUrl(
        {
          ...fetchDeps,
          now: () => new Date(),
          gateway,
          route: jobExtractRoute(),
          store: {
            candidates: () => readDedupeCandidates(db, candidateId),
            save: (input) => saveIngestedJob(db, { candidateId, ...input }),
          },
        },
        url,
      );
      if (!("jobId" in saved)) {
        return {
          ok: false,
          stage: "save",
          reasons: [
            saved.status === "refused" || saved.status === "failed"
              ? `${saved.status}:${saved.reason}`
              : saved.status,
          ],
        };
      }
      await recordJobAddedByUser(db, { candidateId, jobId: saved.jobId });
      await scorePending({
        preferences: () => readPreferences(db, candidateId),
        profile: () => readScoringProfile(db, candidateId),
        jobs: () => readScorableJobs(db, candidateId, saved.jobId),
        keys: (preferenceId, profileSourceId) =>
          readScoreKeys(db, { candidateId, preferenceId, profileSourceId, jobId: saved.jobId }),
        save: (input) => saveFitScore(db, { ...input, candidateId, now: new Date() }),
      });
      const queued = await queueJobForUser(db, candidateId, saved.jobId);
      if (queued.ok) return { ok: true, applicationId: queued.value.applicationId };
      if (queued.error.kind === "AlreadyApplied" && queued.error.open) {
        return { ok: true, applicationId: queued.error.applicationId };
      }
      return { ok: false, stage: "queue", reasons: [queued.error.kind] };
    },
    prepare: async (applicationId) => {
      const state = await readPipelineState(db, candidateId, applicationId);
      if (state === null) return { ok: false, reasons: ["not_found"] };
      if (state.status === "awaiting_approval") {
        return state.packageSha256 === null
          ? { ok: false, reasons: ["stored_package_missing"] }
          : { ok: true };
      }
      if (state.status !== "queued" && state.status !== "package_ready") {
        return { ok: false, reasons: [`status:${state.status}`] };
      }
      await steps.tailorResume(ids(applicationId));
      await steps.readJobForm(ids(applicationId));
      await pipeline.bankAnswers(candidateId);
      let prepared = await pipeline.prepare(candidateId, applicationId);
      if (prepared.kind === "generic") {
        const ports = browser();
        if (ports === null) return { ok: false, reasons: ["no_browser"] };
        prepared = await prepareGenericPackage(db, ids(applicationId), (applyUrl) =>
          readGenericPage(dbPorts(db, ports, config.applyLimits), { candidateId, applyUrl }),
        );
      }
      if (prepared.kind === "filed") return { ok: true };
      if (prepared.kind === "needs_human")
        return { ok: false, reasons: Object.keys(prepared.reasons) };
      return {
        ok: false,
        reasons: [`${prepared.kind}${"reason" in prepared ? `:${prepared.reason}` : ""}`],
      };
    },
    fill: async (applicationId) => {
      const round = await readRoundPackage(db, candidateId, applicationId);
      if (round === null) return { ok: false, reasons: ["no_stored_package"] };
      const ports = browser();
      if (ports === null) return { ok: false, reasons: ["no_browser"] };
      const filled = await fillOnlyApplication(dbPorts(db, ports, config.applyLimits), {
        candidateId,
        package: round.package,
      });
      return filled.ok ? fillResult(filled.value) : { ok: false, reasons: [filled.error.kind] };
    },
    keepScreenshot: async (n, png) => {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const path = `${folder}/${n}.png`;
      await writeFile(path, png, { mode: 0o600 });
      return path;
    },
  };
}

// The command: one run over the links given, its table printed, screenshots kept in the
// gitignored `private/fill-only/<run>/` (they show Paul's typed details).
export async function fillOnly(
  urls: string[],
  env: Record<string, string | undefined>,
  root: URL,
): Promise<number> {
  if (urls.length === 0) {
    console.error(
      "Give one or more job links: pnpm --filter @northstar/worker fill-only <job-url…>",
    );
    return 1;
  }
  const config = loadWorkerConfig(env);
  const { db, close } = connectDb(loadDbConfig(env));
  try {
    const candidateId = await soleCandidate(db);
    const run = new Date().toISOString().replace(/[:.]/g, "-");
    const folder = new URL(`private/fill-only/${run}`, root).pathname;
    const result = await runFillOnly(urls, fillOnlyPorts(db, candidateId, config, folder));
    if (result.kind === "refused") {
      console.error(
        "Fill-only won't run while you have a saved rule that sends applications by itself: it could send a package this run files. Turn it off in Account → Sending without asking, then run this again.",
      );
      return 1;
    }
    console.log(renderTable(result.rows));
    console.log(
      "\nNothing was pressed. Each filed package waits in To approve: turn them down there, or approving one sends it.",
    );
    if (!result.restored) {
      console.error(
        "Couldn't turn the “Your profile only” rule back on. Resume it on the Status page.",
      );
      return 1;
    }
    return 0;
  } finally {
    await close();
  }
}
