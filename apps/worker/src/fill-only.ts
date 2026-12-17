import { lookup } from "node:dns/promises";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import {
  connectDb,
  type Db,
  dbSpendMeter,
  isSubsystemOn,
  loadDbConfig,
  putBackInQueue,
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
  removeFromQueue,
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
  type ReadNotes,
  readGenericPage,
} from "@northstar/gateways";
import { createAnthropicClient, createLlmGateway, type LlmGateway } from "@northstar/llm";
import {
  draftableForApplication,
  missingSettingsForApplication,
  prepareGenericPackage,
} from "@northstar/pipeline";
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

// The cause of a stop for Paul's answers (NS-463): the saved answers it waits on, by their keys,
// and how many questions the application page lets him answer for this job, which may include
// ones a saved answer would also cover. Since NS-487 also the required fields the page lists but
// can't offer, by their reason code with a count, so a stop with nothing left to type still says
// what holds it. Fixed keys, codes and counts only; null when there is nothing to name.
export function questionsCause(
  missing: readonly string[],
  toType: number,
  unavailable: readonly string[] = [],
): string | null {
  const parts = [
    ...(missing.length > 0 ? [`missing:${missing.join(",")}`] : []),
    ...(toType > 0 ? [`type:${toType}`] : []),
    ...(unavailable.length > 0 ? [`unavailable:${countCodes(unavailable)}`] : []),
  ];
  return parts.length === 0 ? null : parts.join("; ");
}

// `code=count` pairs in first-seen order. A reason is a fixed code today; anything that isn't one
// prints as `other`, so a future reason can never carry a label or locator into the table.
function countCodes(codes: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const code of codes) {
    const safe = /^[a-z_]{1,32}$/.test(code) ? code : "other";
    counts.set(safe, (counts.get(safe) ?? 0) + 1);
  }
  return [...counts].map(([code, n]) => `${code}=${n}`).join(",");
}

// What the cause column says when its own reads failed (NS-487): never a blank that looks like
// "nothing to name". The error's class follows it.
export const CAUSE_READ_FAILED = "read_failed";

// The cause of a stop for Paul from the application page's two reads: the saved answers missing
// and the questions it lists (some it can't offer, with their reason). A read that throws is
// `read_failed:<error class>`, never a blank cause.
export async function stopCause(
  read: () => Promise<
    [readonly { field: string }[], readonly { unavailableReason?: string | undefined }[]]
  >,
): Promise<string | null> {
  try {
    const [missing, onPage] = await read();
    return questionsCause(
      missing.map((m) => m.field),
      onPage.filter((q) => q.unavailableReason === undefined).length,
      onPage.flatMap((q) => (q.unavailableReason === undefined ? [] : [q.unavailableReason])),
    );
  } catch (error) {
    // The error's class only (errorName, as the table's threw:<step> rows), never its message.
    return `${CAUSE_READ_FAILED}:${errorName(error)}`;
  }
}

// A general filler stop whose page read wasn't a form, with the read's reason as its cause
// (NS-461). Only for `not_a_form`, and only a fixed code `readGenericPage` checked.
export function readStop(
  prepared: { kind: string; reasons?: Record<string, unknown> },
  notes: ReadNotes,
): Stop | null {
  if (prepared.kind !== "needs_human" || prepared.reasons === undefined) return null;
  if (!("not_a_form" in prepared.reasons) || notes.why === undefined) return null;
  return { ok: false, reasons: Object.keys(prepared.reasons), cause: notes.why };
}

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
  // Saved and queued: the job's one application, and whether this run created it.
  job: (
    url: string,
  ) => Promise<
    { ok: true; applicationId: string; created: boolean } | (Stop & { stage: "save" | "queue" })
  >;
  // The newest round's package is filed (or was already).
  prepare: (applicationId: string) => Promise<{ ok: true } | Stop>;
  fill: (applicationId: string) => Promise<FillResult | Stop>;
  keepScreenshot: (n: number, png: Uint8Array) => Promise<string | null>;
  // Takes an application this run created back out of the queue (removeFromQueue): its waiting
  // request closes, and nothing finishes or sends it later. Paul's "Put it back" undoes it.
  release: (applicationId: string) => Promise<boolean>;
};

export type FillOnlyRun =
  | { kind: "refused"; reason: "saved_application_rule" }
  | {
      kind: "done";
      rows: FillOnlyRow[];
      // The profile rule was already paused when the run started (an earlier run stopped early,
      // or Paul paused it): it stays paused.
      pausedBefore: boolean;
      // false: the rule stays paused, because putting it back failed or an application this run
      // created is still in the queue, where a rule could approve it.
      restored: boolean;
    };

