import { randomUUID } from "node:crypto";
import { lookup, Resolver } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import {
  acquireCall,
  bankApprovedAnswer,
  countJobDataRequests,
  countRouteCallsToday,
  type Db,
  dbSpendMeter,
  dbWindowStore,
  discoverBoard,
  dueWatches,
  fileAnswerDraft,
  hiringThreadNew,
  isSubsystemOn,
  listWatches,
  markGoogleGrantBroken,
  markGoogleWriteGrantBroken,
  pageSha256,
  pendingAlerts,
  pruneExpiredProviderPostings,
  readAlertCandidates,
  readAlertSettings,
  readAnswerDraftKeys,
  readApprovalPolicies,
  readApprovedAnswerDrafts,
  readContact,
  readCoverLetterTarget,
  readCurrentThesis,
  readDeadLetterKeys,
  readDecisionPackage,
  readDedupeCandidates,
  readDescriptionGaps,
  readEmbeddableJobs,
  readEmbeddingHashes,
  readEmploymentFacts,
  readExtractableDrafts,
  readFeatureSettings,
  readIndependentWork,
  readJobAtsSources,
  readJobsToCheck,
  readKnownBoards,
  readMissedRounds,
  readPackageInputs,
  readPipelineState,
  readPipelineWork,
  readPreferences,
  readRedriveRounds,
  readResumeChoices,
  readScorableJobs,
  readScoreKeys,
  readScoringProfile,
  readSealedGoogleGrant,
  readSealedGoogleWriteGrant,
  readStoredFile,
  readStories,
  readTailoredResumes,
  readTailorInput,
  readThesisProfile,
  recordAlertHeld,
  recordBoardListing,
  recordCallOutcome,
  recordDeadLetter,
  recordDescriptionRead,
  recordDraftExtract,
  recordFreshAlert,
  recordJobChannel,
  recordJobDataRequest,
  recordLoopPass,
  recordPostingCheck,
  recordRedrive,
  recordRoundStart,
  recordTailorRefused,
  releasePollLease,
  saveDraftedCoverLetter,
  saveFitScore,
  saveIngestedJob,
  saveJobEmbedding,
  saveJobForm,
  savePollResult,
  saveTailoredResume,
  takePollLease,
  withdrawClosedApplications,
} from "@northstar/db";
import {
  CandidateId,
  isPackageRule,
  type PolicyRule,
  PROFILE_SEND_SWITCH,
  type PushLiveCheck,
} from "@northstar/domain";
import {
  type ApprovedDraft,
  loadInboxSteps,
  type PrepConfig,
  planPrep,
  prepWriterPorts,
  runDrafts,
  runInboxWith,
  runInterviewsWith,
  storedDraftsDeps,
  storedDraftWriter,
  storedPrepPorts,
  storedPrepWriteDeps,
  writePrep,
} from "@northstar/funnel";
import {
  type AddressChecks,
  type ApplyPorts,
  type ApplyStep,
  dbAccountSteps,
  dbOracleSteps,
  dbPorts,
  dbSweepPorts,
  deferredFormDriver,
  deferredGenericDriver,
  GOOGLE_READS_SUBSYSTEM,
  type GoogleWritePorts,
  googleReadAccess,
  type KeyForQuestion,
  launchFormDriver,
  launchGenericDriver,
  loadVaultKey,
  readGenericPage,
  type SubmitInput,
  storedCalendarAccess,
  storedComposeAccess,
  submitApplication,
  sweepStaleClaims,
  writeOutreachDraft,
  writePrepPlan,
  writeReplyDraft,
} from "@northstar/gateways";
import {
  CalendarAccess,
  type CandidatePick,
  createStoredCatcher,
  GmailAccess,
  modelPick,
} from "@northstar/inbox";
import {
  type CallGuard,
  createAnthropicClient,
  createEmbedClient,
  createLlmGateway,
  type EmbedClient,
  type LlmGateway,
  type MessagesClient,
} from "@northstar/llm";
import {
  type AnswerDrafterPorts,
  bankApprovedDrafts,
  type ConfirmPort,
  type CoverLetterDrafterPorts,
  draftableForApplication,
  draftLetterForApplication,
  mapStoredLaterPage,
  NO_BROWSER_WHAT,
  oracleQuestionRule,
  oracleWaitsForReads,
  prepareApplication,
  prepareGenericPackage,
  queueReadyJobs,
} from "@northstar/pipeline";
import {
  atomEvidence,
  confirmQuestion,
  draftAnswer,
  draftCoverLetter,
  loadVoice,
  storyEvidence,
  type TailorRunDeps,
  tailorForJob,
  tailorWithModel,
} from "@northstar/profile";
import {
  alertPass,
  backfillDescriptions,
  checkPass,
  checkWindow,
  completeDrafts,
  DNS_TIMEOUT_MS,
  type DraftStep,
  dbDiscover,
  dbPollGuard,
  EmbeddingSettingError,
  type EmbeddingSettings,
  embeddingSettings,
  embedPass,
  type FetchDeps,
  freshSince,
  greenhouseFormTarget,
  isPublicAddress,
  type JobDataConfig,
  jobExtractRoute,
  LISTING_CLOSED_GAP_MS,
  pollDue,
  providerPass,
  readGreenhouseFormResult,
  SEED_DAILY_CAP,
  scorePending,
  seedBoards,
  suggestDuplicates,
  suggestLocalReposts,
  termsFor,
} from "@northstar/sources";
import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { Context } from "@temporalio/activity";
import {
  ANSWER_DRAFT_ROUTE,
  type AnswerDraftStepPorts,
  bankSpanAttributes,
  draftSpanAttributes,
  runAnswerDrafts,
} from "./activities/answers.js";
import { type BeatStep, createApplyActivities } from "./activities/apply.js";
import {
  type BoardPollPorts,
  boardPollLetter,
  createBoardPollActivities,
  type EmbedStep,
} from "./activities/board-poll.js";
import {
  COVER_LETTER_LETTER_KIND,
  COVER_LETTER_ROUTE,
  type CoverLetterStepPorts,
  coverLetterSpanAttributes,
  letterTarget,
  runCoverLetterDraft,
} from "./activities/cover-letter.js";
import {
  createDiscoverySeedActivities,
  type DiscoverySeedPorts,
  discoverySeedLetter,
} from "./activities/discovery-seed.js";
import { createEndingActivities } from "./activities/ending.js";
import { createGenericPrepareActivities } from "./activities/generic-prepare.js";
import {
  createGoogleReadsActivities,
  type GoogleReadsPorts,
  googleReadsLetter,
  inboxStops,
  interviewStops,
} from "./activities/google-reads.js";
import {
  createGoogleWritesActivities,
  type GoogleWritesPorts,
  googleWritesLetter,
  type WriteGrantState,
} from "./activities/google-writes.js";
import { recordingLoopPasses } from "./activities/loop-pass.js";
import { createNotifyActivities } from "./activities/notify.js";
import { createPipelineActivities, type PipelinePorts } from "./activities/pipeline.js";
import {
  createPostingCheckActivities,
  type PostingCheckPorts,
  postingCheckLetter,
} from "./activities/posting-check.js";
import {
  createPrepPlanActivities,
  type PrepPlanPorts,
  prepPlanLetter,
} from "./activities/prep-plan.js";
import {
  createProviderPollActivities,
  type ProviderPollPorts,
  providerPollLetter,
} from "./activities/provider-poll.js";
import { createRelayActivities, dbReadSignals } from "./activities/relay.js";
import {
  createStarterActivities,
  missedRoundLetter,
  type StarterPorts,
  starterLetter,
} from "./activities/starter.js";
import { createSweepActivities } from "./activities/sweep.js";
import {
  startJobPipeline,
  startRedrive,
  startSubmission,
  submissionWorkflowId,
  type TemporalPort,
  temporalPort,
} from "./client.js";
import type { DraftingLlm, EmbeddingKey, GoogleReads, WorkerConfig } from "./config.js";
import {
  answerDraftsOn,
  applyBrowserOn,
  boardPollOn,
  coverLettersOn,
  discoverySeedOn,
  jobPipelineSetting,
} from "./features.js";
import { pushLiveCheck } from "./live-check-push.js";
import { dbLiveCheckPushPorts, dbNotifyPorts } from "./notify-ports.js";
import { isRequestRefusal } from "./permanent.js";
import { createVerificationPort, type VerificationPortDeps } from "./verification-port.js";

// The activities each pool runs, bound to the real write paths (NS-225). Plain code with no
// Temporal connection, so the wiring is tested without a server; main.ts hands these to its
// Workers. Each queue gets only its own activities (RES-001): the pipeline pool never opens a
// browser, and the browser pool exists only while Paul has turned it on.

export type PoolActivities = {
  pipeline: ReturnType<typeof createEndingActivities> &
    ReturnType<typeof createSweepActivities> &
    ReturnType<typeof createRelayActivities> &
    ReturnType<typeof createNotifyActivities> &
    ReturnType<typeof createPipelineActivities> &
    ReturnType<typeof createStarterActivities> &
    ReturnType<typeof createBoardPollActivities> &
    ReturnType<typeof createDiscoverySeedActivities> &
    ReturnType<typeof createPostingCheckActivities> &
    ReturnType<typeof createProviderPollActivities> &
    ReturnType<typeof createGoogleReadsActivities> &
    ReturnType<typeof createGoogleWritesActivities> &
    ReturnType<typeof createPrepPlanActivities>;
  // Null while no Chromium is named (WORKER_CHROMIUM_PATH): nothing can be submitted. Bound
  // whenever one is, and run only while sending is on (browser-pool.ts, NS-319 slice 2).
  applyBrowser:
    | (ReturnType<typeof createApplyActivities> & ReturnType<typeof createGenericPrepareActivities>)
    | null;
};

