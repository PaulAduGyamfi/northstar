// Public entry of @northstar/funnel (NS-113): the Gmail backfill, funnel records, the tracker
// import, the funnel report and the hypothesis board.
export {
  type BackfillCounts,
  type BackfillDeps,
  type BackfillEstimate,
  type BackfillOptions,
  type BackfillStore,
  ESTIMATED_USD_PER_CALL,
  emptyCounts,
  runBackfill,
} from "./backfill.js";
export {
  type BackfillRunDeps,
  type BackfillStop,
  backfillStop,
  pausableGmail,
  runBackfillWith,
} from "./backfill-run.js";
// One run of `funnel inbox`'s and `funnel interviews`' steps with a token the caller holds
// (NS-320 slice 3): the commands ask for consent each run, the worker uses the stored grant.
// Planning and filing interview prep from what is stored (NS-355 slice 2): the worker's hourly
// loop runs it with no Google consent; `funnel prep` runs it before writing approved plans.
export {
  FunnelConfigError,
  type InboxSteps,
  inboxSteps,
  loadInboxSteps,
  loadPrepConfig,
  type PrepConfig,
} from "./config.js";
export {
  MAX_TRACKER_ROWS,
  parseCsv,
  parseTracker,
  parseTrackerProblems,
  TRACKER_CODES,
  type TrackerCode,
  type TrackerColumn,
  type TrackerError,
  type TrackerProblem,
} from "./csv.js";
export { buildDiagnostics, type Diagnostics, readBaselines } from "./diagnostics.js";
export {
  type ApprovedDraft,
  type DraftsRunDeps,
  type DraftsRunReport,
  runDrafts,
} from "./drafts.js";
// The failure-evidence bundle for a handoff engineer, built on read (NS-550, ADR-0089).
export {
  EVIDENCE_DEFAULT_DAYS,
  EVIDENCE_FORMAT,
  EVIDENCE_MAX_DAYS,
  EVIDENCE_MIN_DAYS,
  type EvidenceItem,
  type EvidenceStep,
  type EvidenceTotals,
  evidenceWindow,
  type FailureEvidence,
  failureEvidence,
} from "./failure-evidence.js";
export {
  type Basis,
  COLD_SHARE,
  type Diagnosis,
  diagnose,
  FAST_REJECTION_SHARE,
  type Hypothesis,
  judgeHypotheses,
  summarize,
} from "./hypotheses.js";
export { FIRST_RUN_DAYS, type InboxRunDeps, runInboxWith } from "./inbox-run.js";
export type { InterviewsRun } from "./interviews.js";
export { type InterviewsRunDeps, runInterviewsWith } from "./interviews-run.js";
export { importAlerts } from "./linkedin-alerts.js";
export {
  type PrepPlanDeps,
  type PrepPlanReport,
  type PrepWriteDeps,
  type PrepWriteReport,
  planPrep,
  writePrep,
} from "./prep.js";
export { storedPrepPorts } from "./prep-ports.js";
export * from "./records.js";
export {
  Baselines,
  buildReport,
  KNOCKOUT_SHARE,
  latencyBucket,
  looksLikeKnockout,
  MIN_SAMPLE,
  type Report,
  renderReport,
  STEP_KEYS,
  type Step,
  type StepKey,
  stepKey,
  TOO_NEW_DAYS,
  wilson,
} from "./report.js";
// Run telemetry, derived on read (NS-546, ADR-0087).
export {
  type AttemptMetrics,
  type AutonomousMetrics,
  type RunTelemetry,
  runTelemetry,
  SILENT_STATES,
  type SilentState,
  TELEMETRY_DEFAULT_DAYS,
  TELEMETRY_MAX_DAYS,
  TELEMETRY_MIN_DAYS,
  type TelemetryAts,
  telemetryWindow,
} from "./run-telemetry.js";
export {
  draftWriterPorts,
  outreachWriterPorts,
  prepWriterPorts,
  storedDraftsDeps,
  storedDraftWriter,
  storedPrepWriteDeps,
} from "./write-ports.js";