export async function runFillOnly(urls: string[], ports: FillOnlyRunPorts): Promise<FillOnlyRun> {
  if (await ports.savedApplicationRule())
    return { kind: "refused", reason: "saved_application_rule" };
  const wasOn = await ports.profileSendOn();
  if (wasOn && !(await ports.setProfileSend(false))) throw new Error("ProfileRuleNotPaused");
  const rows: FillOnlyRow[] = [];
  let restored = wasOn;
  let leftInQueue = false;
  try {
    for (const [i, url] of urls.entries()) {
      const done = await oneJob(i + 1, url, ports);
      rows.push(done.row);
      if (done.leftInQueue) leftInQueue = true;
    }
  } finally {
    // Never resume the rule over an application this run left queued: the worker would prepare
    // it, the rule could approve it, and it would be sent.
    if (wasOn) {
      restored = !leftInQueue && (await ports.setProfileSend(true).catch(() => false));
    }
  }
  return { kind: "done", rows, pausedBefore: !wasOn, restored: wasOn ? restored : false };
}

async function oneJob(
  n: number,
  url: string,
  ports: FillOnlyRunPorts,
): Promise<{ row: FillOnlyRow; leftInQueue: boolean }> {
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
  let created: string | null = null;
  let result: FillOnlyRow;
  try {
    result = await walk();
  } catch (error) {
    // One job's failure never stops the rest; only its class and the step it threw in, never a
    // message (it can quote SQL parameters or a URL).
    const step = error instanceof StepFailed ? `:${error.step}` : "";
    result = row(stage, [`threw${step}`], { cause: errorName(error) });
  }
  // Whatever happened, an application this run created leaves the queue before the next job.
  if (created === null) return { row: result, leftInQueue: false };
  const released = await ports.release(created).catch(() => false);
  return released
    ? { row: result, leftInQueue: false }
    : { row: { ...result, reasons: [...result.reasons, "left_in_queue"] }, leftInQueue: true };

  async function walk(): Promise<FillOnlyRow> {
    const job = await ports.job(url);
    if (!job.ok) return row(job.stage, job.reasons);
    if (job.created) created = job.applicationId;
    stage = "prepare";
    const prepared = await ports.prepare(job.applicationId);
    if (!prepared.ok) return row("prepare", prepared.reasons, { cause: prepared.cause ?? null });
    stage = "fill";
    const filled = await ports.fill(job.applicationId);
    if ("ok" in filled) return row("fill", filled.reasons, { cause: filled.cause ?? null });
    const screenshot = filled.png === null ? null : await ports.keepScreenshot(n, filled.png);
    return filled.kind === "filled"
      ? row("filled", [], { steps: filled.steps, screenshot })
      : row("fill", filled.reasons, { steps: filled.steps, cause: filled.cause, screenshot });
  }
}

// A thrown error tagged with the sub-step it came from (tailor, form, bank, package, read), so the
// table says where a job's preparation broke. It keeps the original error's class as its name.
export class StepFailed extends Error {
  constructor(
    readonly step: string,
    readonly original: unknown,
  ) {
    super(`step ${step} failed`);
    this.name = original instanceof Error ? original.name : "Error";
  }
}

export async function atStep<T>(step: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw error instanceof StepFailed ? error : new StepFailed(step, error);
  }
}