// `launch` is launchFormDriver and `beat` Temporal's activity heartbeat (the step name is its
// only detail, never a value); a test passes fakes so no browser starts. `temporal` is the
// relay's way to Temporal: the worker's own client, from the running activity's context (NS-213
// slice 2), so no second connection.
export function workerActivities(
  db: Db,
  config: Pick<WorkerConfig, "chromiumPath" | "applyLimits" | "push"> &
    Partial<
      Pick<
        WorkerConfig,
        | "draftingLlm"
        | "boardPoll"
        | "pushZone"
        | "featureEnv"
        | "googleReads"
        | "googleWrites"
        | "embedding"
        | "prep"
        | "jobData"
        | "visibleCheckBrowser"
        | "receiptConfirmMinutes"
      >
    >,
  launch: typeof launchFormDriver = launchFormDriver,
  beat: (step: BeatStep) => void = (step) => Context.current().heartbeat(step),
  temporal: () => TemporalPort = () => temporalPort(Context.current().client),
  launchGeneric: typeof launchGenericDriver = launchGenericDriver,
  // This worker process's run, for the left-running browser's letter key (NS-346): one letter a
  // candidate per process, since restarting the worker is what clears a stuck browser.
  processRun: string = randomUUID(),
): PoolActivities {
  // The stored read-only Google grant's ports: the reads loops' and the account steps'
  // verification wait share them (NS-322 slice 3d-2b).
  const google = googleReadsPorts(
    db,
    {
      googleReads: config.googleReads ?? null,
      draftingLlm: config.draftingLlm ?? null,
      featureEnv: config.featureEnv ?? {},
    },
    () => Context.current().heartbeat(),
  );
  // Each loop's pass records its last outcome for Status (NS-351 slice 3); a record that fails is
  // logged by class and never fails the pass.
  const pipeline = recordingLoopPasses(
    {
      ...createEndingActivities(db, async (candidateId) =>
        applyBrowserOn(await readFeatureSettings(db, candidateId), config.featureEnv ?? {}),
      ),
      ...createSweepActivities(
        (candidateId) => sweepStaleClaims(dbSweepPorts(db), candidateId),
        db,
      ),
      ...createRelayActivities(dbReadSignals(db), temporal, db),
      // Registered even while push is off, so a notifier started earlier finds its activity and its
      // pass does nothing (NS-193 slice 3).
      ...createNotifyActivities(
        dbNotifyPorts(db, config.push, config.pushZone ?? "UTC", config.receiptConfirmMinutes),
      ),
      // The job pipeline (NS-280 slice 2): registered always; nothing starts a run yet (slice 3).
      ...createPipelineActivities(
        pipelinePorts(
          db,
          temporal,
          fetchDeps,
          config.draftingLlm ?? null,
          config.featureEnv ?? {},
          {},
          config.chromiumPath,
        ),
      ),
      // Its starter (slice 3): registered always, and does nothing while the job pipeline is off
      // (Paul's stored setting, else WORKER_JOB_PIPELINE; read on every pass since NS-319).
      ...createStarterActivities(
        starterPorts(
          db,
          config.featureEnv ?? {},
          temporal,
          undefined,
          (config.googleReads ?? null) !== null,
        ),
      ),
      // The board poll (NS-294): registered always, and does nothing while Paul's `board_poll` is off
      // (his stored setting, else WORKER_BOARD_POLL; read on every pass since NS-351).
      ...createBoardPollActivities(
        boardPollPorts(
          db,
          config.boardPoll ?? { alerts: null, alertProblem: null },
          config.featureEnv ?? {},
          fetchDeps,
          config.embedding ?? null,
          // Drafts read again (NS-374 item 32): only with a Claude key.
          config.draftingLlm ? draftExtractStep(db, config.draftingLlm) : null,
        ),
      ),
      // Daily discovery through the public web index (NS-382): registered always; a pass does
      // nothing while Paul's `discovery_seed` is off or `source:discovery` is paused.
      ...createDiscoverySeedActivities(discoverySeedPorts(db, config.featureEnv ?? {})),
      // Hourly posting liveness (#794 item 31): registered always; each job site's
      // `source:<ats>` switch and breaker hold its postings back.
      ...createPostingCheckActivities(postingCheckPorts(db)),
      // The job-data provider's poll (NS-527): registered always; started only while JOB_DATA is
      // on with a real key, and each request still passes the client's switch, breaker and caps.
      ...createProviderPollActivities(providerPollPorts(db, config.jobData ?? null)),
      // Gmail and Calendar reads with the stored grant (NS-320 slice 3): registered always; a pass
      // does nothing until the reads client and vault key are set and Paul connects.
      ...createGoogleReadsActivities(google),
      // Approved drafts and prep blocks with the stored write grant (NS-415 slice 3): registered
      // always; a pass does nothing until the writes client and vault key are set and Paul allows it.
      ...createGoogleWritesActivities(
        googleWritesPorts(db, config.googleWrites ?? null, () => Context.current().heartbeat()),
      ),
      // Interview prep planning (NS-355 slice 2): registered always; a pass plans nothing while the
      // prep settings are bad.
      ...createPrepPlanActivities(prepPlanPorts(db, config.prep?.config ?? null)),
    },
    (candidateId, loop, outcome) =>
      recordLoopPass(db, CandidateId.parse(candidateId), loop, outcome),
    (errorClass) =>
      console.error(JSON.stringify({ level: "warn", msg: "loop pass record failed", errorClass })),
  );
  const chromium = config.chromiumPath;
  if (chromium === null) return { pipeline, applyBrowser: null };
  const leftRunning = leftRunningLetter(db, processRun);
  // The model's pick for an email with several codes or links (NS-194), shared by the account
  // steps and an Oracle package's code sign-in.
  const pick = verificationPickFor(db, config.draftingLlm);
  const accountSteps = accountStepsPorts(db, config.googleReads ?? null, google.access, pick);
  const oracleSteps = boundOracleSteps(db, config.googleReads ?? null, google.access, pick);
  const liveCheckPush = dbLiveCheckPushPorts(db, config.push);

  // The gateway with its ports, bound per call (browserPorts).
  // The gateway reports its browser steps through onStep, which the activity turns into
  // heartbeats (NS-225 slice 4).
  const submit = (input: SubmitInput, onStep: (step: ApplyStep) => void) =>
    submitApplication(
      dbPorts(
        db,
        {
          ...browserPorts(input.candidateId, chromium, {
            readFile: (c, sha256) => readStoredFile(db, c, sha256),
            launch,
            launchGeneric,
            checks: genericAddressChecks(caresResolve),
            // Only a send asks for a window (NS-597); the page read below never does.
            visibleCheck: config.visibleCheckBrowser === true,
            // Only a send pushes a live check at once (NS-602 item 1); without VAPID settings,
            // nothing is bound.
            ...(liveCheckPush === null
              ? {}
              : {
                  onLive: (candidateId: CandidateId, applicationId: string, check: PushLiveCheck) =>
                    pushLiveCheck(liveCheckPush, candidateId, applicationId, check),
                }),
            onLeftRunning: leftRunning,
          }),
          onStep,
          ...(accountSteps === undefined ? {} : { accountSteps }),
          ...(oracleSteps === undefined ? {} : { oracleSteps }),
          // The wait for Greenhouse's emailed security code after the press (Paul's decision,
          // 2026-12-20): bound only while the stored Google reads are set up, and only on this
          // send path, never a page read or fill-only.
          ...(config.googleReads
            ? // No model pick here: only one clean code is typed, and an email with several is
              // Paul's (NS-601). The account steps keep theirs.
              { verification: verificationPortFor(db, google.access) }
            : {}),
          // A general filler form's later pages (NS-162), mapped from the approved list by code's
          // own label reading over the stored records.
          mapLaterPage: (later) => mapStoredLaterPage(db, later),
        },
        config.applyLimits,
      ),
      input,
    );
  const applyBrowser = {
    ...createApplyActivities(
      submit,
      (candidateId, named) => readDecisionPackage(db, candidateId, named),
      undefined,
      beat,
      (errorClass) =>
        console.error(
          JSON.stringify({ level: "warn", msg: "activity heartbeat failed", errorClass }),
        ),
    ),
    // The general filler's read and filing (NS-316 slice 8b): the gateway's readGenericPage with
    // this candidate's switches, the apply host's breaker and the same checked browser.
    ...createGenericPrepareActivities({
      prepare: (candidateId, applicationId) =>
        prepareGenericPackage(
          db,
          { candidateId, applicationId },
          (applyUrl) =>
            readGenericPage(
              dbPorts(
                db,
                browserPorts(candidateId, chromium, {
                  readFile: (c, sha256) => readStoredFile(db, c, sha256),
                  launch,
                  launchGeneric,
                  checks: genericAddressChecks(caresResolve),
                  onLeftRunning: leftRunning,
                }),
                config.applyLimits,
              ),
              { candidateId, applyUrl },
            ),
          { accountStepsReady: accountSteps !== undefined },
        ),
    }),
  };
  return { pipeline, applyBrowser };
}

// A general-filler browser left running (NS-346, #678, options 1 + 4): it stays until the worker
// restarts, cut off from the network since its checking proxy closed, and Paul sees one "Needs your
// attention" item a candidate per worker process, whose fix is
// restarting the worker. A failed record is logged by class and never fails the submission.
// The Greenhouse driver's browser has no checking proxy, so one it left running still has its
// network (the robustness pass's wording sweep, 2026-12-10): its letter says so
// (`left_running_open`). One letter a candidate per process for each kind, so neither hides the
// other's cause (`browser_close:<process run>:<reason>`): a restart clears both.
export type LeftRunningReason = "left_running" | "left_running_open";
export function leftRunningLetter(
  db: Db,
  processRun: string,
): (candidateId: CandidateId, errorClass: string, reason?: LeftRunningReason) => Promise<void> {
  return async (candidateId, errorClass, reason = "left_running") => {
    console.error(
      JSON.stringify({ level: "warn", msg: "a browser was left running", errorClass, reason }),
    );
    try {
      const recorded = await recordDeadLetter(db, {
        candidateId,
        kind: "apply.browser_close",
        subject: `candidate:${candidateId}`,
        reasonCode: reason,
        attempts: 1,
        idempotencyKey: `browser_close:${processRun}:${reason}`,
      });
      // A refused letter is never dropped silently: its refusal's kind is logged.
      if (!recorded.ok) {
        console.error(
          JSON.stringify({
            level: "warn",
            msg: "the left-running browser couldn't be recorded",
            refusal: recorded.error.kind,
          }),
        );
      }
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "warn",
          msg: "the left-running browser couldn't be recorded",
          errorClass: error instanceof Error ? error.constructor.name : "Unknown",
        }),
      );
    }
  };
}

