import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import {
  connectDb,
  loadDbConfig,
  readFeatureSettings,
  recordLoopPass,
  recordWorkerHeartbeat,
  soleCandidate,
} from "@northstar/db";
import { Client, Connection } from "@temporalio/client";
import { NativeConnection, Worker } from "@temporalio/worker";
import { type BrowserPoolState, browserPool } from "./browser-pool.js";
import { ensureLoops, loopsNotStarted, temporalPort } from "./client.js";
import { loadWorkerConfig } from "./config.js";
import { applyBrowserOn } from "./features.js";
import { browserReadiness, startHeartbeats } from "./heartbeat.js";
import { workerOptions } from "./pools.js";
import { APPLY_BROWSER_QUEUE, PIPELINE_QUEUE } from "./queues.js";
import { runPools, stopPools } from "./run-pools.js";
import { installTemporalLog } from "./temporal-log.js";
import { workerActivities } from "./wiring.js";

// The worker process (NS-225, ADR-0001): connects to Temporal and runs one Worker per domain
// queue (RES-001). `pipeline` runs the workflows and the database activities; `apply-browser`
// runs the Apply Gateway's submit activity, only while sending applications is on: Paul's
// setting in the app, else WORKER_APPLY_BROWSER, read every 30 s (browser-pool.ts, NS-319 slice 2). A thin shell:
// the settings (config.ts), the bound activities (wiring.ts), the pool limits (pools.ts) and
// running and stopping the pools together (run-pools.ts) are tested without a server. Temporal's
// Worker stops cleanly on SIGINT and SIGTERM.

// The workflow bundle's entry: the worker bundles it for Temporal's sandbox at start.
const WORKFLOWS = fileURLToPath(new URL("./workflows/index.js", import.meta.url));

