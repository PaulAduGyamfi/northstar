import { readFile } from "node:fs/promises";
import { type Channel, funnelSchema } from "@northstar/db";
import {
  type Basis,
  type Diagnosis,
  diagnose,
  judgeHypotheses,
  type Status,
} from "./hypotheses.js";
import type { FunnelRecord, STAGE_ORDER } from "./records.js";
import {
  Baselines,
  buildReport,
  type LatencyBucket,
  looksLikeKnockout,
  MIN_SAMPLE,
  type StepKey,
  stepKey,
  TOO_NEW_DAYS,
} from "./report.js";

// Search diagnostics for the app (NS-509, DX-003/004/005/013): the funnel report and the
// hypothesis board as codes and counts only. The page words them; no sentence of the CLI's leaves
// here, and nothing names a company or role.

export type Diagnostics = {
  total: number;
  tooNew: number;
  tooNewDays: number;
  minSample: number;
  stages: Record<(typeof STAGE_ORDER)[number], number>;
  steps: {
    key: StepKey;
    n: number;
    k: number;
    rate: number | null;
    low: number | null;
    high: number | null;
    baseline: number;
    status: "insufficient" | "below" | "ok";
  }[];
  leakiest: StepKey | null;
  latency: Record<LatencyBucket | "never", number>;
  fastShare: number | null;
  knockout: boolean;
  channels: { channel: Channel; applications: number; responded: number }[];
  hypotheses: { id: string; status: Status; basis: Basis }[];
  diagnosis: Diagnosis;
};

export function buildDiagnostics(
  records: readonly FunnelRecord[],
  baselines: Baselines,
  factsCheck: { mismatches: number } | null,
  now: Date,
  // The same records with what Paul reached out about counted as `outreach` (NS-538 slice 4c-2):
  // the channel table only. The cold-apply check keeps reading `records`, since tagging only
  // outreach would leave cold applies unknown and bias its share.
  channelRecords: readonly FunnelRecord[] = records,
): Diagnostics {
  const report = buildReport(records, baselines, now);
  const byChannel = buildReport(channelRecords, baselines, now).byChannel;
  const board = judgeHypotheses(report, records, factsCheck);
  return {
    total: report.total,
    tooNew: report.tooNew,
    tooNewDays: TOO_NEW_DAYS,
    minSample: MIN_SAMPLE,
    stages: { ...report.stageCounts },
    steps: report.steps.map((s) => ({
      key: stepKey(s),
      n: s.n,
      k: s.k,
      rate: s.rate,
      low: s.low,
      high: s.high,
      baseline: s.baseline,
      status: s.status,
    })),
    leakiest: report.leakiest ? stepKey(report.leakiest) : null,
    latency: { ...report.latency },
    fastShare: report.fastShare,
    knockout: looksLikeKnockout(report),
    // Every channel in a fixed order, so the page can say "none yet" for one with no data.
    channels: funnelSchema.CHANNELS.map((channel) => ({
      channel,
      applications: byChannel[channel]?.n ?? 0,
      responded: byChannel[channel]?.responded ?? 0,
    })),
    hypotheses: board.map((h) => ({ id: h.id, status: h.status, basis: h.basis })),
    diagnosis: diagnose(board, report),
  };
}

// The committed assumed rates (funnel-baselines.json at the package root), as the CLI reads them.
export async function readBaselines(): Promise<Baselines> {
  const text = await readFile(new URL("../funnel-baselines.json", import.meta.url), "utf8");
  return Baselines.parse(JSON.parse(text));
}