// The account steps (NS-322 slice 3d-2b, ADR-0039 item 3), bound only while the stored Google
// reads are set up (the reads client and VAULT_MASTER_KEY_FILE): a new account's email check reads
// mail with Paul's stored read-only grant (`createVerificationPort`), and its password is sealed
// with the vault's key. Unset, the gateway refuses a package with an account step
// (`AccountStepNotBuilt`), as before. The key is read from its file for each run that runs the
// steps, and never kept. The verification window is 10 minutes, but the gateway gives the steps
// only ACCOUNT_STEPS_TIMEOUT_MS (4): no email check waits yet (Workday names no sender domain), and
// the slice that binds one must fit its wait inside that limit.
export function accountStepsPorts(
  db: Db,
  reads: GoogleReads | null,
  access: VerificationPortDeps["access"],
  // The model's pick for an email with several codes or links (NS-194): bound only with a Claude
  // key; without it such an email is a handoff, as before.
  pick?: VerificationPortDeps["pick"],
  clock?: Pick<VerificationPortDeps, "now" | "sleep">,
): ApplyPorts["accountSteps"] {
  if (reads === null) return undefined;
  return dbAccountSteps(db, {
    masterKey: () =>
      loadVaultKey({ VAULT_MASTER_KEY_FILE: reads.vaultKeyFile }, (path) => readFile(path, "utf8")),
    verification: verificationPortFor(db, access, pick, clock),
  });
}

// The Oracle steps the worker binds (NS-391 slice 4b): an employer's Yes/No questions are read
// only by the pipeline's own rule, `oracleQuestionRule`, never the port's answer-nothing default.
export function boundOracleSteps(
  db: Db,
  reads: GoogleReads | null,
  access: VerificationPortDeps["access"],
  pick?: VerificationPortDeps["pick"],
): ApplyPorts["oracleSteps"] {
  return oracleStepsPorts(db, reads, access, pick, oracleQuestionRule(db));
}

// An Oracle package's steps (NS-391 slice 3d-2), bound, like the account steps, only while the
// stored Google reads are set up: the emailed code is read with Paul's stored read-only grant.
// Unset, the gateway refuses an Oracle package (`OracleNotBuilt`). The gateway caps the code's wait
// to the run's time. Its employer questions are read by the pipeline's own rule
// (`oracleQuestionRule`, slice 4b); left unset, every one answers nothing.
export function oracleStepsPorts(
  db: Db,
  reads: GoogleReads | null,
  access: VerificationPortDeps["access"],
  pick?: VerificationPortDeps["pick"],
  keyForQuestion: (input: {
    candidateId: string;
    applicationId: string;
  }) => Promise<KeyForQuestion> = async () => () => null,
): ApplyPorts["oracleSteps"] {
  if (reads === null) return undefined;
  return dbOracleSteps(db, {
    verification: verificationPortFor(db, access, pick),
    keyForQuestion,
  });
}

// The verification wait on the stored catcher and Paul's stored read-only grant (NS-322 slice 5b),
// shared by the account steps and an Oracle package's code sign-in.
// One port per database and grant swap, so the account steps and the Oracle sign-in share its
// held-token map and MAX_HELD_TOKENS stays the worker's cap, not each caller's. A caller with its
// own clock (a test) gets a port of its own.
const sharedVerification = new WeakMap<
  Db,
  WeakMap<object, WeakMap<object, ReturnType<typeof createVerificationPort>>>
>();
// The cache's key for "no pick".
const NO_PICK = {};

export function verificationPortFor(
  db: Db,
  access: VerificationPortDeps["access"],
  pick?: VerificationPortDeps["pick"],
  clock?: Pick<VerificationPortDeps, "now" | "sleep">,
) {
  if (clock !== undefined) return buildVerificationPort(db, access, pick, clock);
  let byAccess = sharedVerification.get(db);
  if (byAccess === undefined) {
    byAccess = new WeakMap();
    sharedVerification.set(db, byAccess);
  }
  let byPick = byAccess.get(access);
  if (byPick === undefined) {
    byPick = new WeakMap();
    byAccess.set(access, byPick);
  }
  const known = byPick.get(pick ?? NO_PICK);
  if (known !== undefined) return known;
  const port = buildVerificationPort(db, access, pick, {
    now: () => new Date(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  byPick.set(pick ?? NO_PICK, port);
  return port;
}

function buildVerificationPort(
  db: Db,
  access: VerificationPortDeps["access"],
  pick: VerificationPortDeps["pick"] | undefined,
  clock: Pick<VerificationPortDeps, "now" | "sleep">,
) {
  return createVerificationPort({
    access,
    catcher: (candidateId) =>
      createStoredCatcher({ store: dbWindowStore(db, candidateId), now: clock.now }),
    // The window as stored now; a closed one is no window.
    readWindow: async (candidateId, windowId) => {
      const stored = await dbWindowStore(db, candidateId).read(windowId);
      return stored && !stored.closed ? stored.window : null;
    },
    // A window its caller gave up on (NS-601). `close` refuses one restarted since this read,
    // which is then left to end by its own time.
    closeWindow: async (candidateId, windowId) => {
      const store = dbWindowStore(db, candidateId);
      const stored = await store.read(windowId);
      if (stored && !stored.closed) {
        await store.close(windowId, "no_email", clock.now(), stored.resent);
      }
    },
    guard: (candidateId) => ({
      isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
      acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
      report: async (dependency, outcome, probeToken) => {
        await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
      },
    }),
    fetch,
    random: Math.random,
    ...(pick ? { pick } : {}),
    ...clock,
  });
}

// One submission's file and browser ports. A file read is scoped to the submission's own
// candidate, and the browser starts only on the form's first open (deferredFormDriver), bound to
// the adapter's hosts the gateway passes in, from the installed Chromium. The general filler's
// browser (NS-316 slice 7c) starts the same way, bound to the apply host alone, behind its own
// checking proxy (ADR-0042), with `packages/sources`' address and terms rules.
export function browserPorts(
  candidateId: CandidateId,
  chromiumPath: string,
  deps: {
    readFile: (candidateId: CandidateId, sha256: string) => Promise<Uint8Array | null>;
    launch: typeof launchFormDriver;
    launchGeneric: typeof launchGenericDriver;
    checks: AddressChecks;
    // Paul's WORKER_VISIBLE_CHECK_BROWSER (NS-597, ADR-0098), given only by the send path: the
    // gateway opens a window only for a send on a site whose check a person answers.
    visibleCheck?: boolean;
    // A check offered to Paul in the app now (NS-602 item 1), given only by the send path: it
    // pushes at once, claimed once per submission. Never awaited by the gateway.
    onLive?: (candidateId: CandidateId, applicationId: string, check: PushLiveCheck) => unknown;
    // A browser that wouldn't close (NS-346; the Greenhouse driver's too since the robustness
    // pass's wording sweep), by its error's class only.
    onLeftRunning?: (
      candidateId: CandidateId,
      errorClass: string,
      reason?: LeftRunningReason,
    ) => Promise<void>;
  },
): Pick<ApplyPorts, "readFile" | "openDriver"> & Required<Pick<ApplyPorts, "openGenericDriver">> {
  return {
    readFile: (sha256) => deps.readFile(candidateId, sha256),
    // A browser that won't close is told to the same once-per-process letter as the general
    // filler's (the robustness pass's wording sweep, 2026-12-10).
    openDriver: (hosts) =>
      deferredFormDriver(() =>
        deps.launch({
          hosts,
          executablePath: chromiumPath,
          ...(deps.onLeftRunning === undefined
            ? {}
            : {
                onLeftRunning: (errorClass: string) =>
                  deps.onLeftRunning?.(candidateId, errorClass, "left_running_open"),
              }),
        }),
      ),
    openGenericDriver: (host, applicationId) =>
      deferredGenericDriver(() =>
        deps.launchGeneric({
          ...(applicationId && {
            verification: {
              candidateId,
              applicationId,
              ...(deps.onLive !== undefined && {
                // Returned, so the gateway's catch covers it too (never awaited there).
                onLive: (check: PushLiveCheck) => deps.onLive?.(candidateId, applicationId, check),
              }),
            },
          }),
          host,
          executablePath: chromiumPath,
          checks: deps.checks,
          ...(deps.visibleCheck === true && { visibleCheck: true }),
          ...(deps.onLeftRunning === undefined
            ? {}
            : {
                onLeftRunning: (errorClass: string) =>
                  deps.onLeftRunning?.(candidateId, errorClass),
              }),
        }),
      ),
  };
}

// The general filler's host lookup: c-ares, as its checking proxy's (ADR-0042), never
// `dns.lookup`, which runs on libuv's shared threadpool, where slow names a hostile page asks for
// would hold the threads the worker's file, crypto and database work needs. Every A and AAAA
// answer; a name with neither throws.
const genericResolver = new Resolver({ timeout: 3_000, tries: 2 });
export async function caresResolve(host: string): Promise<string[]> {
  const [v4, v6] = await Promise.allSettled([
    genericResolver.resolve4(host),
    genericResolver.resolve6(host),
  ]);
  if (v4.status === "rejected" && v6.status === "rejected") throw new Error("no answer");
  return [
    ...(v4.status === "fulfilled" ? v4.value : []),
    ...(v6.status === "fulfilled" ? v6.value : []),
  ];
}

// The general filler's address checks, bound to `packages/sources`' own rules (ADR-0034 item 7):
// `isPublicAddress` for literals and for the proxy, `safeFetch`'s rule for a name (every answer
// public, within its lookup limit; a lookup that fails or answers nothing is not public), and
// `termsFor` for sites whose terms forbid this.
export function genericAddressChecks(resolve: (host: string) => Promise<string[]>): AddressChecks {
  return {
    isPublicAddress,
    resolvesPublic: async (host) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const addresses = await Promise.race([
          resolve(host),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error("lookup timed out")), DNS_TIMEOUT_MS);
          }),
        ]);
        return addresses.length > 0 && addresses.every(isPublicAddress);
      } catch {
        return false;
      } finally {
        clearTimeout(timer);
      }
    },
    prohibited: (host) => termsFor(`https://${host}/`).terms === "prohibited",
  };
}

// The safe fetcher's host lookup: every address a name resolves to (it refuses private ones).
const fetchDeps: FetchDeps = {
  resolve: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
  fetch,
};

