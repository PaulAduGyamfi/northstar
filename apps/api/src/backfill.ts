import type { BackfillCounts, BackfillEstimate, BackfillOptions } from "@northstar/funnel";
import { emptyCounts } from "@northstar/funnel";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Read your past job emails" on the metrics page (NS-510, DX-001): `funnel backfill` from the app,
// with Paul's stored read-only Google grant in place of a consent page (ADR-0040; no new scope).
// Paul presses "Check my email" and the run reads Gmail's headers only; then it stops and shows
// what it would do and roughly what it costs. Only his "Start" lets it store, classify or ask the
// model anything, so a check he lets go stores nothing. The run's Gmail token waits in memory
// with it, at most DECISION_TIMEOUT_MS, and is dropped when the run ends. One run at a time, held in this process's
// memory like a resume import (a restart forgets it; whatever it stored is kept, and the next run
// picks up where it stopped). Answers are counts and fixed codes only: never a sender, subject,
// address or body. bin.ts wires the grant, the guard and the gateway; tests fake them.

// What a run needs before it can start, in the order Paul would fix them.
export const READINESS = ["ok", "not_set_up", "no_key", "not_connected", "broken"] as const;
export type Readiness = (typeof READINESS)[number];

// Why a run stopped before it finished. `paused`: Gmail reads or the model are switched off, or a
// breaker or the spend cap held a call back (nothing more went out). `gmail` and `claude`: they
// didn't answer. `access`: the grant couldn't give a token (paused, broken, Google refused).
export const STOPS = ["paused", "gmail", "claude", "access", "failed"] as const;
export type Stop = (typeof STOPS)[number];

export const PHASES = [
  "idle",
  "checking",
  "waiting",
  "running",
  "finished",
  "declined",
  "expired",
  "stopped",
] as const;
export type Phase = (typeof PHASES)[number];

// How long the estimate waits for Paul's click before it lets the run go, unstarted.
export const DECISION_TIMEOUT_MS = 10 * 60 * 1000;
// DX-001: nine months back; the same cap on model calls as the command's default.
const BACK_DAYS = 270;
const MAX_MESSAGES = 500;

export type BackfillPorts = {
  ready: () => Promise<Readiness>;
  // Swaps the grant for a token and runs the backfill with it. "ran" when the run returned;
  // "paused" when Gmail reads are switched off or held back, "access" when no token could be had
  // for another reason (nothing was read either way).
  run: (options: BackfillOptions, counts: BackfillCounts) => Promise<"ran" | "paused" | "access">;
  // One feed line per run that stored anything, as the command records (counts only).
  record: (finished: boolean, counts: BackfillCounts, stop: Stop | null) => Promise<void>;
  // The error's own class decides the stop; never its message.
  stopOf: (error: unknown) => Stop;
  now: () => Date;
};

type State = {
  phase: Phase;
  estimate: BackfillEstimate | null;
  counts: BackfillCounts | null;
  stop: Stop | null;
  decide: ((go: boolean) => void) | null;
};

const Counts = z.object({
  listed: z.number(),
  alreadyKnown: z.number(),
  notJob: z.number(),
  ruleClassified: z.number(),
  modelClassified: z.number(),
  review: z.number(),
  deferred: z.number(),
  modelCalls: z.number(),
  fetched: z.number(),
  fromThreads: z.number(),
  verificationSkipped: z.number(),
  costUsd: z.number().nullable(),
});

export const BackfillView = z.object({
  ready: z.enum(READINESS),
  phase: z.enum(PHASES),
  estimate: z
    .object({
      jobEmails: z.number(),
      byRules: z.number(),
      forModel: z.number(),
      deferred: z.number(),
      estimatedUsd: z.number(),
    })
    .nullable(),
  counts: Counts.nullable(),
  stop: z.enum(STOPS).nullable(),
});
export type BackfillView = z.infer<typeof BackfillView>;

