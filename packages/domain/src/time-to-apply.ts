import type { ApplicationStatus } from "./application-status.js";
import { MIN_SAMPLE } from "./pipeline-metrics.js";
import { nearestRank } from "./submission-latency.js";

// The time-to-apply chain (NS-568, SRC-014): when a job was posted, found, its package ready,
// approved and sent, and how long each stage took. The approval delay (ready → approved) is its
// own view, so Paul can see when the wait for his tap is the bottleneck. Plain code, no I/O.
// Times, codes and counts only: never an id, name or URL.

// The days the metrics page looks back over: applications created in this window.
export const TIME_TO_APPLY_WINDOW_DAYS = 30;

// Who approved: Paul's own tap, or a rule (his saved rule or the built-in "Your profile only").
export const APPROVERS = ["paul", "rule"] as const;
export type Approver = (typeof APPROVERS)[number];

export type ChainInput = {
  // The job's posting time from its board, or null when the board gave none.
  postedAt: Date | null;
  // When Northstar first saw the job.
  detectedAt: Date;
  // The application's `package_ready` and `submitted` moves, oldest first. Others are ignored.
  moves: { to: ApplicationStatus; at: Date }[];
  // Approvals of its package requests that were not undone, oldest first, by when decided.
  approvals: { at: Date; by: Approver }[];
};

export type ApplyChain = {
  postedAt: Date | null;
  detectedAt: Date;
  packageReadyAt: Date | null;
  approvedAt: Date | null;
  approvedBy: Approver | null;
  submittedAt: Date | null;
};

export function applyChain(input: ChainInput): ApplyChain {
  const ready = input.moves.filter((m) => m.to === "package_ready");
  // The first approval and the first send: the chain is how long the application took to go out
  // the first time. A round prepared again after an approval (a failed send, then a retry) is in
  // "send", not a second approval wait; what waits now is counted apart (`waiting`).
  const approval = input.approvals[0] ?? null;
  // A round prepared again is measured from its own ready time: the newest one at or before the
  // approval. With no approval yet, the newest round is the one waiting.
  const readyBefore =
    approval === null ? ready : ready.filter((m) => m.at.getTime() <= approval.at.getTime());
  const submitted = input.moves.find((m) => m.to === "submitted");
  return {
    postedAt: input.postedAt,
    detectedAt: input.detectedAt,
    packageReadyAt: readyBefore.at(-1)?.at ?? null,
    approvedAt: approval?.at ?? null,
    approvedBy: approval?.by ?? null,
    submittedAt: submitted?.at ?? null,
  };
}

export const STAGES = ["detect", "prepare", "approval", "send", "total"] as const;
export type Stage = (typeof STAGES)[number];

const HOUR_MS = 60 * 60 * 1000;

// Each stage's start and end in the chain.
const ENDS: Readonly<Record<Stage, [keyof ApplyChain, keyof ApplyChain]>> = {
  detect: ["postedAt", "detectedAt"],
  prepare: ["detectedAt", "packageReadyAt"],
  approval: ["packageReadyAt", "approvedAt"],
  send: ["approvedAt", "submittedAt"],
  total: ["postedAt", "submittedAt"],
};

export type StageHours = {
  // Null when either end is unknown or the end comes first.
  hours: Record<Stage, number | null>;
  // Stages left out because their end came before their start: a board's posting date and our
  // clock can disagree, and a negative time is never shown.
  outOfOrder: Stage[];
};

export function stageHours(chain: ApplyChain): StageHours {
  const hours = {} as Record<Stage, number | null>;
  const outOfOrder: Stage[] = [];
  for (const stage of STAGES) {
    const [from, to] = ENDS[stage];
    const start = chain[from];
    const end = chain[to];
    if (!(start instanceof Date) || !(end instanceof Date)) {
      hours[stage] = null;
      continue;
    }
    const ms = end.getTime() - start.getTime();
    if (!Number.isFinite(ms) || ms < 0) {
      hours[stage] = null;
      outOfOrder.push(stage);
      continue;
    }
    hours[stage] = ms / HOUR_MS;
  }
  return { hours, outOfOrder };
}

// One application for the summary: its chain's inputs and whether its newest package waits for
// a decision now, by the Gate's own rule (no live decision, no withdrawal; read by the caller).
// A rejected or withdrawn package isn't waiting, and a new round after an earlier approval is.
export type TimeToApplyRow = ChainInput & { waiting: boolean };

// Below MIN_SAMPLE a stage gives its count only (DX-003).
export type StageStat = {
  n: number;
  enough: boolean;
  p50Hours: number | null;
  p90Hours: number | null;
};

export type TimeToApplySummary = {
  // Every stage but the approval delay, in STAGES order.
  stages: { stage: Exclude<Stage, "approval">; stat: StageStat }[];
  // The approval delay on its own: all approvals, then split by who approved, and the packages
  // still waiting for Paul now.
  approval: {
    all: StageStat;
    byApprover: Record<Approver, StageStat>;
    waiting: { count: number; oldestHours: number | null };
  };
  // Applications with at least one stage out of order.
  skipped: number;
};

// Tenths of an hour are as precise as anyone reads these.
const tenths = (h: number | null) => (h === null ? null : Math.round(h * 10) / 10);

function stat(hours: number[]): StageStat {
  const n = hours.length;
  if (n < MIN_SAMPLE) return { n, enough: false, p50Hours: null, p90Hours: null };
  const sorted = [...hours].sort((a, b) => a - b);
  return {
    n,
    enough: true,
    p50Hours: tenths(nearestRank(sorted, 0.5)),
    p90Hours: tenths(nearestRank(sorted, 0.9)),
  };
}

export function timeToApplySummary(rows: readonly TimeToApplyRow[], now: Date): TimeToApplySummary {
  const by = new Map<Stage, number[]>(STAGES.map((s) => [s, []]));
  const byApprover: Record<Approver, number[]> = { paul: [], rule: [] };
  let skipped = 0;
  let waitingCount = 0;
  let oldestMs: number | null = null;
  for (const row of rows) {
    const chain = applyChain(row);
    const { hours, outOfOrder } = stageHours(chain);
    if (outOfOrder.length > 0) skipped += 1;
    for (const stage of STAGES) {
      const h = hours[stage];
      if (h !== null) by.get(stage)?.push(h);
    }
    if (hours.approval !== null && chain.approvedBy !== null) {
      byApprover[chain.approvedBy].push(hours.approval);
    }
    // Waiting now: the newest round's wait so far is from its newest ready time to now; one with
    // no ready time is counted without a wait.
    if (row.waiting) {
      waitingCount += 1;
      const newestReady = row.moves.filter((m) => m.to === "package_ready").at(-1)?.at ?? null;
      if (newestReady !== null) {
        const ms = now.getTime() - newestReady.getTime();
        if (ms >= 0 && (oldestMs === null || ms > oldestMs)) oldestMs = ms;
      }
    }
  }
  return {
    stages: (["detect", "prepare", "send", "total"] as const).map((stage) => ({
      stage,
      stat: stat(by.get(stage) ?? []),
    })),
    approval: {
      all: stat(by.get("approval") ?? []),
      byApprover: { paul: stat(byApprover.paul), rule: stat(byApprover.rule) },
      waiting: {
        count: waitingCount,
        oldestHours: oldestMs === null ? null : tenths(oldestMs / HOUR_MS),
      },
    },
    skipped,
  };
}