// The job pipeline's ports on the real write paths (NS-280 slice 2): the same functions the
// `profile tailor`, `jobs form` and package commands use, scoped to the run's candidate.
export function pipelinePorts(
  db: Db,
  temporal: () => TemporalPort,
  deps: FetchDeps = fetchDeps,
  drafting: DraftingLlm | null = null,
  featureEnv: WorkerConfig["featureEnv"] = {},
  // Test seams: the step and the question read, so a test sees what drafting touched.
  seams: {
    step?: AnswerDraftStepPorts;
    // The tailor's rewording, per candidate (tailorRewordPort by default, with a Claude key).
    reword?: (candidateId: CandidateId) => TailorRunDeps["reword"];
    // Paul's saved auto-approve rules (readApprovalPolicies).
    rules?: (candidateId: CandidateId) => Promise<PolicyRule[]>;
    draftable?: typeof draftableForApplication;
    warn?: (line: string) => void;
    letterStep?: CoverLetterStepPorts;
    // The question-confirm step per candidate (NS-374 item 10), so no test calls the Claude API.
    confirm?: (candidateId: CandidateId) => ConfirmPort;
  } = {},
  // WORKER_CHROMIUM_PATH: without a browser the general filler can't read a page (NS-316 slice 8b).
  chromiumPath: string | null = null,
): PipelinePorts {
  // The model's rewording of a tailored resume (NS-187 slice 2), on whenever there is a Claude
  // key: behind the `agent:resume-tailor` switch (Paul pauses it on Status), the breaker, the
  // spend cap and a daily count. A rerun reuses the stored rewording of the same page (readLatest).
  const reword = seams.reword ?? (drafting === null ? null : tailorRewordPort(db, drafting));
  const rulesOf =
    seams.rules ?? ((candidateId: CandidateId) => readApprovalPolicies(db, candidateId));
  // Without a Claude key nothing is drafted; banking still runs, so approved ones are used.
  const step = seams.step ?? (drafting === null ? null : answerDraftPorts(db, drafting));
  // Cover letters only with a Claude key; whether to draft one is Paul's `cover_letters` setting,
  // read each time (draftLetter), so off never pays for a letter.
  const letterStep =
    drafting !== null ? (seams.letterStep ?? coverLetterStepPorts(db, drafting)) : null;
  // The model's pick for a required question code left new (NS-374 item 10), only with a Claude
  // key: confirmQuestion through a drafting gateway, behind `agent:question-confirm`, the
  // `anthropic` breaker and the spend cap. A pick still counts as new for the Gate, so Paul
  // approves it in To approve.
  const confirmFor = seams.confirm ?? (drafting === null ? null : confirmPorts(db, drafting));
  const draftable = seams.draftable ?? draftableForApplication;
  const warn = seams.warn ?? ((line: string) => console.error(line));
  // Said once per process: drafting is on but there is no Claude key to draft with.
  let warnedNoKey = false;
  return {
    state: (candidateId, applicationId) => readPipelineState(db, candidateId, applicationId),
    tailor: async (candidateId, jobId) => {
      // Never while an application auto-approve rule is saved (NS-187 slice 2): a rule could send
      // a reworded resume Paul never saw, so every reworded one is one he approves himself. The
      // deterministic resume (his own lines) goes out then; a stored rewording isn't reused either.
      // Nor while the built-in "Your profile only" rule is on (NS-422, on by default): the Gate
      // never lets it send a reworded resume (`reworded_resume`), so rewording would put every
      // such package back in To approve. Rewording is opt-in: Paul pauses that rule to get it.
      // Paused on Status, the stored rewording isn't reused either: the switch stops Claude's
      // wording going out, not only new calls (as with no Claude key).
      const rewording =
        reword !== null &&
        !(await rulesOf(candidateId)).some(isPackageRule) &&
        !(await isSubsystemOn(db, candidateId, PROFILE_SEND_SWITCH)) &&
        (await isSubsystemOn(db, candidateId, REWORD_SWITCH))
          ? reword
          : null;
      const run = await tailorForJob(
        {
          readInput: (id) => readTailorInput(db, candidateId, id),
          save: (input) => saveTailoredResume(db, { ...input, candidateId }),
          // The independent-work section (NS-231), as `profile tailor` reads it.
          readWork: async () => {
            const view = await readIndependentWork(db, candidateId);
            return view === null ? null : { version: view.version, entries: view.entries };
          },
          // Paul's stored contact heads the resume (NS-333), so an employer knows whose it is.
          readFacts: () => readEmploymentFacts(db, candidateId),
          readContact: () => readContact(db, candidateId),
          readThesis: () => readCurrentThesis(db, candidateId),
          // Paul's choices for this job's resume from the app (NS-413), so a tailoring here
          // never undoes them.
          readChoices: (id) => readResumeChoices(db, candidateId, id),
          // A refused page is recorded (NS-403), so the package step stops with invalid_resume
          // instead of quietly sending an older stored version.
          refused: async (r) => {
            await recordTailorRefused(db, {
              candidateId,
              jobId,
              profileSourceId: r.profileSourceId,
              pageSha256: pageSha256(r.page),
              failures: r.failures,
            });
          },
          readLatest: async (id: string) =>
            (await readTailoredResumes(db, candidateId, id))[0]?.resume ?? null,
          ...(rewording === null ? {} : { reword: rewording(candidateId) }),
        },
        jobId,
        [],
      );
      if (run.kind === "tailored") return { kind: "tailored", saved: run.saved };
      // A page that failed its own check is never saved (NS-374 R10): a code only, never the
      // failures, which quote resume lines.
      if (run.kind === "invalid") return { kind: "refused", reason: "invalid_resume" };
      return run.kind === "refused"
        ? { kind: "refused", reason: run.reason }
        : { kind: "bad_toggle", reason: "bad_toggle" };
    },
    formTarget: async (candidateId, jobId) =>
      greenhouseFormTarget(await readJobAtsSources(db, candidateId, jobId)),
    guard: (candidateId) => dbPollGuard(db, candidateId),
    readForm: (t) => readGreenhouseFormResult(deps, t),
    saveForm: (candidateId, jobId, questions) =>
      saveJobForm(db, { candidateId, jobId, ats: "greenhouse", questions, actor: "system" }),
    prepare: (candidateId, applicationId) =>
      prepareApplication(
        db,
        { candidateId, applicationId },
        undefined,
        confirmFor === null ? {} : { confirm: confirmFor(candidateId) },
      ),
    // The browser pool runs only while sending is on and a browser is named (browser-pool.ts); a
    // failed read of the setting throws, so the step retries and it never counts as on.
    genericReady: async (candidateId) =>
      chromiumPath !== null &&
      applyBrowserOn(await readFeatureSettings(db, candidateId), featureEnv),
    // Why no browser can run, so the needs-you line names the fix (robustness pass 2026-12-10,
    // finding 9): sending off is Paul's switch; sending on with no Chromium named is this
    // machine's setup. A failed read throws, so the step retries, as genericReady's does.
    genericOff: async (candidateId, applicationId) => {
      const sending = applyBrowserOn(await readFeatureSettings(db, candidateId), featureEnv);
      const what = sending ? NO_BROWSER_WHAT : "sending";
      return prepareGenericPackage(db, { candidateId, applicationId }, async () => ({
        kind: "off",
        what,
      }));
    },
    bankAnswers: (candidateId) =>
      spanned("pipeline.answers_bank", async (span) => {
        const report = await bankApprovedDrafts({
          approved: () => readApprovedAnswerDrafts(db, candidateId),
          bank: (draft) => bankApprovedAnswer(db, { candidateId, ...draft }),
        });
        span.setAttributes(bankSpanAttributes(report));
        return report;
      }),
    draftAnswers: async (candidateId, applicationId) => {
      // The setting in effect each time (NS-319 slice 3): off, a stopped package files no drafts
      // and no question is read. A failed read throws, so the run's letter says so; it never
      // counts as on.
      if (!answerDraftsOn(await readFeatureSettings(db, candidateId), featureEnv)) return;
      if (step === null) {
        // On, but no Claude key: nothing can be drafted. One line in the worker's log (no value);
        // `pnpm beta:check` and the settings page say what to set.
        if (!warnedNoKey) {
          warnedNoKey = true;
          warn(
            JSON.stringify({
              level: "warn",
              msg: "answer drafts are on but ANTHROPIC_API_KEY is not set",
            }),
          );
        }
        return;
      }
      await spanned("pipeline.answers_draft", async (span) => {
        span.setAttribute("northstar.application_id", applicationId);
        const questions = await draftable(db, { candidateId, applicationId });
        span.setAttribute("northstar.answers.questions", questions.length);
        if (questions.length === 0) return;
        const result = await runAnswerDrafts(step, { candidateId, applicationId, questions });
        span.setAttributes(draftSpanAttributes(result));
      });
    },
    // A cover letter for a package that stopped at a required upload Paul has no letter for
    // (NS-390 slice 3). A failure is marked on its span and leaves the package's needs-you line:
    // it never stops the answer drafts, and a later run tries again.
    draftLetter: async (candidateId, applicationId) => {
      if (letterStep === null) return "none";
      try {
        return await spanned("pipeline.cover_letter", async (span) => {
          span.setAttribute("northstar.application_id", applicationId);
          // The setting in effect each time (NS-390): off, nothing is read or drafted. Read inside
          // the span, so a failed read marks it like any other failure and never counts as on.
          if (!coverLettersOn(await readFeatureSettings(db, candidateId), featureEnv)) {
            span.setAttribute("northstar.cover_letter.outcome", "off");
            return "none";
          }
          const report = await runCoverLetterDraft(letterStep, { candidateId, applicationId });
          span.setAttributes(coverLetterSpanAttributes(report));
          return report.kind === "drafted" ? "drafted" : "none";
        });
      } catch {
        return "none";
      }
    },
    // Started now or before, the round has a run: recorded like the starter's starts (NS-286), so
    // a round the pipeline started is never taken for one that never started. A record that
    // throws fails the step, whose retry finds AlreadyStarted and records it then.
    start: async (input) => {
      const started = await startSubmission(temporal(), input);
      if (started.ok || started.error.kind === "AlreadyStarted") {
        // startSubmission checked the input (inputProblem), so its candidate id is a uuid.
        await recordRoundStart(db, CandidateId.parse(input.candidateId), {
          applicationId: input.applicationId,
          packageSha256: input.packageSha256,
        });
      }
      return started;
    },
    recordLetter: (letter) =>
      recordDeadLetter(db, {
        candidateId: letter.candidateId,
        kind: "pipeline.job",
        subject: `application:${letter.applicationId}`,
        reasonCode: letter.reasonCode,
        attempts: letter.attempts,
        idempotencyKey: letter.idempotencyKey,
      }),
  };
}