export async function main(env: Record<string, string | undefined>): Promise<void> {
  const config = loadWorkerConfig(env);
  // A wrong Chromium path would otherwise surface only per submission, after its claim, as a
  // needs_human item each time: fail at start instead.
  // Checked whenever one is named, since Paul may turn sending on in the app at any time.
  if (config.chromiumPath !== null) {
    await access(config.chromiumPath, constants.X_OK).catch(() => {
      throw new Error("WORKER_CHROMIUM_PATH: not an executable file");
    });
  }
  const { db, close } = connectDb(loadDbConfig(env));
  try {
    const activities = workerActivities(db, config);
    // Single tenant for now (Q-02): the one candidate, which soleCandidate creates on an empty
    // database, as the CLIs do.
    const candidateId = await soleCandidate(db);
    // The stale-claim sweep (NS-225 slice 2) and the package decision relay (NS-213 slice 2) run
    // whenever the worker does: each started once, kept when already running.
    const clientConnection = await Connection.connect({ address: config.temporalAddress });
    try {
      const port = temporalPort(
        new Client({ connection: clientConnection, namespace: config.temporalNamespace }),
      );
      // The sweep and relay always; the notifier, the starter and the board poll per setting.
      await ensureLoops(port, config, [candidateId]);
      // A loop these settings leave unstarted reads "Off" on Status, not "Never yet". Best effort:
      // a failed record is logged by class and never stops the worker.
      for (const loop of loopsNotStarted(config)) {
        await recordLoopPass(db, candidateId, loop, "off").catch((error: unknown) => {
          const errorClass = error instanceof Error ? error.constructor.name : "unknown";
          console.error(
            JSON.stringify({ level: "warn", msg: "loop state not recorded", loop, errorClass }),
          );
        });
      }
    } finally {
      // A close error never hides a start's own failure.
      await clientConnection.close().catch(() => {});
    }
    // Not sooner: from here Temporal's runtime handles Ctrl-C, and nothing before this uses it.
    installTemporalLog();
    const connection = await NativeConnection.connect({ address: config.temporalAddress });
    // Each Worker holds the connection until it has run and stopped, so the connection closes
    // only after every pool is down; a close error never hides the pools' own failure.
    try {
      const shared = { connection, namespace: config.temporalNamespace };
      const workers: Worker[] = [];
      try {
        workers.push(
          await Worker.create({
            ...shared,
            ...workerOptions(PIPELINE_QUEUE, config.pools),
            workflowsPath: WORKFLOWS,
            activities: activities.pipeline,
          }),
        );
      } catch (error) {
        // A later pool couldn't be created: let the ones already made go before closing.
        await stopPools(workers);
        throw error;
      }
      // The browser pool follows the setting in effect: created while sending is on, shut down
      // (a submission under way finishes its steps: see browser-pool.ts) while it is off. Every submission still
      // needs the Gate's approval, and `auto_apply` still stops one at its next step.
      const browserActivities = activities.applyBrowser;
      // The pool's newest state, for the readiness its beat carries (NS-360 slice 2).
      let poolState: BrowserPoolState | null = null;
      const browser = browserPool({
        setting: async () =>
          applyBrowserOn(await readFeatureSettings(db, candidateId), config.featureEnv),
        create:
          browserActivities === null
            ? null
            : () =>
                Worker.create({
                  ...shared,
                  ...workerOptions(APPLY_BROWSER_QUEUE, config.pools),
                  activities: browserActivities,
                }),
        repeat: (fn, ms) => setInterval(fn, ms),
        cancel: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
        // One line per change, with no setting values.
        onState: (state) => {
          poolState = state;
          console.log(JSON.stringify({ msg: "apply-browser pool", state }));
        },
        onError: (errorClass) =>
          console.error(
            JSON.stringify({ level: "warn", msg: "apply-browser pool check failed", errorClass }),
          ),
      });
      // One line, with no setting values: which pools run.
      console.log(
        JSON.stringify({
          msg: "worker started",
          queues: workers.map((w) => w.options.taskQueue),
          // Whether a Chromium is named; whether the pool runs follows the setting (logged above).
          applyBrowserReady: browserActivities !== null,
          // The settings file's value only (unset is on since NS-398): Paul's setting in the app
          // wins on each pass (NS-319).
          jobPipelineEnv: config.featureEnv.job_pipeline !== "off",
          boardPollEnv: config.featureEnv.board_poll !== "off",
        }),
      );
      // A bad ALERT_* default no longer stops the worker (NS-351): the poll runs without alerts.
      // Said as a warning, so `pnpm start` shows it ("check the setting ALERT_…"), name only.
      if (config.boardPoll.alertProblem !== null) {
        console.error(
          JSON.stringify({
            level: "warn",
            msg: "fresh-job alerts are off",
            reason: config.boardPoll.alertProblem,
          }),
        );
      }
      // A bad PREP_* setting never stops the worker (NS-355 slice 2): prep isn't planned until it
      // is fixed. Named as a warning, the setting's name only.
      if (config.prep?.problem) {
        console.error(
          JSON.stringify({
            level: "warn",
            msg: "interview prep planning is off",
            reason: config.prep.problem,
          }),
        );
      }
      // Health shows each pool from these beats (NS-225 slice 3): the browser pool too while it is
      // off, as "turned off", so an earlier run's beat never reads as a pool that died.
      const startedAt = new Date();
      const heartbeats = startHeartbeats(
        () => [
          { queue: PIPELINE_QUEUE, enabled: true, startedAt },
          {
            queue: APPLY_BROWSER_QUEUE,
            enabled: browser.running(),
            startedAt,
            readiness: browserReadiness(poolState, config.chromiumPath),
          },
        ],
        {
          record: (beat) => recordWorkerHeartbeat(db, candidateId, beat),
          every: (fn, ms) => setInterval(fn, ms),
          cancel: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
          onError: (errorClass) =>
            console.error(JSON.stringify({ level: "warn", msg: "heartbeat failed", errorClass })),
        },
      );
      // Runs until a signal stops them. One failing stops the others and its error ends the
      // process, so a pool is never silently down while another runs. While the others shut
      // down the beats go on for a moment: Health reads a pool's process, not its poller.
      try {
        await runPools([...workers, browser]);
      } finally {
        heartbeats.stop();
      }
    } finally {
      await connection.close().catch(() => {});
    }
  } finally {
    await close();
  }
}