// The one run this process holds. Its methods never throw: a failure becomes a stop code.
export function createBackfillRunner(
  ports: BackfillPorts,
  options: { decisionTimeoutMs?: number } = {},
) {
  const timeoutMs = options.decisionTimeoutMs ?? DECISION_TIMEOUT_MS;
  const state: State = { phase: "idle", estimate: null, counts: null, stop: null, decide: null };
  // The promise of the run under way, so a test can wait for its end.
  let running: Promise<void> | null = null;

  const busy = () =>
    state.phase === "checking" || state.phase === "waiting" || state.phase === "running";

  const check = (): boolean => {
    if (busy()) return false;
    const since = new Date(ports.now().getTime() - BACK_DAYS * 86_400_000);
    const counts = emptyCounts();
    Object.assign(state, { phase: "checking", estimate: null, counts, stop: null, decide: null });
    let approved = false;
    const approve = (estimate: BackfillEstimate) =>
      new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => decide(false, "expired"), timeoutMs);
        const decide = (go: boolean, phase: Phase) => {
          clearTimeout(timer);
          state.decide = null;
          approved = go;
          state.phase = phase;
          resolve(go);
        };
        state.estimate = estimate;
        state.phase = "waiting";
        state.decide = (go) => decide(go, go ? "running" : "declined");
      });
    running = (async () => {
      try {
        const how = await ports.run(
          { since: since.toISOString().slice(0, 10), maxMessages: MAX_MESSAGES, approve },
          counts,
        );
        if (how !== "ran") {
          Object.assign(state, { phase: "stopped", stop: how });
          return;
        }
        // Declined or expired: the phase says so, and nothing was stored, so no feed line. A run
        // with no estimate found no job email to ask about.
        if (!approved && state.estimate !== null) return;
        state.phase = "finished";
        if (counts.listed > 0) await ports.record(true, counts, null).catch(() => undefined);
      } catch (error) {
        const stop = ports.stopOf(error);
        Object.assign(state, { phase: "stopped", stop, decide: null });
        if (counts.listed > 0) await ports.record(false, counts, stop).catch(() => undefined);
      }
    })();
    return true;
  };

  return {
    check,
    // Paul's click on the estimate: true starts the run, false lets it go.
    decide: (go: boolean): boolean => {
      if (state.phase !== "waiting" || state.decide === null) return false;
      state.decide(go);
      return true;
    },
    view: async (): Promise<BackfillView> => ({
      ready: await ports.ready(),
      phase: state.phase,
      estimate: state.estimate,
      counts: state.counts === null ? null : { ...state.counts },
      stop: state.stop,
    }),
    // For tests: the run under way, settled.
    settled: () => running ?? Promise.resolve(),
  };
}

export type BackfillRunner = ReturnType<typeof createBackfillRunner>;

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function backfillEndpoints(runner: BackfillRunner): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/pipeline/backfill",
    auth: "session",
    input: z.object({}),
    output: BackfillView,
    handler: async () => {
      try {
        return { ok: true, body: await runner.view() };
      } catch {
        return unavailable;
      }
    },
  });

  const check = endpoint({
    method: "POST",
    path: "/pipeline/backfill/check",
    auth: "session",
    input: z.object({}),
    output: BackfillView,
    handler: async (_input, { span }) => {
      try {
        const now = await runner.view();
        if (now.ready !== "ok") {
          span.setAttribute("northstar.backfill.refused", now.ready);
          return { ok: false, status: 409, error: now.ready };
        }
        if (!runner.check()) return { ok: false, status: 409, error: "busy" };
        span.setAttribute("northstar.backfill.phase", "checking");
        return { ok: true, body: await runner.view() };
      } catch {
        return unavailable;
      }
    },
  });

  const decide = (path: string, go: boolean) =>
    endpoint({
      method: "POST",
      path,
      auth: "session",
      input: z.object({}),
      output: BackfillView,
      handler: async (_input, { span }) => {
        try {
          if (!runner.decide(go)) return { ok: false, status: 409, error: "not_waiting" };
          span.setAttribute("northstar.backfill.phase", go ? "running" : "declined");
          return { ok: true, body: await runner.view() };
        } catch {
          return unavailable;
        }
      },
    });

  return [
    read,
    check,
    decide("/pipeline/backfill/start", true),
    decide("/pipeline/backfill/cancel", false),
  ];
}