// One span around an answer step (OBS-001). A throw marks it as an error by class name only: a
// database error's message may quote an answer.
async function spanned<T>(name: string, body: (span: Span) => Promise<T>): Promise<T> {
  return trace.getTracer("@northstar/worker").startActiveSpan(name, async (span) => {
    try {
      return await body(span);
    } catch (error) {
      span.setStatus({
        code: SpanStatusCode.ERROR,
        message: error instanceof Error ? error.constructor.name : "Unknown",
      });
      throw error;
    } finally {
      span.end();
    }
  });
}

// The verification wait's pick for an email with several codes or links (NS-194, VER-003): the
// `verification-extract` route turned on, through one Claude gateway per candidate behind the
// stored `agent:verification-extract` switch, the `anthropic` breaker and the spend cap. The model
// answers an index only; the catcher keeps the code or link in its secret, checks a chosen link
// with `checkLink`, and turns a refusal, a held-back call or a transport error into the same
// handoff as before. On by default: the switch on Status turns it off.
// The pick the account steps get (NS-194): only with a Claude key; without one an email with
// several codes or links goes to Paul, as before.
export function verificationPickFor(
  db: Db,
  drafting: DraftingLlm | null | undefined,
  client?: MessagesClient,
): VerificationPortDeps["pick"] {
  return drafting ? verificationPickPort(db, drafting, client) : undefined;
}

export function verificationPickPort(
  db: Db,
  llm: DraftingLlm,
  client: MessagesClient = createAnthropicClient(llm.llm),
): NonNullable<VerificationPortDeps["pick"]> {
  const picks = new Map<CandidateId, CandidatePick>();
  return (candidateId) => {
    const known = picks.get(candidateId);
    if (known) return known;
    const gateway = createLlmGateway({
      client,
      now: () => performance.now(),
      guard: {
        isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
        acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
        report: async (dependency, outcome, probeToken) => {
          await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
        },
      },
      budget: { caps: llm.budget, meter: dbSpendMeter(db, () => candidateId) },
    });
    const pick = modelPick({ gateway, enabled: true });
    picks.set(candidateId, pick);
    return pick;
  };
}

// The tailor step's rewording (NS-187, TLR-001): tailorWithModel turned on, through one Claude
// gateway per candidate behind the stored `agent:resume-tailor` switch, the `anthropic` breaker
// and the spend cap, at most MAX_TAILOR_REWORDS_PER_DAY calls a UTC day (counted from llm_spend
// before each call, so runs at the same time can go a few over). tailorForJob keeps the
// deterministic resume unless every check holds.
export const MAX_TAILOR_REWORDS_PER_DAY = 20;
// Drafts read again with the job-extract route (NS-374 item 32): one Claude gateway per candidate
// behind the stored `agent:job-extract` switch, the `anthropic` breaker and the spend cap, at most
// MAX_DRAFT_EXTRACTS_PER_DAY `job-extract` calls a UTC day (counted with `jobs add`'s).
export function draftExtractStep(
  db: Db,
  llm: DraftingLlm,
  client: MessagesClient = createAnthropicClient(llm.llm),
): (candidateId: CandidateId) => Promise<DraftStep> {
  const route = jobExtractRoute();
  const gateways = new Map<CandidateId, LlmGateway>();
  return (candidateId) => {
    let gateway = gateways.get(candidateId);
    if (gateway === undefined) {
      gateway = createLlmGateway({
        client,
        now: () => performance.now(),
        guard: dbPollGuard(db, candidateId),
        budget: { caps: llm.budget, meter: dbSpendMeter(db, () => candidateId) },
      });
      gateways.set(candidateId, gateway);
    }
    const bound = gateway;
    return completeDrafts({
      newHiringThread: () => hiringThreadNew(db, candidateId),
      read: (limit) => readExtractableDrafts(db, candidateId, limit),
      extract: (input) => bound.call(route, input),
      record: (jobId, outcome) => recordDraftExtract(db, { candidateId, jobId, outcome }),
      callsToday: () => countRouteCallsToday(db, candidateId, route.name, new Date()),
      // Claude refusing one draft's request: recorded unreadable, never retried every pass.
      isRefusal: isRequestRefusal,
      candidates: () => readDedupeCandidates(db, candidateId),
    });
  };
}

const RESUME_TAILOR_ROUTE = "resume-tailor";
const REWORD_SWITCH = "agent:resume-tailor";

export function tailorRewordPort(
  db: Db,
  llm: DraftingLlm,
  client: MessagesClient = createAnthropicClient(llm.llm),
  callsToday: (candidateId: CandidateId) => Promise<number> = (candidateId) =>
    countRouteCallsToday(db, candidateId, RESUME_TAILOR_ROUTE, new Date()),
): (candidateId: CandidateId) => NonNullable<TailorRunDeps["reword"]> {
  const gateways = new Map<CandidateId, LlmGateway>();
  return (candidateId) => {
    let gateway = gateways.get(candidateId);
    if (gateway === undefined) {
      const guard: CallGuard = {
        isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
        acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
        report: async (dependency, outcome, probeToken) => {
          await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
        },
      };
      gateway = createLlmGateway({
        client,
        now: () => performance.now(),
        guard,
        budget: { caps: llm.budget, meter: dbSpendMeter(db, () => candidateId) },
      });
      gateways.set(candidateId, gateway);
    }
    const bound = gateway;
    return async (master, job, maxLines) =>
      (await callsToday(candidateId)) >= MAX_TAILOR_REWORDS_PER_DAY
        ? "capped"
        : tailorWithModel({ gateway: bound, enabled: true }, master, job, { maxLines });
  };
}

// The answer-draft step's ports (NS-281 slice 3c-2): the Claude gateway behind the stored
// `agent:answer-draft` switch, the `anthropic` breaker and the spend cap, Paul's approved stories
// and his resume's imported atoms as evidence, his reviewed voice, and the Gate's answer filing.
export function answerDraftPorts(
  db: Db,
  answers: DraftingLlm,
  // Test seams: a fake Anthropic client, or a fake model call, so no test calls the Claude API.
  seams: {
    client?: MessagesClient;
    draftWith?: (gateway: LlmGateway) => AnswerDrafterPorts["draft"];
  } = {},
): AnswerDraftStepPorts {
  const draftWith =
    seams.draftWith ??
    ((gateway: LlmGateway): AnswerDrafterPorts["draft"] =>
      (request) =>
        draftAnswer({ gateway, enabled: true }, request));
  const gatewayFor = draftingGateways(db, answers, seams.client);
  return {
    callsToday: (candidateId) =>
      countRouteCallsToday(db, candidateId, ANSWER_DRAFT_ROUTE, new Date()),
    letters: (candidateId) => readDeadLetterKeys(db, candidateId, "pipeline.answer_draft"),
    recordLetter: async (letter) => {
      const recorded = await recordDeadLetter(db, {
        candidateId: letter.candidateId,
        kind: "pipeline.answer_draft",
        subject: `application:${letter.applicationId}`,
        reasonCode: letter.reasonCode,
        attempts: 1,
        idempotencyKey: letter.idempotencyKey,
      });
      // A malformed letter is a bug here: it fails the step, which then becomes the run's letter.
      if (!recorded.ok) throw new Error(`invalid dead letter: ${recorded.error.field}`);
    },
    drafter: (candidateId): AnswerDrafterPorts => {
      const gateway = gatewayFor(candidateId);
      return {
        keys: () => readAnswerDraftKeys(db, candidateId),
        evidence: () => draftEvidence(db, candidateId),
        draft: draftWith(gateway),
        file: (input) => fileAnswerDraft(db, { ...input, candidateId }),
        // Claude refusing the request itself gives up on that question with a letter (NS-357).
        isRefusal: isRequestRefusal,
      };
    },
  };
}

// The question-confirm step's port per candidate (NS-374 item 10): one gateway per candidate,
// as for drafting, and the route on only through its stored switch.
export function confirmPorts(
  db: Db,
  drafting: DraftingLlm,
  // A fake Anthropic client in tests, so no test calls the Claude API.
  fakeClient?: MessagesClient,
): (candidateId: CandidateId) => ConfirmPort {
  const gatewayFor = draftingGateways(db, drafting, fakeClient);
  return (candidateId) => (label) =>
    // One span a call, with its outcome only (never the label): a held-back or failed call ends
    // as a plain needs-you stop, so this is where it shows (OBS-001). A throw marks the span with
    // the error's class.
    spanned("pipeline.confirm", async (span) => {
      // A stopped package is prepared again each day, so the calls a UTC day are capped, as
      // answer drafting's are. Read before the call, so runs at the same time can go a few over.
      // Over the cap nothing is asked, which keeps code's own match: the package stops for Paul.
      const today = await countRouteCallsToday(db, candidateId, QUESTION_CONFIRM_ROUTE, new Date());
      if (today >= MAX_CONFIRM_CALLS_PER_DAY) {
        span.setAttribute("northstar.confirm.outcome", "daily_limit");
        throw new ConfirmDailyLimit();
      }
      const result = await confirmQuestion(
        { gateway: gatewayFor(candidateId), enabled: true },
        label,
      );
      span.setAttribute("northstar.confirm.outcome", result.by === "model" ? "picked" : "none");
      return result;
    });
}

// The question-confirm route's name in `llm_spend` (questionConfirmRoute().name) and its daily
// call cap (NS-374 item 10): small, cheap calls, at most 3 a package.
export const QUESTION_CONFIRM_ROUTE = "question-confirm";
export const MAX_CONFIRM_CALLS_PER_DAY = 30;
// Thrown when the day's confirm calls are used up: the question stays new.
export class ConfirmDailyLimit extends Error {}