// An error's class, plus, for a browser call that timed out or failed, the call's name
// ("page.goto"): Playwright starts its messages with it. Only that prefix, and only when it is a
// plain dotted name, so no URL, value or selector from the message reaches the table.
export function errorName(error: unknown): string {
  const inner = error instanceof StepFailed ? error.original : error;
  if (!(inner instanceof Error)) return "Error";
  const call = /^([a-z][A-Za-z]*\.[a-z][A-Za-z]*): /.exec(inner.message)?.[1];
  return call === undefined ? inner.name : `${inner.name}:${call}`;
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

// The trace closes a fill-only run's submit step as done, since nothing failed; the table says
// what happened instead: the press was reached and not made.
export function notPressed(
  steps: { step: string; outcome: string }[],
): { step: string; outcome: string }[] {
  return steps.map((s, i) =>
    i === steps.length - 1 && s.step === "submit" ? { step: "submit", outcome: "not_pressed" } : s,
  );
}

function fillResult(outcome: FillOnlyOutcome): FillResult {
  if (outcome.outcome === "filled") {
    return {
      kind: "filled",
      steps: stepsText(notPressed(outcome.filled.steps)),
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
      if (queued.ok) {
        return {
          ok: true,
          applicationId: queued.value.applicationId,
          created: !queued.value.replayed,
        };
      }
      if (queued.error.kind === "AlreadyApplied" && queued.error.open) {
        return { ok: true, applicationId: queued.error.applicationId, created: false };
      }
      // An earlier fill-only run (or Paul) took it out of the queue: Paul's own "Put it back",
      // which only works on his removal, then this run takes it out again at the end.
      if (queued.error.kind === "AlreadyApplied") {
        const back = await putBackInQueue(db, candidateId, queued.error.applicationId);
        if (back.ok) {
          return { ok: true, applicationId: queued.error.applicationId, created: true };
        }
        return { ok: false, stage: "queue", reasons: [`AlreadyApplied:${back.error.kind}`] };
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
      await atStep("tailor", () => steps.tailorResume(ids(applicationId)));
      await atStep("form", () => steps.readJobForm(ids(applicationId)));
      await atStep("bank", () => pipeline.bankAnswers(candidateId));
      let prepared = await atStep("package", () => pipeline.prepare(candidateId, applicationId));
      if (prepared.kind === "generic") {
        const ports = browser();
        if (ports === null) return { ok: false, reasons: ["no_browser"] };
        // Why the page read wasn't a form (NS-461): a fixed code the table prints as the cause.
        const notes: ReadNotes = {};
        prepared = await atStep("read", () =>
          prepareGenericPackage(db, ids(applicationId), (applyUrl) =>
            readGenericPage(
              dbPorts(db, ports, config.applyLimits),
              { candidateId, applyUrl },
              notes,
            ),
          ),
        );
        const stop = readStop(prepared, notes);
        if (stop !== null) return stop;
      }
      if (prepared.kind === "filed") return { ok: true };
      if (prepared.kind === "needs_human") {
        // What the stop waits on (NS-463): saved answers by key, and how many questions the
        // application page lets Paul answer for this job (a saved answer may cover some of those
        // too), and the required fields it lists but can't offer, by reason code (NS-487). Read
        // as the application page reads them. A failed read says so.
        const id = ids(applicationId);
        const cause = await stopCause(() =>
          Promise.all([
            missingSettingsForApplication(db, id),
            draftableForApplication(db, id, { manual: true }),
          ]),
        );
        return {
          ok: false,
          reasons: Object.keys(prepared.reasons),
          ...(cause === null ? {} : { cause }),
        };
      }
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
    release: async (applicationId) => (await removeFromQueue(db, candidateId, applicationId)).ok,
    keepScreenshot: async (n, png) => {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      // mkdir sets the mode only on folders it makes: the run's own folder is always new.
      await chmod(folder, 0o700);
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
    // Ctrl-C would skip the run's own clean-up: leave the rule paused (the safe side) and say so.
    const onInterrupt = () => {
      console.error(
        "Stopped. The “Your profile only” rule stays paused, and jobs this run queued may still be in Applications → Queue: remove them there, then resume the rule on the Status page.",
      );
      process.exit(130);
    };
    process.once("SIGINT", onInterrupt);
    const result = await runFillOnly(urls, fillOnlyPorts(db, candidateId, config, folder));
    process.off("SIGINT", onInterrupt);
    if (result.kind === "refused") {
      console.error(
        "Fill-only won't run while you have a saved rule that sends applications by itself: it could send a package this run files. Turn it off in Account → Sending without asking, then run this again.",
      );
      return 1;
    }
    console.log(renderTable(result.rows));
    console.log(
      "\nNothing was pressed. Each job this run queued was taken back out of the queue as your own removal. Applications → Put it back prepares it again, and it then waits for your own approval in To approve: no rule sends a job you removed. A job that already had an application keeps it.",
    );
    if (result.rows.some((r) => r.reasons.includes("left_in_queue"))) {
      console.error(
        "A job marked left_in_queue is still queued, so the “Your profile only” rule stays paused. Remove it in Applications → Queue first, then resume the rule on the Status page.",
      );
      return 1;
    }
    if (result.pausedBefore) {
      console.error(
        "The “Your profile only” rule was already paused, so it stays paused. Resume it on the Status page when you want it.",
      );
      return 0;
    }
    if (!result.restored) {
      console.error("Couldn't resume the “Your profile only” rule. Resume it on the Status page.");
      return 1;
    }
    return 0;
  } finally {
    await close();
  }
}