// One Claude gateway per candidate for the worker's life, for each drafting step (answers and
// cover letters each make their own), behind the stored `agent:<route>`
// switch, the `anthropic` breaker and the spend cap: spend a reply couldn't record waits in the
// gateway's own queue for the next call, so it is never lost with a short-lived gateway.
function draftingGateways(
  db: Db,
  drafting: DraftingLlm,
  // A fake Anthropic client in tests, so no test calls the Claude API.
  fakeClient?: MessagesClient,
): (candidateId: CandidateId) => LlmGateway {
  const client = fakeClient ?? createAnthropicClient(drafting.llm);
  const gateways = new Map<CandidateId, LlmGateway>();
  return (candidateId) => {
    const known = gateways.get(candidateId);
    if (known) return known;
    const guard: CallGuard = {
      isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
      acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
      report: async (dependency, outcome, probeToken) => {
        await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
      },
    };
    const gateway = createLlmGateway({
      client,
      now: () => performance.now(),
      guard,
      budget: { caps: drafting.budget, meter: dbSpendMeter(db, () => candidateId) },
    });
    gateways.set(candidateId, gateway);
    return gateway;
  };
}

// What answers and cover letters are drafted from: Paul's approved stories (their four parts,
// his own answers), his resume's imported atom quotes (never an edit) and his reviewed voice.
async function draftEvidence(db: Db, candidateId: CandidateId) {
  const [stories, profile, voice] = await Promise.all([
    readStories(db, candidateId),
    readThesisProfile(db, candidateId),
    loadVoice(db, candidateId),
  ]);
  return {
    items: [
      ...stories.map(storyEvidence),
      ...(profile?.atoms ?? []).map((a) => atomEvidence({ id: a.id, sourceQuote: a.quote })),
    ],
    voiceGuide: voice.guide ?? "",
    avoid: voice.avoid,
  };
}

// The cover-letter step's ports (NS-390 slice 3): the same gateway rules and evidence as answer
// drafts, the job's stored title and requirements, and the letter stored once per application.
export function coverLetterStepPorts(
  db: Db,
  drafting: DraftingLlm,
  // Test seams: a fake Anthropic client, or a fake model call, so no test calls the Claude API.
  seams: {
    client?: MessagesClient;
    draftWith?: (gateway: LlmGateway) => CoverLetterDrafterPorts["draft"];
  } = {},
): CoverLetterStepPorts {
  const draftWith =
    seams.draftWith ??
    ((gateway: LlmGateway): CoverLetterDrafterPorts["draft"] =>
      (request) =>
        draftCoverLetter({ gateway, enabled: true }, request));
  const gatewayFor = draftingGateways(db, drafting, seams.client);
  return {
    callsToday: (candidateId) =>
      countRouteCallsToday(db, candidateId, COVER_LETTER_ROUTE, new Date()),
    letters: (candidateId) => readDeadLetterKeys(db, candidateId, COVER_LETTER_LETTER_KIND),
    recordLetter: async (letter) => {
      const recorded = await recordDeadLetter(db, {
        candidateId: letter.candidateId,
        kind: COVER_LETTER_LETTER_KIND,
        subject: `application:${letter.applicationId}`,
        reasonCode: letter.reasonCode,
        attempts: 1,
        idempotencyKey: letter.idempotencyKey,
      });
      if (!recorded.ok) throw new Error(`invalid dead letter: ${recorded.error.field}`);
    },
    drafter: (candidateId, applicationId): CoverLetterDrafterPorts => ({
      inputs: () => readPackageInputs(db, candidateId, applicationId),
      target: async () => letterTarget(await readCoverLetterTarget(db, candidateId, applicationId)),
      evidence: () => draftEvidence(db, candidateId),
      draft: draftWith(gatewayFor(candidateId)),
      save: (letter) => saveDraftedCoverLetter(db, { ...letter, candidateId, applicationId }),
    }),
    // Claude refusing the request itself (NS-357): a letter, not a model call every day.
    isRefusal: isRequestRefusal,
    run: draftLetterForApplication,
  };
}

// The pages the starter's queue may take a job for (NS-380, NS-423): never a site whose terms
// forbid automated use, and no Oracle posting while the stored Google reads aren't set up. Its
// code sign-in needs them (`oracleStepsPorts` is unbound without them), so such a job would use a
// day's slot and Paul's approval and then never go out. Once the reads are set up, the next pass
// takes it.
export function starterMayOpen(oracleReady: boolean): (url: string) => boolean {
  return oracleWaitsForReads((url) => termsFor(url).terms !== "prohibited", oracleReady);
}

// The starter's ports (NS-280 slice 3): the queueing rule, the work reader, and starts on the
// worker's own client. `oracleReady`: whether the stored Google reads are set up (NS-423).
export function starterPorts(
  db: Db,
  featureEnv: WorkerConfig["featureEnv"],
  temporal: () => TemporalPort,
  today: () => string = () => new Date().toISOString().slice(0, 10),
  oracleReady = true,
): StarterPorts {
  return {
    // Paul's stored setting over the environment's (NS-319), read on every pass.
    setting: async (candidateId) =>
      jobPipelineSetting(await readFeatureSettings(db, candidateId), featureEnv),
    // A page the sending step would refuse is never queued (NS-380, NS-423): it would use a
    // day's slot first.
    queue: (candidateId, dailyCap) =>
      queueReadyJobs(db, candidateId, {
        dailyCap,
        mayOpen: starterMayOpen(oracleReady),
        // A Copilot page (NS-477): Paul opens it, so only its terms decide.
        allowsVisit: (url) => termsFor(url).terms !== "prohibited",
      }),
    work: (candidateId) => readPipelineWork(db, candidateId),
    startPipeline: (input, at) => startJobPipeline(temporal(), input, at),
    startSubmission: (input) => startSubmission(temporal(), input),
    today,
    recordLetter: ({ candidateId, key }) => recordDeadLetter(db, starterLetter(candidateId, key)),
    // NS-286: the record of started rounds, and a letter per approved round never started.
    recordStart: (candidateId, round) => recordRoundStart(db, candidateId, round),
    missedRounds: (candidateId) => readMissedRounds(db, candidateId),
    runKnown: (round) =>
      temporal().known(submissionWorkflowId(round.applicationId, round.packageSha256)),
    recordMissed: (candidateId, round) =>
      recordDeadLetter(db, missedRoundLetter(candidateId, round)),
    // NS-385: Paul's Try again on a submission letter starts its round again, once.
    redriveRounds: (candidateId) => readRedriveRounds(db, candidateId),
    startRedrive: (input, at) => startRedrive(temporal(), input, at),
    recordRedrive: (candidateId, round) => recordRedrive(db, { candidateId, round }),
  };
}

// The Gmail and Calendar reads' ports (NS-320 slice 3, ADR-0040): the stored grant swapped for an
// access token behind the `google_reads` switch and the `google` breaker, the master key read from
// its file for each pass only, then `funnel inbox`'s steps or interview detection with that token
// (the same code the commands run, with the stored switches, breakers and spend cap).
// Pausing Gmail and Calendar stops a pass already under way: every Gmail and Calendar read asks
// the `google_reads` switch first, so the next read after Paul pauses is held back like an open
// breaker, not only the next pass's token swap.
export function pausableReads(guard: CallGuard): CallGuard {
  return {
    ...guard,
    acquire: async (dependency) => {
      if (
        (dependency === "gmail" || dependency === "calendar") &&
        !(await guard.isOn(GOOGLE_READS_SUBSYSTEM))
      ) {
        return { allowed: false, retryAt: new Date(), lastError: "google_reads_paused" };
      }
      return guard.acquire(dependency);
    },
  };
}

export function googleReadGuard(db: Db, candidateId: CandidateId): CallGuard {
  return {
    isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
    acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
    report: async (dependency, outcome, probeToken) => {
      await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
    },
  };
}

export function googleReadsPorts(
  db: Db,
  config: Pick<WorkerConfig, "googleReads" | "draftingLlm" | "featureEnv">,
  beat: () => void,
  // `funnel inbox`'s own run; a test passes a stand-in to check the report is kept (NS-375).
  runInbox: typeof runInboxWith = runInboxWith,
): GoogleReadsPorts {
  const reads = config.googleReads;
  const guardFor = (owner: CandidateId) => googleReadGuard(db, owner);
  // One Claude gateway per candidate for the worker's life, as for answer drafts.
  const llm = config.draftingLlm;
  const client = llm === null ? null : createAnthropicClient(llm.llm);
  const gateways = new Map<CandidateId, LlmGateway>();
  const gatewayFor = (candidateId: CandidateId): LlmGateway => {
    const known = gateways.get(candidateId);
    if (known) return known;
    if (client === null || llm === null) throw new Error("NoClaudeKey");
    const gateway = createLlmGateway({
      client,
      now: () => performance.now(),
      guard: guardFor(candidateId),
      budget: { caps: llm.budget, meter: dbSpendMeter(db, () => candidateId) },
    });
    gateways.set(candidateId, gateway);
    return gateway;
  };
  // The inbox steps' starting settings, as `funnel inbox` reads them from its file.
  const env = config.featureEnv ?? {};
  const stepsFile = {
    RECRUITER_EXTRACT: env.recruiter_extract,
    RECRUITER_REPLIES: env.recruiter_replies,
    FOLLOW_UP_NUDGES: env.follow_up_nudges,
  };
  return {
    // The inbox runs without a Claude key too (NS-374 item 38), with no model.
    ready: () => reads !== null,
    access: async (candidateId) => {
      if (reads === null) throw new Error("GoogleReadsNotSetUp");
      const masterKey = await loadVaultKey({ VAULT_MASTER_KEY_FILE: reads.vaultKeyFile }, (path) =>
        readFile(path, "utf8"),
      );
      const guard = guardFor(candidateId);
      return googleReadAccess(
        {
          masterKey,
          client: reads.client,
          isOn: guard.isOn,
          breaker: { acquire: guard.acquire, report: guard.report },
          readSealed: (c) => readSealedGoogleGrant(db, c),
          markBroken: (c, grantId) =>
            markGoogleGrantBroken(db, { candidateId: c, grantId, now: new Date() }),
        },
        candidateId,
      );
    },
    run: async (what, candidateId, token) => {
      const guard = pausableReads(guardFor(candidateId));
      if (what === "interviews") {
        // Its report says where it stopped; kept, never dropped (robustness pass 2026-12-10).
        const run = await runInterviewsWith({
          db,
          candidateId,
          guard,
          access: new CalendarAccess(token.value()),
        });
        return interviewStops(run.report);
      }
      const steps = await loadInboxSteps(stepsFile, () => readFeatureSettings(db, candidateId));
      // The run's own report says which steps stopped partway (NS-375); kept, never dropped.
      const report = await runInbox({
        db,
        candidateId,
        guard,
        gateway: client === null ? null : () => gatewayFor(candidateId),
        access: new GmailAccess(token.value()),
        linkedinAlerts: reads !== null,
        steps,
      });
      return inboxStops(report);
    },
    beat,
    recordLetter: ({ candidateId, what, key, why, step }) =>
      recordDeadLetter(db, googleReadsLetter(candidateId, what, key, why, step)),
  };
}

// The writes with the stored write grant (NS-415 slice 3, ADR-0052): `funnel drafts`' and
// `funnel prep`'s own steps, the same stored records (`storedDraftsDeps`, `storedPrepWriteDeps`),
// and consent bound to the grant in place of a browser page. The grant is swapped only when an
// approved item waits (the steps ask consent only then), behind `google_writes` and the `google`
// breaker, and its token goes straight into the writer's own type inside packages/gateways.
export function googleWritesPorts(
  db: Db,
  writes: WorkerConfig["googleReads"],
  beat: () => void,
  // The approved replies and notes to write; a test passes a stand-in so it needs no stored
  // approval.
  approvedReplies?: () => Promise<readonly ApprovedDraft[]>,
): GoogleWritesPorts {
  const guardFor = (candidateId: CandidateId): CallGuard => ({
    isOn: (subsystem) => isSubsystemOn(db, candidateId, subsystem),
    acquire: (dependency) => acquireCall(db, { candidateId, dependency }),
    report: async (dependency, outcome, probeToken) => {
      await recordCallOutcome(db, { candidateId, dependency, outcome, probeToken });
    },
  });
  const grantPorts = async (candidateId: CandidateId): Promise<GoogleWritePorts> => {
    if (writes === null) throw new Error("GoogleWritesNotSetUp");
    const masterKey = await loadVaultKey({ VAULT_MASTER_KEY_FILE: writes.vaultKeyFile }, (path) =>
      readFile(path, "utf8"),
    );
    const guard = guardFor(candidateId);
    return {
      masterKey,
      client: writes.client,
      isOn: guard.isOn,
      breaker: { acquire: guard.acquire, report: guard.report },
      readSealed: (c) => readSealedGoogleWriteGrant(db, c),
      markBroken: (c, grantId) =>
        markGoogleWriteGrantBroken(db, { candidateId: c, grantId, now: new Date() }),
    };
  };
  return {
    ready: () => writes !== null,
    run: async (what, candidateId) => {
      const guard = guardFor(candidateId);
      // Set when the grant couldn't be used: the steps then stop with no write and no letter.
      // In an object: TypeScript doesn't follow a write from inside the consent closure.
      const seen: { grant: WriteGrantState | null; thrown: unknown } = {
        grant: null,
        thrown: undefined,
      };
      // Asks the stored grant for the writer's token. Anything else that fails on the way (a
      // database read) is kept and rethrown after the steps return: the steps would keep only its
      // name as a stop, but a fault must retry and end as a letter, as the reads' does.
      const tokenFrom = async <T>(ask: (ports: GoogleWritePorts) => Promise<T>): Promise<T> => {
        const ports = await portsOrUnreadable();
        try {
          return await ask(ports);
        } catch (error) {
          seen.thrown = error;
          throw error;
        }
      };
      const rethrow = () => {
        if (seen.thrown !== undefined) throw seen.thrown;
      };
      const notReady = (kind: WriteGrantState): never => {
        seen.grant = kind;
        throw new Error("WriteGrantNotReady");
      };
      // A vault key this worker can't read is a grant it can't open: one letter a run, as for the
      // reads' `grant_unreadable`, never only a stopped pass.
      const portsOrUnreadable = async (): Promise<GoogleWritePorts> => {
        try {
          return await grantPorts(candidateId);
        } catch {
          return notReady("unreadable");
        }
      };
      if (what === "gmail_drafts") {
        const report = await runDrafts({
          ...storedDraftsDeps(db, candidateId),
          ...(approvedReplies ? { approved: approvedReplies } : {}),
          consent: async () => {
            const got = await tokenFrom((ports) => storedComposeAccess(ports, candidateId));
            if (got.kind !== "ok") return notReady(got.kind);
            return storedDraftWriter(db, guard, candidateId, got.access, {
              writeReplyDraft,
              writeOutreachDraft,
            });
          },
        });
        rethrow();
        return {
          approved: report.approved,
          written: report.written + report.alreadyThere,
          stuck: report.stuck,
          // A grant without gmail.compose can't happen (the gateway keeps only exactly the two
          // scopes), but if it did, nothing was written: a stop, never a clean pass.
          stoppedBy:
            seen.grant !== null ? null : report.scopeMissing ? "ScopeMissing" : report.stoppedBy,
          // `gmail_drafts` paused reads as the grant paused: off, nothing claimed or asked.
          grant: seen.grant ?? (report.switchedOff ? "paused" : null),
        };
      }
      const report = await writePrep({
        ...storedPrepWriteDeps(db, candidateId),
        consent: async () => {
          const got = await tokenFrom((ports) => storedCalendarAccess(ports, candidateId));
          if (got.kind !== "ok") return notReady(got.kind);
          const ports = prepWriterPorts(db, guard);
          return (plan, round) =>
            writePrepPlan(ports, got.access, {
              candidateId,
              decisionId: plan.decisionId,
              requestId: plan.requestId,
              round,
            });
        },
      });
      rethrow();
      return {
        approved: report.approved,
        written: report.written,
        stuck: report.stuck,
        stoppedBy:
          seen.grant !== null ? null : report.scopeMissing ? "ScopeMissing" : report.writeStoppedBy,
        // `calendar_writes` paused reads as the grant paused: off, nothing claimed or asked.
        grant: seen.grant ?? (report.writesSwitchedOff ? "paused" : null),
      };
    },
    beat,
    recordLetter: ({ candidateId, what, key, why }) =>
      recordDeadLetter(db, googleWritesLetter(candidateId, what, key, why)),
  };
}

// The board poll's ports (NS-294): the same functions `jobs run` binds in the sources CLI
// (pollDue with the stored switches and breakers, scorePending, alertPass), scoped to the pass's
// candidate. Every read happens at call time, so a switch flipped in the app holds the next board.
export function boardPollPorts(
  db: Db,
  setting: WorkerConfig["boardPoll"],
  featureEnv: WorkerConfig["featureEnv"],
  deps: FetchDeps = fetchDeps,
  embedding: EmbeddingKey | null = null,
  drafts: ((candidateId: CandidateId) => Promise<DraftStep>) | null = null,
): BoardPollPorts {
  // One embedding client per candidate for the worker's life, so a cost the spend meter couldn't
  // take yet stays queued in it (the client keeps it until the meter does).
  const embedClients = new Map<CandidateId, EmbedClient>();
  // A setting that blocks embeddings is named once per worker process (its name, never its
  // value), as the `jobs` command names it, instead of a line every minute.
  const warned = new Set<string>();
  // Failed description reads per job (#794 item 30), across passes, for this process.
  const backfillFailures = new Map<string, { count: number; day: string }>();
  const warnOnce = (setting: string) => {
    if (warned.has(setting)) return;
    warned.add(setting);
    console.error(JSON.stringify({ level: "warn", msg: "job embeddings are waiting", setting }));
  };
  const clientFor = (candidateId: CandidateId, key: EmbeddingKey): EmbedClient => {
    const known = embedClients.get(candidateId);
    if (known) return known;
    const client = createEmbedClient({
      apiKey: key.apiKey,
      // The `agent:job-embed` switch and the `openai` breaker, on the stored switches.
      guard: dbPollGuard(db, candidateId),
      // The shared spend cap: embeddings are `low`, the first work held back.
      budget: { caps: key.budget, meter: dbSpendMeter(db, () => candidateId) },
    });
    embedClients.set(candidateId, client);
    return client;
  };
  return {
    // Descriptions read again (#794 item 30's backfill): plain reads, no key needed.
    backfill: (candidateId: CandidateId) =>
      backfillDescriptions({
        failures: backfillFailures,
        ...deps,
        guard: dbPollGuard(db, candidateId),
        read: (limit) => readDescriptionGaps(db, candidateId, limit),
        record: (gap, outcome) =>
          recordDescriptionRead(db, { candidateId, jobId: gap.jobId, ats: gap.ats, outcome }),
        now: () => new Date(),
      }),
    onBackfillError: (errorClass: string) =>
      console.error(JSON.stringify({ level: "warn", msg: "backfill pass failed", errorClass })),
    ...(drafts === null
      ? {}
      : {
          drafts,
          onDraftsError: (errorClass: string) =>
            console.error(JSON.stringify({ level: "warn", msg: "drafts pass failed", errorClass })),
        }),
    // Job embeddings (NS-355): only with an OpenAI key; Paul's setting is read every pass.
    ...(embedding === null
      ? {}
      : {
          embed: (candidateId: CandidateId) =>
            embedForPass(db, candidateId, featureEnv, embedding, clientFor, warnOnce),
          onEmbedError: (errorClass: string) =>
            console.error(
              JSON.stringify({ level: "warn", msg: "embedding pass failed", errorClass }),
            ),
        }),
    // Paul's setting in effect now (NS-351): read at the start of every pass.
    isOn: async (candidateId) =>
      boardPollOn(await readFeatureSettings(db, candidateId), featureEnv),
    alerts: setting.alerts,
    poll: (candidateId) =>
      pollDue(
        {
          ...deps,
          // Each ATS's kill switch and breaker, `source:<ats>` (RES-008, RES-002).
          guard: dbPollGuard(db, candidateId),
          // Automatic company discovery (NS-317): boards the saved postings name.
          discover: dbDiscover(
            db,
            () => candidateId,
            () => new Date(),
          ),
          store: {
            due: (now) => dueWatches(db, candidateId, now),
            candidates: () => readDedupeCandidates(db, candidateId),
            save: (input) => saveIngestedJob(db, { candidateId, ...input }),
            record: (w, now, result, next) =>
              savePollResult(db, { candidateId, watchId: w.id, now, result, next }),
            // A found board saves only postings matching Paul (NS-330).
            preferences: () => readPreferences(db, candidateId),
            // One pass at a time across `jobs run` and the worker (NS-356).
            lease: {
              take: (holder) => takePollLease(db, candidateId, holder),
              release: (holder) => releasePollLease(db, candidateId, holder),
            },
            // A board's complete listing closes the saved jobs it no longer shows (NS-426).
            observe: (channel, ids, expiry) =>
              recordJobChannel(db, candidateId, channel, ids, expiry),
            listing: (w, input) =>
              recordBoardListing(db, {
                candidateId,
                ats: w.ats,
                ...input,
                minClosedGapMs: LISTING_CLOSED_GAP_MS,
              }),
          },
        },
        new Date(),
      ),
    score: (candidateId) => scoreSavedJobs(db, candidateId),
    alertPass: (candidateId, defaults) => {
      // One clock for the pass: the read's window and every decision use the same now.
      const now = new Date();
      return alertPass(
        {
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
    },
    onAlertError: (errorClass) =>
      console.error(JSON.stringify({ level: "warn", msg: "alert pass failed", errorClass })),
    beat: () => Context.current().heartbeat(),
    recordLetter: ({ candidateId, key, step }) =>
      recordDeadLetter(db, boardPollLetter(candidateId, key, step)),
    // A failed alert or embedding pass whose letter couldn't be stored (NS-374 item 25).
    onLetterError: (errorClass) =>
      console.error(JSON.stringify({ level: "warn", msg: "step letter not recorded", errorClass })),
  };
}

// The daily discovery loop's ports (NS-382): the same seedBoards binding `jobs discover` has in
// the sources CLI, scoped to the pass's candidate. Every switch and breaker is read at call time.
export function discoverySeedPorts(
  db: Db,
  featureEnv: WorkerConfig["featureEnv"],
  deps: FetchDeps = fetchDeps,
): DiscoverySeedPorts {
  return {
    isOn: async (candidateId) =>
      discoverySeedOn(await readFeatureSettings(db, candidateId), featureEnv),
    seed: (candidateId) =>
      seedBoards({
        ...deps,
        guard: dbPollGuard(db, candidateId),
        now: () => new Date(),
        sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
        known: () => readKnownBoards(db, candidateId),
        alertCompanies: async () =>
          (await isSubsystemOn(db, candidateId, "source:feed"))
            ? (await pendingAlerts(db, candidateId, new Date())).map((l) => l.company)
            : [],
        preferences: () => readPreferences(db, candidateId),
        // Paul's setting asked again before each board, so turning it off stops a run under way.
        stillOn: async () =>
          discoverySeedOn(await readFeatureSettings(db, candidateId), featureEnv),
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
    beat: () => Context.current().heartbeat(),
    recordLetter: ({ candidateId, key }) =>
      recordDeadLetter(db, discoverySeedLetter(candidateId, key)),
  };
}

// The scoring step after saving jobs: local reposts suggested, then fit scores. Shared by the board
// poll and the job-data provider's poll (NS-527), so both reach the queue the same way.
async function scoreSavedJobs(db: Db, candidateId: CandidateId) {
  await suggestLocalReposts(db, candidateId).catch(() =>
    console.warn("Local repost check unavailable"),
  );
  return scorePending({
    preferences: () => readPreferences(db, candidateId),
    profile: () => readScoringProfile(db, candidateId),
    jobs: () => readScorableJobs(db, candidateId),
    keys: (preferenceId, profileSourceId) =>
      readScoreKeys(db, { candidateId, preferenceId, profileSourceId }),
    save: (input) => saveFitScore(db, { ...input, candidateId, now: new Date() }),
  });
}

// The job-data provider's poll ports (NS-527). A pass holds the board poll's database lease, so
// one sourcing pass runs at a time per candidate across processes (the board poll, `jobs run`
// and this) and two can never both get under the client's caps. The client reads only the
// settings file's config, the `source:jobdata` switch and breaker, and the request count kept as
// events; nothing it returns ever reaches discovery or the watchlist (terms §9.7).
export function providerPollPorts(db: Db, jobData: JobDataConfig | null): ProviderPollPorts {
  return {
    pass: async (candidateId) => {
      // A uuid, as the lease's holder column requires (one per pass).
      const holder = randomUUID();
      if (!(await takePollLease(db, candidateId, holder))) return { status: "busy" };
      try {
        return await providerPass({
          client: {
            // Never null in practice: ensureLoops starts the loop only with a config that is on.
            config: jobData ?? { on: false, apiKey: null, dailyRequests: 0, monthlyRequests: 0 },
            guard: dbPollGuard(db, candidateId),
            requests: {
              count: () => countJobDataRequests(db, candidateId),
              record: (endpoint) => recordJobDataRequest(db, { candidateId, endpoint }),
            },
            fetch: (url, init) => fetch(url, init),
          },
          preferences: () => readPreferences(db, candidateId),
          existing: () => readDedupeCandidates(db, candidateId),
          store: { save: (input) => saveIngestedJob(db, { candidateId, ...input }) },
          // The same holder renews its own lease (takePollLease's upsert).
          renew: () => takePollLease(db, candidateId, holder),
        });
      } finally {
        // A release that fails never fails a pass whose request was already sent (a retry would
        // spend another): the lease runs out on its own (POLL_LEASE_SECONDS). Its class is logged.
        await releasePollLease(db, candidateId, holder).catch((error: unknown) =>
          console.error(
            JSON.stringify({
              level: "warn",
              msg: "provider poll lease not released",
              errorClass: error instanceof Error ? error.constructor.name : "Unknown",
            }),
          ),
        );
      }
    },
    score: (candidateId) => scoreSavedJobs(db, candidateId),
    beat: () => Context.current().heartbeat(),
    recordLetter: ({ candidateId, key }) =>
      recordDeadLetter(db, providerPollLetter(candidateId, key)),
    onScoreError: (errorClass) =>
      console.error(
        JSON.stringify({ level: "warn", msg: "provider poll scoring failed", errorClass }),
      ),
  };
}

// The posting liveness loop's ports (#794 item 31): the same checkPass binding `jobs check` has in
// the sources CLI, with the same due rule (checkWindow), scoped to the pass's candidate.
export function postingCheckPorts(db: Db, deps: FetchDeps = fetchDeps): PostingCheckPorts {
  return {
    check: (candidateId) =>
      checkPass(
        {
          ...deps,
          // Each ATS's kill switch and breaker, `source:<ats>`, read at call time.
          guard: dbPollGuard(db, candidateId),
          store: {
            due: (now) => readJobsToCheck(db, candidateId, checkWindow(now)),
            record: (job, outcome) =>
              recordPostingCheck(db, { candidateId, jobId: job.jobId, ats: job.ats, outcome }),
            // A closed job's application that hasn't gone out is withdrawn (NS-218, NS-239).
            withdrawClosed: () => withdrawClosedApplications(db, candidateId),
          },
        },
        new Date(),
      ),
    beat: () => Context.current().heartbeat(),
    recordLetter: ({ candidateId, key, withdraw }) =>
      recordDeadLetter(db, postingCheckLetter(candidateId, key, withdraw)),
    // A withdraw letter that couldn't be stored: its class only (a database error quotes values).
    onLetterError: (errorClass) =>
      console.error(
        JSON.stringify({ level: "warn", msg: "posting check letter not recorded", errorClass }),
      ),
    // Provider postings past the retention window (NS-515); its own `provider.prune` span.
    prune: (candidateId) => pruneExpiredProviderPostings(db, candidateId),
    onPruneError: (errorClass) =>
      console.error(JSON.stringify({ level: "warn", msg: "provider prune failed", errorClass })),
  };
}

// The prep planning loop's ports (NS-355 slice 2): `funnel prep`'s planning over what is stored,
// with the worker's clock and no Calendar read (busy time is stored interviews and plans only).
export function prepPlanPorts(db: Db, config: PrepConfig | null): PrepPlanPorts {
  return {
    plan:
      config === null
        ? null
        : (candidateId) =>
            planPrep({ config, now: () => new Date(), ...storedPrepPorts(db, candidateId) }),
    recordLetter: ({ candidateId, key }) => recordDeadLetter(db, prepPlanLetter(candidateId, key)),
  };
}

// One embedding pass for the worker's board poll (NS-355), as `jobs` runs it after scoring: the
// setting in effect (Paul's `job_embeddings` and `duplicate_threshold`, else the file's), then
// `embedPass` over the ready jobs whose text changed. On in the file with no threshold is
// `blocked` here, never a stopped worker; nothing is sent unless the setting is on with both.
export async function embedForPass(
  db: Db,
  candidateId: CandidateId,
  featureEnv: WorkerConfig["featureEnv"],
  key: EmbeddingKey,
  clientFor: (candidateId: CandidateId, key: EmbeddingKey) => EmbedClient,
  // Told the name of the setting that blocks a pass (missing or not valid), never its value.
  onBlocked: (setting: string) => void = () => {},
): Promise<EmbedStep> {
  let state: EmbeddingSettings;
  try {
    state = embeddingSettings(
      {
        JOB_EMBEDDINGS: featureEnv.job_embeddings,
        JOB_DUPLICATE_THRESHOLD: featureEnv.duplicate_threshold,
        OPENAI_API_KEY: key.apiKey,
      },
      await readFeatureSettings(db, candidateId),
    );
  } catch (error) {
    if (error instanceof EmbeddingSettingError) {
      onBlocked(error.setting);
      return { kind: "blocked" };
    }
    throw error;
  }
  if (state.kind === "blocked") onBlocked(state.missing);
  if (state.kind !== "on") return { kind: state.kind };
  const client = clientFor(candidateId, key);
  const threshold = state.threshold;
  const report = await embedPass({
    jobs: () => readEmbeddableJobs(db, candidateId),
    hashes: (ids) => readEmbeddingHashes(db, candidateId, ids),
    embed: (texts) => client.embed(texts),
    save: async (jobId, textSha256, embedding) => {
      const saved = await saveJobEmbedding(db, { candidateId, jobId, textSha256, embedding });
      return saved.ok ? saved.value.status : "refused";
    },
    suggest: (jobId) => suggestDuplicates(db, candidateId, jobId, { threshold }),
  });
  if (report.stoppedBy !== null) return { kind: "stopped" };
  return { kind: "ran", embedded: report.embedded, suggested: report.suggested };
}
