import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import {
  abandonInterview,
  acquireCall,
  addOutreachTarget,
  addWatch,
  alertCoverage,
  alertLinkCounts,
  answerDomainSuggestion,
  canPrepareAgain,
  changeLearning,
  changeResumeTrack,
  changeWorkSample,
  confirmDuplicateSuggestion,
  connectDb,
  countLivePushSubscriptions,
  countOpenDeadLetters,
  countRouteCallsToday,
  currentResumeHash,
  currentResumeHeaderSource,
  dbSpendMeter,
  decideInterview,
  decideLearnedSkill,
  decideMailStatusProposal,
  decideQueuedThread,
  deleteGoogleGrant,
  deleteGoogleWriteGrant,
  dismissCoverLetterOffer,
  dismissDuplicateSuggestion,
  fileOutreachDraft,
  fileOutreachFollowUp,
  fileTypedAnswer,
  fillDraftJob,
  finishAccountHandoff,
  forgetNetwork,
  forgetOutreachTarget,
  hasTenantSecret,
  isSubsystemOn,
  latestFactsCheck,
  learningHistory,
  linkAlert,
  listApplications,
  listConsentRecords,
  listDuplicateSuggestions,
  listInterviews,
  listJobs,
  listOpenDeadLetters,
  listOpenHandoffs,
  listPasskeys,
  listTenants,
  listWatches,
  loadDbConfig,
  markAccountPaulOwned,
  markAppliedByHand,
  markGoogleGrantBroken,
  nextAtomForInterview,
  offerCoverLetter,
  optOutTarget,
  pageSha256,
  previewPolicy,
  putBackInQueue,
  queueJobForUser,
  readActiveResume,
  readAddress,
  readAiProjects,
  readAlertPage,
  readAlertSettings,
  readAnswerDraftKeys,
  readApplicationAnswerDrafts,
  readApplicationBlockers,
  readApplicationFileView,
  readApplicationHistories,
  readApplicationPickups,
  readApplicationProgress,
  readApplicationResume,
  readApplicationResumePdf,
  readApplicationSkipReasons,
  readApplicationStops,
  readApplicationTimeline,
  readApprovalPolicies,
  readApprovedPrepPlans,
  readApprovedReplies,
  readBankAnswer,
  readBriefTarget,
  readByHandTarget,
  readCantPrepare,
  readCareerDnaHistory,
  readCareerGrowth,
  readCheckIns,
  readCheckStopRows,
  readCompanyDomains,
  readCompanyLogoDomains,
  readConsentPolicy,
  readConsentText,
  readContact,
  readCourseExtractionState,
  readCoverLetter,
  readCurrentThesis,
  readDedupeCandidates,
  readDiagnostic,
  readDirectOnly,
  readDomainSuggestions,
  readDuplicateContext,
  readEmploymentFacts,
  readFeatureSettings,
  readFeed,
  readFeedAfter,
  readFeedNames,
  readFitWhy,
  readFootprint,
  readFunnelMessages,
  readGitHubProjects,
  readGoogleGrantStatus,
  readGoogleWriteGrantStatus,
  readGradeHistory,
  readGrowthKeysEverUsed,
  readGrowthSettings,
  readGrowthTracks,
  readHandoffFill,
  readHandoffMissingFields,
  readInboxThreads,
  readIndependentWork,
  readInterview,
  readInterviewAnswers,
  readJobApplications,
  readJobDetail,
  readJobResume,
  readJobsAtAppliedCompanies,
  readKept,
  readLastBoardScan,
  readLastSelfSearch,
  readLatestProfileScans,
  readLinkTargets,
  readLlmSpend,
  readLlmSpendByRoute,
  readLoopPasses,
  readManualRows,
  readNetworkLists,
  readNewestBankAnswers,
  readNewestVoice,
  readOpenApplicationDeadLetters,
  readOpenInterviewFor,
  readOpenJobs,
  readOpenStatusProposals,
  readOriginalOnly,
  readOutreachCompanies,
  readOutreachDraft,
  readOutreachDraftInput,
  readOutreachOutcomes,
  readOutreachTargets,
  readPackageAnswers,
  readPackageCoverLetter,
  readPackageInputs,
  readPackageResume,
  readPasskey,
  readPeopleAtCompanies,
  readPeopleAtJob,
  readPlainEmail,
  readPreferences,
  readPrepPlanView,
  readPressSubmitJobs,
  readProfileSettings,
  readPutBackable,
  readResumeChoices,
  readResumeTracks,
  readRun,
  readRunTelemetryRows,
  readSavedApplicationAnswers,
  readSavedJobs,
  readScorableJobs,
  readScoringProfile,
  readSealedGoogleGrant,
  readSealedGoogleWriteGrant,
  readSentApplication,
  readSetupFacts,
  readSnapshotJobs,
  readSourceAtoms,
  readSourceRoles,
  readSourceSkills,
  readStepStartedAt,
  readStoredFile,
  readStories,
  readSubmissionDurations,
  readSystemHealth,
  readTailoredResumes,
  readTailorInput,
  readThesisProfile,
  readTimeToApplyRows,
  readUdemyCourses,
  readWaitingToSend,
  readWeekPlan,
  readWeekReview,
  readWorkerHeartbeats,
  readWorkSamples,
  recordAnswer,
  recordByHandPrefill,
  recordCallOutcome,
  recordCheckIn,
  recordDeadLetter,
  recordDraftOutcome,
  recordExtensionFillEvent,
  recordFunnelEvent,
  recordHandoffPrefill,
  recordJobAddedByUser,
  recordOutreachOutcome,
  recordPasskeyUse,
  recordRescore,
  recordSelfSearch,
  recordTailorRefused,
  regradeThread,
  rememberStoryFacts,
  removeActiveResume,
  removeAiProject,
  removeCoverLetter,
  removeFromQueue,
  removePushSubscription,
  removeSavedJob,
  removeWatch,
  requeueTurnedDown,
  resolveDeadLetter,
  resolveHandoff,
  retryHandoff,
  retryWatch,
  reviewApplicationAnswer,
  reviewVoiceProfile,
  saveApplicationAnswer,
  saveApprovedStory,
  saveApprovedThesis,
  saveCareerDnaReport,
  saveCompanySnapshot,
  saveGitHubProject,
  saveGoogleGrant,
  saveGoogleWriteGrant,
  saveIngestedJob,
  savePasskey,
  savePreferences,
  saveProfileAnswer,
  saveProfileScan,
  saveTailoredResume,
  saveVoiceProfile,
  saveWeekPlan,
  saveWeekReview,
  setAddress,
  setAlertEmployerUrl,
  setAlertSettings,
  setApplicationFile,
  setApprovalPolicies,
  setCompanyDomain,
  setConsentPolicy,
  setContact,
  setCoverLetter,
  setEligibility,
  setEmploymentFacts,
  setFeaturePreset,
  setFeatureSetting,
  setFootprint,
  setGrowthSettings,
  setGrowthTracks,
  setIndependentWork,
  setKept,
  setKillSwitch,
  setManualRows,
  setNetworkImport,
  setOriginalOnly,
  setPlainEmail,
  setProfileSetting,
  setResumeChoices,
  soleCandidate,
  startInterview,
  subscribePush,
  syncAiProject,
  syncUdemyCourse,
  writeProfileImport,
} from "@northstar/db";
import {
  CHECK_TIME_WINDOW_DAYS,
  checkTimeSummary,
  effectiveFeature,
  featureEnvText,
  LATENCY_WINDOW_DAYS,
  latencySummary,
  MIN_SAMPLE,
  ONE_CLICK_SWITCH,
  pipelineMetrics,
  results,
  resumeFileName,
  TIME_TO_APPLY_WINDOW_DAYS,
  timeToApplySummary,
  usualStepMinutes,
  WORKER_STALE_SECONDS,
} from "@northstar/domain";
import { badgeTarget } from "@northstar/evidence";
import {
  backfillStop,
  buildDiagnostics,
  gmailRecords,
  mergeRecords,
  readBaselines,
  runBackfillWith,
  runTelemetry,
  telemetryWindow,
  withOutreachChannel,
} from "@northstar/funnel";
import {
  finishGoogleConnect,
  finishGoogleWriteConnect,
  googleConsentUrl,
  googleReadAccess,
  googleWriteConsentUrl,
  listVerifications,
  loadVaultKey,
  revokeGoogleGrant,
  revokeGoogleWriteGrant,
  verificationAction,
} from "@northstar/gateways";
import { createGmailClient, GmailAccess } from "@northstar/inbox";
import {
  type CallGuard,
  createAnthropicClient,
  createLlmGateway,
  type LlmGateway,
  loadLlmBudget,
  loadLlmConfig,
  routeCap,
} from "@northstar/llm";
import {
  draftableForApplication,
  missingSettingsForApplication,
  oracleWaitsForReads,
  questionsForInputs,
  queueMayOpen,
} from "@northstar/pipeline";
import {
  atomEvidence,
  draftAnswer,
  draftOutreach,
  draftProfileCopy,
  draftStoryOnce,
  draftTheses,
  importResume,
  loadVoice,
  narrativeKindOf,
  overlookedStrengths,
  pdfPageCount,
  profileExtractRoute,
  REQUIRED,
  refreshCareerDna,
  resumeBytesToText,
  SCRIPT,
  skillSha256,
  storyDraftRoute,
  storyEvidence,
  tailorForJob,
} from "@northstar/profile";
import {
  DISCOVERY_SOURCE,
  dbDiscover,
  type IngestDeps,
  ingestText,
  ingestUrl,
  jobExtractRoute,
  loadAlertConfig,
  parseTimeZone,
  readCompanySite,
  readProfileSite,
  summarizeBrief,
  termsFor,
} from "@northstar/sources";
import { accountsEndpoints } from "./accounts.js";
import { addJobEndpoint } from "./add-job.js";
import { addressEndpoints } from "./address.js";
import { fetchProjectFromLink } from "./ai-project-fetch.js";
import { aiProjectEndpoints } from "./ai-projects.js";
import { createLinkScan } from "./alert-link-scan.js";
import { alertSettingsEndpoints } from "./alert-settings.js";
import { answerEndpoints } from "./answers.js";
import { applicationFileEndpoints } from "./application-files.js";
import { dbApprovalPorts } from "./approval-ports.js";
import { ANSWERS_READ_MS, approvalEndpoints } from "./approvals.js";
import { backfillEndpoints, createBackfillRunner } from "./backfill.js";
import { byHandEndpoints } from "./by-hand.js";
import {
  type ByHandPorts as ByHandFillPorts,
  byHandFillEndpoints,
  createByHandGrants,
} from "./by-hand-fill.js";
import { cachedFor } from "./cached.js";
import { captureEndpoint } from "./capture.js";
import { captureListEndpoint } from "./capture-list.js";
import { careerDirectionsEndpoints, directionJobs } from "./career-directions.js";
import { careerDnaEndpoints } from "./career-dna.js";
import { careerDnaGrowthEndpoints } from "./career-dna-growth.js";
import { cardPublishEndpoints } from "./career-dna-publish.js";
import { cardPublishPorts, publicCardPorts } from "./career-dna-publish-ports.js";
import { careerDnaWording } from "./career-dna-wording.js";
import { careerOverlookedEndpoints } from "./career-overlooked.js";
import { careerSkillEndpoints, concurrentSkillReads, readCareerSkills } from "./career-skills.js";
import { checkTimeEndpoints } from "./check-time.js";
import { commonAnswerEndpoints, commonAnswerPorts } from "./common-answers.js";
import { companyDomainEndpoints } from "./company-domains.js";
import {
  loadApiConfig,
  loadApiRuntime,
  loadBriefSummary,
  loadExtensionTokenHash,
  loadGoogleReadsClient,
  loadGoogleWritesClient,
  loadOutreachDraft,
  loadProfileCopyDraft,
  loadPublicCareerDna,
  loadPushPublicKey,
  requirePreviewCap,
} from "./config.js";
import { consentEndpoints } from "./consent.js";
import { contactEndpoints } from "./contact.js";
import { contactHints } from "./contact-suggestion.js";
import { coursePreview } from "./course-preview.js";
import { coverLetterEndpoints } from "./cover-letter.js";
import { deadLetterEndpoints } from "./dead-letters.js";
import { diagnosticEndpoints } from "./diagnostic.js";
import { diagnosticsEndpoints } from "./diagnostics.js";
import { duplicateEndpoints } from "./duplicates.js";
import { eligibilityEndpoint } from "./eligibility.js";
import { employmentFactsEndpoints } from "./employment-facts.js";
import { evidenceEndpoints } from "./evidence.js";
import { evidenceExportPorts } from "./evidence-ports.js";
import { featureSettingsEndpoints } from "./feature-settings.js";
import { createFillArms, createMatchLimiter, fillMatchEndpoints } from "./fill-match.js";
import { footprintEndpoints } from "./footprint.js";
import { createGitHubProfileReader } from "./github-profile-read.js";
import { createGitHubReader, resolveGitHubHost } from "./github-project-fetch.js";
import { githubProjectEndpoints } from "./github-projects.js";
import { createPublicGitHub } from "./github-public.js";
import {
  CALLBACK_PATH,
  createPendingConsents,
  googleConnectEndpoints,
  WRITE_ROUTES,
  WRITES_CALLBACK_PATH,
} from "./google-connect.js";
import { growthEndpoints } from "./growth.js";
import { growthTrackEndpoints } from "./growth-tracks.js";
import { markHandoffSubmitted } from "./handoff-ports.js";
import { handoffEndpoints } from "./handoffs.js";
import { inboxEndpoints } from "./inbox.js";
import { independentWorkEndpoints } from "./independent-work.js";
import { interviewBriefEndpoints } from "./interview-brief.js";
import { interviewEndpoints } from "./interviews.js";
import { jobPreferenceEndpoints } from "./job-preferences.js";
import { jobsEndpoints } from "./jobs.js";
import { learningEndpoints } from "./learning-api.js";
import { alertCompanyLink, linkedInJobs } from "./linkedin-jobs.js";
import { importLinkedInPosting, scoreJobs } from "./linkedin-posting.js";
import { recoverLinkedInJobs } from "./linkedin-recovery.js";
import { logoEndpoints } from "./logos.js";
import { loopsEndpoints } from "./loops.js";
import { createManualScan, manualScanEndpoints } from "./manual-scan.js";
import { networkEndpoints, networkReads } from "./network.js";
import { outreachEndpoints } from "./outreach.js";
import { draftNote } from "./outreach-draft.js";
import { outreachFollowUpEndpoints } from "./outreach-follow-up.js";
import { outreachOutcomeEndpoints } from "./outreach-outcome.js";
import { packageCoverLetterEndpoints } from "./package-cover-letter.js";
import { packageResumeEndpoints } from "./package-resume.js";
import { type PasskeyStore, passkeyAssertion, passkeyEndpoints } from "./passkeys.js";
import { pipelineEndpoints } from "./pipeline.js";
import { plainEmailEndpoints } from "./plain-email.js";
import { createPrefillGrants, type PrefillPorts, prefillEndpoints } from "./prefill.js";
import { prepPlanEndpoints } from "./prep-plan-view.js";
import { createPreviewParser } from "./preview-parse.js";
import { profileAnswerEndpoints } from "./profile-answers.js";
import { draftCopy, profileCopyEndpoints } from "./profile-copy.js";
import { profileKitEndpoints } from "./profile-kit.js";
import {
  keywordJobs,
  MAX_KEYWORD_JOBS,
  profileScanEndpoints,
  profileTexts,
} from "./profile-scan.js";
import { publicBadges } from "./public-badges.js";
import { publicCardEndpoints } from "./public-card.js";
import { publicDnaEndpoints } from "./public-dna.js";
import { PREVIEW_ROUTE, previewGateway, publicDnaPorts } from "./public-dna-ports.js";
import { pushEndpoints } from "./push.js";
import { createReadMarks } from "./read-marks.js";
import { resumeChoicesEndpoints } from "./resume-choices.js";
import {
  resumeManagementEndpoints,
  resumeReadinessEndpoints,
  resumeUploadEndpoints,
} from "./resume-upload.js";
import { runEndpoints } from "./run.js";
import { pollBoards, scanAlerts } from "./scan-processes.js";
import { selfSearchEndpoints } from "./self-search.js";
import { sendForMeEndpoints } from "./send-for-me.js";
import { sentEndpoints } from "./sent.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { isRealKey, setupEndpoints } from "./setup.js";
import { spendEndpoints } from "./spend.js";
import { storyHelperEndpoints } from "./story-helper.js";
import { storyInterviewEndpoints } from "./story-interview.js";
import { latencyEndpoints } from "./submission-latency.js";
import { systemEndpoints } from "./system.js";
import { telemetryEndpoints } from "./telemetry.js";
import { thesisEndpoints } from "./thesis.js";
import { timeToApplyEndpoints } from "./time-to-apply.js";
import { trackerImportEndpoints } from "./tracker-import.js";
import { typedAnswerEndpoints } from "./typed-answers.js";
import { udemyEndpoints } from "./udemy.js";
import { vaultRevealEndpoints } from "./vault-reveal.js";
import { verificationEndpoints } from "./verification.js";
import { voiceEndpoints } from "./voice.js";
import { waitingToSendEndpoints } from "./waiting-to-send.js";
import { watchEndpoints } from "./watches.js";
import { workSampleEndpoints } from "./work-samples.js";

// Entry point for `pnpm --filter @northstar/api start`. The only place in this app that reads
// process.env. Listens on loopback only: Northstar is local first (NS-156, ADR-0018).
try {
  const config = loadApiConfig(process.env);
  // The rest of the settings this file uses, picked once by name (NS-430).
  const runtime = loadApiRuntime(process.env);
  const featureEnv = featureEnvText(process.env);
  const extensionTokenSha256 = loadExtensionTokenHash(process.env);
  // Gmail and Calendar's stored read-only grant (NS-320): its own OAuth client, or null.
  const googleReadsClient = loadGoogleReadsClient(process.env);
  // Whether the worker can use the stored Google reads: its client and the vault key's file, as
  // `loadWorkerConfig` reads them (NS-423).
  const googleReadsReady = googleReadsClient !== null && runtime.vaultKeyNamed;
  // The stored write grant's own client (NS-415, ADR-0052), never the reads or per-run one.
  const googleWritesClient = loadGoogleWritesClient(process.env);
  // The VAPID public key only (NS-193): the API never reads the private key.
  const pushPublicKey = loadPushPublicKey(process.env);
  // The interview brief's model summary (NS-283 slice 6): off unless INTERVIEW_BRIEF_SUMMARY=on.
  const briefSummaryOn = loadBriefSummary(process.env);
  // "Draft a note" to a person Paul picked (NS-538 slice 4b-3): off unless OUTREACH_DRAFT=on.
  const outreachDraftOn = loadOutreachDraft(process.env);
  // "Draft it" on the grade's text fixes (NS-558 slice 2): off unless PROFILE_COPY_DRAFT=on.
  const profileCopyDraftOn = loadProfileCopyDraft(process.env);
  const { db } = connectDb(loadDbConfig(process.env));
  // The LLM spend caps, read at startup so a bad value shows at once (NS-176, ADR-0021).
  const llmBudget = loadLlmBudget(runtime.llmCaps);
  // The public Career DNA preview (NS-540, ADR-0086): off unless PUBLIC_CAREER_DNA=on, and never
  // on without its route's own daily cap.
  const publicCareerDnaOn = loadPublicCareerDna(process.env);
  requirePreviewCap(
    publicCareerDnaOn,
    routeCap(llmBudget, "career-dna-preview"),
    isRealKey(runtime.anthropicKey),
  );
  // Paul's candidate row, looked up on the first capture (the pool connects lazily, so sign-in
  // works while Postgres is down). A failed lookup is forgotten, so the next capture tries again.
  let candidate: Promise<Awaited<ReturnType<typeof soleCandidate>>> | undefined;
  const candidateId = () => {
    candidate ??= soleCandidate(db).catch((error: unknown) => {
      candidate = undefined;
      throw error;
    });
    return candidate;
  };
  // The stored kill switches and breakers (NS-206): agent:job-extract and the anthropic breaker,
  // read from Postgres on every call. A held-back call answers 503 (capture.ts), never a 500.
  const guard: CallGuard = {
    isOn: async (subsystem) => isSubsystemOn(db, await candidateId(), subsystem),
    acquire: async (dependency) =>
      acquireCall(db, { candidateId: await candidateId(), dependency }),
    report: async (dependency, outcome, probeToken) => {
      await recordCallOutcome(db, {
        candidateId: await candidateId(),
        dependency,
        outcome,
        probeToken,
      });
    },
  };
  // Built on first use, as in `jobs add`: a posting read through an ATS API or JSON-LD needs no
  // API key, and the API starts without one.
  let gateway: LlmGateway | undefined;
  const lazyGateway: LlmGateway = {
    call: (route, input) => {
      gateway ??= createLlmGateway({
        client: createAnthropicClient(loadLlmConfig({ ANTHROPIC_API_KEY: runtime.anthropicKey })),
        now: () => performance.now(),
        guard,
        budget: {
          // The LLM spend cap (NS-176, ADR-0021): low routes pause first, fresh ones run longest.
          caps: llmBudget,
          meter: dbSpendMeter(db, candidateId),
        },
      });
      return gateway.call(route, input);
    },
  };
  // The same ingest paths as `jobs add` (packages/sources), so capture follows the same rules.
  const ingest: IngestDeps = {
    resolve: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
    fetch,
    now: () => new Date(),
    gateway: lazyGateway,
    route: jobExtractRoute(),
    store: {
      candidates: async () => readDedupeCandidates(db, await candidateId()),
      save: async (input) => saveIngestedJob(db, { candidateId: await candidateId(), ...input }),
    },
    // Automatic company discovery (NS-317): a captured page that names a job board adds it.
    discover: dbDiscover(db, candidateId, () => new Date()),
  };
  // The same scoring pass `jobs add` and `jobs prefs set` run (NS-186), on the same
  // packages/db paths: after a capture, and after a change on "What jobs you want" (NS-298).
  const scoreAll = async () => scoreJobs(db, await candidateId());
  // Extension clicks are explicit saves too, including a previously removed link.
  const rememberCapture = async (result: Awaited<ReturnType<typeof ingestUrl>>) => {
    if ("jobId" in result)
      await recordJobAddedByUser(db, { candidateId: await candidateId(), jobId: result.jobId });
    return result;
  };
  const capture = captureEndpoint({
    byLinkedIn: async (postingId, url, details) => {
      const { saved, conflict } = await importLinkedInPosting(
        db,
        await candidateId(),
        postingId,
        url,
        new Date(),
        details,
        true,
      );
      if (conflict) return { status: "refused", reason: "posting_destination_changed" };
      if (!saved) return null;
      return rememberCapture({
        ...saved,
        method: "text",
        found: Object.keys(details),
        missing: [],
        dropped: [],
        record: null,
      });
    },
    linkAlert: async (postingId, jobId, employerUrl) =>
      linkAlert(db, await candidateId(), postingId, jobId, employerUrl),
    byUrl: (url) => ingestUrl(ingest, url).then(rememberCapture),
    byText: (url, text) => ingestText(ingest, url, text).then(rememberCapture),
    score: scoreAll,
  });
  // "Paste a job link" in the app (NS-323): the same ingest paths, behind Paul's session. Only a
  // known job site's link is read; any other is saved from the description Paul pastes.
  const addJob = addJobEndpoint({
    byUrl: (url) => ingestUrl(ingest, url),
    byText: (url, text) => ingestText(ingest, url, text),
    score: scoreAll,
    job: async (jobId) => {
      const owner = await candidateId();
      const [listed, open, applications] = await Promise.all([
        listJobs(db, owner),
        readScorableJobs(db, owner),
        readJobApplications(db, owner),
      ]);
      const found = listed.find((j) => j.id === jobId);
      if (!found) return null;
      const fit = found.fit === null ? null : { score: found.fit.score, band: found.fit.band };
      return {
        title: found.title,
        company: found.company,
        fit,
        // One application per job, open or not (application_one_per_job).
        applied: applications.some((a) => a.jobId === jobId),
        // Ready and its posting not known closed: the jobs the queueing rule can still take.
        open: open.some((j) => j.id === jobId),
        draft: found.status === "draft",
      };
    },
    recordAdded: async (jobId) =>
      recordJobAddedByUser(db, { candidateId: await candidateId(), jobId }),
    pipelineOn: async () =>
      effectiveFeature(
        "job_pipeline",
        (await readFeatureSettings(db, await candidateId())).job_pipeline,
        featureEnv.job_pipeline,
      ).value === true,
  });
  // "Save every job on this page" (NS-329): the same ingest paths, one scoring pass per list.
  const captureList = captureListEndpoint({
    byUrl: (url) => ingestUrl(ingest, url).then(rememberCapture),
    byText: (url, text) => ingestText(ingest, url, text).then(rememberCapture),
    score: scoreAll,
  });
  // System Health, the feed and kill switches (NS-153), on packages/db's read paths and its one
  // kill-switch write path. A flip from the app is always Paul's (actor "user", ADR-0002).
  const system = systemEndpoints({
    health: async () => readSystemHealth(db, await candidateId()),
    stuckCount: async () => countOpenDeadLetters(db, await candidateId()),
    feedBefore: async (before, limit) => readFeed(db, await candidateId(), { before, limit }),
    feedAfter: async (after, limit) => readFeedAfter(db, await candidateId(), { after, limit }),
    // Names from Paul's own job rows only, read per page and never stored (NS-189).
    feedNames: async (aggregates) => readFeedNames(db, await candidateId(), aggregates, true),
    // system.ts sets the actor to Paul; the candidate is always the server's own.
    setSwitch: async (input) => setKillSwitch(db, { ...input, candidateId: await candidateId() }),
  });
  // The run behind a feed line (NS-154), read-only from the event log.
  const run = runEndpoints({
    readRun: async (position) => readRun(db, await candidateId(), position),
  });
  const wakeApplicationNow = async (applicationId: string): Promise<boolean> => {
    const workerDir = fileURLToPath(new URL("../../worker/", import.meta.url));
    return new Promise<boolean>((resolve) => {
      const child = spawn(
        process.execPath,
        ["--env-file-if-exists=../../.env.app", "dist/bin.js", "wake", applicationId],
        { cwd: workerDir, stdio: "ignore" },
      );
      const timer = setTimeout(() => child.kill(), 10_000);
      child.once("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
      child.once("exit", (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
    });
  };
  // NS-522 (ADR-0080): the one application armed for the extension's one-click fill, in memory.
  const fillArms = createFillArms(Date.now);
  // "Needs your hands" (NS-121) on packages/db's handoff paths. Paul's "I submitted it" moves
  // the application through transitionApplication, the one write path for status changes.
  const handoffs = handoffEndpoints({
    listOpen: async () => listOpenHandoffs(db, await candidateId()),
    missing: async () => readHandoffMissingFields(db, await candidateId()),
    resolve: async (handoffId, outcome) =>
      resolveHandoff(db, { candidateId: await candidateId(), handoffId, outcome }),
    markSubmitted: async (applicationId, idempotencyKey) =>
      markHandoffSubmitted(db, await candidateId(), applicationId, idempotencyKey),
    // Paul closed the handoff, so a one-click arm for it ends (NS-522).
    onResolved: (applicationId) => fillArms.disarm(applicationId),
    // "My account is ready" (NS-322 slice 3d-2d): only an account step's handoff, through the one
    // write path that marks the account ready and sends the application back to be prepared.
    finishAccount: async (handoffId) =>
      finishAccountHandoff(db, { candidateId: await candidateId(), handoffId }),
    // "Prepare it again" on a form's stop (NS-420): retryHandoff, which refuses one whose submit
    // was pressed unless Paul said it didn't go through.
    retry: async (handoffId, notSent) =>
      retryHandoff(db, { candidateId: await candidateId(), handoffId, notSent }),
    wake: wakeApplicationNow,
    // Pre-fill needs the extension, which needs its key (NS-432).
    extensionReady: extensionTokenSha256 !== null,
    // The card's "Fill it and open the site" needs one-click filling on (NS-602 item 4).
    oneClickOn: async () => isSubsystemOn(db, await candidateId(), ONE_CLICK_SWITCH),
  });
  const commonAnswers = commonAnswerPorts(db, candidateId, wakeApplicationNow);
  const eligibility = eligibilityEndpoint({
    save: async ({ country, answers }) => setEligibility(db, await candidateId(), country, answers),
    pickup: (qualifier, fields) =>
      commonAnswers.afterSave({ kind: "eligibility", qualifier, fields }),
  });
  const profileAnswers = profileAnswerEndpoints({
    read: async (canonicalId) =>
      (await readBankAnswer(db, await candidateId(), canonicalId))?.shortText ?? null,
    save: async (canonicalId, text) => {
      const result = await saveProfileAnswer(db, {
        candidateId: await candidateId(),
        canonicalId,
        text,
      });
      if (!result.ok) return null;
      const pickup = result.value.saved
        ? await commonAnswers.afterSave({ kind: "answer", canonicalId })
        : {};
      return { saved: result.value.saved, ...pickup };
    },
  });
  // The handoff pre-fill's read (NS-192, ADR-0029 option 2): a one-time grant from Paul's session,
  // then the extension's read of that one handoff's package, re-checked by readHandoffFill.
  const prefillPorts = {
    // A general filler handoff too (NS-411, ADR-0051): its labelled first-page values.
    readPackage: async (handoffId) => readHandoffFill(db, await candidateId(), handoffId),
    // handoff.prefilled before the package is served (NS-192 slice 3).
    recordPrefill: async (input) =>
      (await recordHandoffPrefill(db, { candidateId: await candidateId(), ...input })).ok,
    grants: createPrefillGrants(Date.now),
    // A pasted code ends any one-click arm for the same application (NS-522).
    onGrant: (applicationId: string) => fillArms.disarm(applicationId),
  } satisfies PrefillPorts;
  const prefill = prefillEndpoints(prefillPorts);
  // The by-hand fill (NS-402, ADR-0048): a one-time grant for one application stopped with
  // `apply_by_hand`, then the extension's read of Paul's stored contact, settings and banked
  // answers. Its own grant store: a handoff code never opens it, nor it the package read.
  const byHandFillPorts = {
    target: async (applicationId: string) =>
      readByHandTarget(db, await candidateId(), applicationId),
    values: async () => {
      const id = await candidateId();
      return {
        contact: await readContact(db, id),
        settings: await readProfileSettings(db, id),
        // Only answers Paul approved himself: never one a rule banked (ADR-0046, ADR-0048).
        bank: await readNewestBankAnswers(db, id, { approvedByPaulOnly: true }),
        // The official record, for date fields only (NS-512).
        positions: await readEmploymentFacts(db, id),
      };
    },
    // by_hand.prefilled before anything is served.
    recordPrefill: async (input) =>
      (await recordByHandPrefill(db, { candidateId: await candidateId(), ...input })).ok,
    grants: createByHandGrants(Date.now),
    // A Copilot page's host (NS-477): never one whose terms forbid automated use.
    allowsVisit: (host: string) => termsFor(`https://${host}/`).terms !== "prohibited",
    // A pasted code ends any one-click arm for the same application (NS-522).
    onGrant: (applicationId: string) => fillArms.disarm(applicationId),
  } satisfies ByHandFillPorts;
  const byHandFill = byHandFillEndpoints(byHandFillPorts);
  // The one-click fill (NS-522, ADR-0080 option 1): Paul's session arms one application, and the
  // extension's match serves it once, through the same reads as the pasted code.
  const fillMatch = fillMatchEndpoints({
    arms: fillArms,
    limiter: createMatchLimiter(Date.now),
    handoff: prefillPorts,
    byHand: byHandFillPorts,
    // Off until Paul turns it on (`OFF_UNTIL_TURNED_ON`); a failed read counts as off there.
    switchOn: async () => isSubsystemOn(db, await candidateId(), ONE_CLICK_SWITCH),
    // NS-523 (ADR-0083): the armed application's own files, read by hash and hashed again there.
    files: {
      read: async (sha256) => readStoredFile(db, await candidateId(), sha256),
      byHandResume: async (applicationId) => {
        const owner = await candidateId();
        const [resume, contact] = await Promise.all([
          readApplicationResume(db, owner, applicationId),
          readContact(db, owner),
        ]);
        if (resume === null || contact === null) return null;
        // Named as the by-hand download names it (`resumeFileName`), with the hash its tailored
        // version names, so the bytes are checked against it.
        return { bytes: resume.bytes, sha256: resume.pdfSha256, fileName: resumeFileName(contact) };
      },
    },
    recordArmed: async (applicationId, armKey) =>
      (
        await recordExtensionFillEvent(db, await candidateId(), {
          type: "extension.fill_armed",
          applicationId,
          armKey,
        })
      ).ok,
    recordReused: async (applicationId, armKey) => {
      const id = await candidateId();
      await recordExtensionFillEvent(db, id, {
        type: "extension.arm_reused",
        applicationId,
        armKey,
      });
      // A warning under "Needs your attention" until Paul looks (one per arm).
      await recordDeadLetter(db, {
        candidateId: id,
        kind: "extension.fill",
        subject: `application:${applicationId}`,
        reasonCode: "arm_reused",
        attempts: 1,
        idempotencyKey: `extension.fill:${applicationId}:arm_reused:${armKey}`,
      });
    },
    webOrigin: config.webOrigin,
    about: async (applicationId) => {
      const names = await readFeedNames(db, await candidateId(), [`application:${applicationId}`]);
      const found = names.get(`application:${applicationId}`);
      return { jobTitle: found?.jobTitle ?? null, company: found?.company ?? null };
    },
    recordThrottled: async (lockoutKey, misses) => {
      await recordExtensionFillEvent(db, await candidateId(), {
        type: "extension.match_throttled",
        lockoutKey,
        misses,
      });
    },
  });
  // Employer accounts (NS-124), read from the tenant registry; since NS-322 slice 5 also Paul's
  // "I already have an account here", stored under his own contact address as `user`.
  const accounts = accountsEndpoints({
    listTenants: async () => listTenants(db, await candidateId()),
    hasPassword: async (tenantKey) => hasTenantSecret(db, await candidateId(), tenantKey),
    markPaulOwned: async (tenant) => {
      const id = await candidateId();
      const contact = await readContact(db, id);
      if (!contact) return { kind: "no_contact" };
      const r = await markAccountPaulOwned(db, {
        candidateId: id,
        ...tenant,
        accountEmail: contact.email,
      });
      if (r.ok) return { kind: r.value.alreadyMarked ? "already_marked" : "marked" };
      switch (r.error.kind) {
        case "AlreadyStarted":
          return { kind: "already_started" };
        // accountTenantOf gives only a valid key and https root, so this is a bug: let it throw.
        case "InvalidTenant":
          throw new Error("markAccountPaulOwned: InvalidTenant");
      }
    },
  });
  // The consent policy and accepted notices (NS-198): a policy change is Paul's (actor `user`).
  const consent = consentEndpoints({
    readPolicy: async () => readConsentPolicy(db, await candidateId()),
    setPolicy: async (policy) => {
      await setConsentPolicy(db, { candidateId: await candidateId(), policy });
    },
    listConsents: async () => listConsentRecords(db, await candidateId()),
    readConsentText: async (recordId) => readConsentText(db, await candidateId(), recordId),
  });
  // Fresh-job alert settings on Settings → Search (NS-199 slice 3): stored over the ALERT_*
  // defaults, read here the way `jobs` reads them. A bad default fails only these two routes.
  const machineZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const alertDefaults = loadAlertConfig(process.env, machineZone);
  // Where Paul lives (NS-425), for "Your results"' week: his stored alert zone, else
  // ALERT_TIME_ZONE, else this machine's. A failed read only falls back.
  const paulZone = async (): Promise<string> => {
    const stored = await readAlertSettings(db, await candidateId()).catch(() => null);
    const zone = stored?.timeZone ? parseTimeZone(stored.timeZone) : null;
    // ALERT_TIME_ZONE on its own: another bad ALERT_* default never moves Paul's week.
    return zone ?? parseTimeZone(runtime.alertTimeZone) ?? machineZone;
  };
  const alertSettings = alertSettingsEndpoints({
    defaults: alertDefaults,
    read: async () => readAlertSettings(db, await candidateId()),
    save: async (change) => setAlertSettings(db, { candidateId: await candidateId(), change }),
  });
  // "What Northstar does for you" on Settings (NS-319, ADR-0035): Paul's feature settings stored
  // over the settings file's values, which stay the starting settings. Non-secret values only.
  // What runs in the background, for Status (NS-351 slice 3).
  const loops = loopsEndpoints({
    envText: featureEnv,
    readFeatures: async () => readFeatureSettings(db, await candidateId()),
    readLastBoardScan: async () => readLastBoardScan(db, await candidateId()),
    readPasses: async () => readLoopPasses(db, await candidateId()),
  });
  // How long sending takes, on the metrics page (NS-547): the session's candidate's apply ledger
  // over the window, summed by tier and site in packages/domain.
  const latency = latencyEndpoints({
    read: async () => {
      const since = new Date(Date.now() - LATENCY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      const summary = latencySummary(await readSubmissionDurations(db, await candidateId(), since));
      return { windowDays: LATENCY_WINDOW_DAYS, minSample: MIN_SAMPLE, ...summary };
    },
  });
  // Time to apply on the metrics page (NS-568, SRC-014): the session's candidate's applications
  // over the window, each stage's time summed in packages/domain, the approval wait on its own.
  const timeToApply = timeToApplyEndpoints({
    read: async () => {
      const now = new Date();
      const since = new Date(now.getTime() - TIME_TO_APPLY_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      const rows = await readTimeToApplyRows(db, await candidateId(), since);
      const summary = timeToApplySummary(rows, now);
      return { windowDays: TIME_TO_APPLY_WINDOW_DAYS, minSample: MIN_SAMPLE, ...summary };
    },
  });
  // How long a person's check takes, on the metrics page (NS-602 slice 2): the session's
  // candidate's check stops over the window, summed in packages/domain.
  const checkTime = checkTimeEndpoints({
    read: async () => {
      const since = new Date(Date.now() - CHECK_TIME_WINDOW_DAYS * 24 * 60 * 60 * 1000);
      const summary = checkTimeSummary(await readCheckStopRows(db, await candidateId(), since));
      return { windowDays: CHECK_TIME_WINDOW_DAYS, minSample: MIN_SAMPLE, ...summary };
    },
  });
  // Search diagnostics on the metrics page (NS-509): the funnel report and hypothesis board over
  // the session's candidate's stored backfill and tracker rows, as `funnel report` builds them.
  const diagnostics = diagnosticsEndpoints({
    read: async () => {
      const owner = await candidateId();
      const now = new Date();
      const [messages, manual, facts, baselines, outreachCompanies] = await Promise.all([
        readFunnelMessages(db, owner),
        readManualRows(db, owner),
        latestFactsCheck(db, owner),
        readBaselines(),
        // NS-538 slice 4c-2: records of an application Paul reached out about count as
        // `outreach` in the channel table.
        readOutreachCompanies(db, owner),
      ]);
      const { records } = mergeRecords(gmailRecords(messages, now), manual);
      return buildDiagnostics(
        records,
        baselines,
        facts,
        now,
        withOutreachChannel(records, outreachCompanies),
      );
    },
  });
  // Run telemetry (NS-546, ADR-0087): the session's candidate's own submission ledger, read now.
  const telemetry = telemetryEndpoints({
    read: async (days) => {
      const window = telemetryWindow(new Date(), days);
      const rows = await readRunTelemetryRows(db, await candidateId(), window.since);
      return runTelemetry(rows, window.days);
    },
  });
  // The failure-evidence export (NS-550, ADR-0089): read, shape, check, then record its event.
  const evidence = evidenceEndpoints(evidenceExportPorts(db, candidateId));
  const scan = createManualScan(pollBoards, scanAlerts);
  const linkScan = createLinkScan({
    now: Date.now,
    live: (session) => sessions.isLive(session),
    allowed: async () => {
      const owner = await candidateId();
      return (
        (await isSubsystemOn(db, owner, "source:feed")) &&
        (await isSubsystemOn(db, owner, "google_reads"))
      );
    },
    recover: async (context) => recoverLinkedInJobs(db, await candidateId(), context),
  });
  const manualScan = manualScanEndpoints(
    scan,
    async () => alertLinkCounts(db, await candidateId(), new Date()),
    linkScan,
  );
  const featureSettings = featureSettingsEndpoints({
    envText: featureEnv,
    read: async () => readFeatureSettings(db, await candidateId()),
    save: async (key, value) =>
      setFeatureSetting(db, { candidateId: await candidateId(), key, value }),
    choosePreset: async (preset) => {
      const result = await setFeaturePreset(db, { candidateId: await candidateId(), preset });
      // The route's schema already holds the preset to the known three.
      if (!result.ok) throw new Error("unknown preset");
      return result;
    },
  });
  // "Send applications for me" (NS-326): Paul's auto-approve rule, stored through the Gate's own
  // `setApprovalPolicies` as a whole set, behind his session; the preview is read-only.
  const sendForMe = sendForMeEndpoints({
    read: async () => readApprovalPolicies(db, await candidateId()),
    save: async (rules) => {
      const saved = await setApprovalPolicies(db, { candidateId: await candidateId(), rules });
      // The endpoint checked the rule with the same parser; a refusal here is a bug, not input.
      if (!saved.ok) throw new Error("InvalidPolicySet");
    },
    preview: async (rule) => previewPolicy(db, await candidateId(), rule),
    switchOn: async (subsystem) => isSubsystemOn(db, await candidateId(), subsystem),
    setSwitch: async (subsystem, on) => {
      const set = await setKillSwitch(db, {
        candidateId: await candidateId(),
        subsystem,
        enabled: on,
        actor: "user",
        reason: "Changed in Send applications for me",
      });
      // The subsystem is one of the domain's fixed names; a refusal here is a bug, not input.
      if (!set.ok) throw new Error("kill switch refused");
    },
  });
  // Answers Paul types for the questions an application stopped at (NS-341): the pipeline's own
  // reader of those questions, and the Gate's `answer` request filed as his. Behind his session.
  const typedAnswers = typedAnswerEndpoints({
    reuse: commonAnswers.reuse,
    saved: async (id) => readSavedApplicationAnswers(db, await candidateId(), id),
    saveNow: async (input) =>
      saveApplicationAnswer(db, { ...input, candidateId: await candidateId() }),
    wake: async (applicationId, fieldName) => {
      const candidate = await candidateId();
      const inputs = await readPackageInputs(db, candidate, applicationId);
      if (!inputs || inputs.form?.questions.some((q) => q.disclosureReview)) return false;
      const remaining = questionsForInputs(inputs, { manual: true });
      if (remaining.some((q) => q.fieldName === fieldName)) return false;
      const handoff = (await listOpenHandoffs(db, candidate)).find(
        (h) => h.applicationId === applicationId,
      );
      if (handoff) {
        // Never assert that an uncertain submission did not go through.
        const retry = await retryHandoff(db, {
          candidateId: candidate,
          handoffId: handoff.handoffId,
          notSent: false,
        });
        if (!retry.ok) return false;
      }
      return wakeApplicationNow(applicationId);
    },
    drafts: async (id) => readApplicationAnswerDrafts(db, await candidateId(), id),
    review: async (input) =>
      reviewApplicationAnswer(db, { ...input, candidateId: await candidateId() }),
    questions: async (applicationId) => {
      const qs = await draftableForApplication(
        db,
        { candidateId: await candidateId(), applicationId },
        { manual: true },
      );
      return qs.map((q) => ({
        ...q,
        kind: q.unavailableReason
          ? null
          : q.thisApplication === true
            ? "this_application"
            : narrativeKindOf(q.canonicalId),
      }));
    },
    // #794: which "Answers for application forms" answers the form waits on, by key only.
    settings: async (applicationId) =>
      missingSettingsForApplication(db, { candidateId: await candidateId(), applicationId }),
    waiting: async (applicationId) => {
      const keys = await readAnswerDraftKeys(db, await candidateId());
      return new Set(
        keys.filter((k) => k.applicationId === applicationId && k.open).map((k) => k.canonicalId),
      );
    },
    company: async (applicationId) =>
      (await readPackageInputs(db, await candidateId(), applicationId))?.companyName ?? null,
    file: async (input) => {
      const filed = await fileTypedAnswer(db, { ...input, candidateId: await candidateId() });
      return filed.ok ? { ok: true } : { ok: false, code: filed.error.kind };
    },
  });
  // "Your contact details" on Settings (NS-298 slice 1): read and saved through the same
  // `setContact` as `profile contact set`, behind Paul's session.
  const hints = contactHints();
  const contact = contactEndpoints({
    suggest: async () => {
      const owner = await candidateId();
      const current = await currentResumeHeaderSource(db, owner);
      if (!current) return undefined;
      const cached = hints.find(owner, current.hash);
      if (cached || !current.original) return cached;
      const bytes = await readStoredFile(db, owner, current.original);
      if (!bytes) return undefined;
      hints.note(owner, await resumeBytesToText(current.fileName, bytes));
      // Exclude a superseded upload and unreviewed text from a scan.
      const active = await currentResumeHeaderSource(db, owner);
      return active?.hash === current.hash ? hints.find(owner, current.hash) : undefined;
    },
    read: async () => readContact(db, await candidateId()),
    save: async (details) => {
      const result = await setContact(db, { candidateId: await candidateId(), contact: details });
      if (result.ok && result.value.saved) await commonAnswers.afterSave({ kind: "contact" });
      return result;
    },
  });
  // "Use my plain email on applications" (NS-479): Paul's choice, an event on his candidate.
  const plainEmail = plainEmailEndpoints({
    read: async () => readPlainEmail(db, await candidateId()),
    save: async (on) => setPlainEmail(db, { candidateId: await candidateId(), on }),
  });
  // "Your postal address" on Settings (NS-391, Paul's decision 5): read and saved through
  // `setAddress`, behind Paul's session.
  const address = addressEndpoints({
    read: async () => readAddress(db, await candidateId()),
    save: async (value) => {
      const result = await setAddress(db, { candidateId: await candidateId(), address: value });
      if (result.ok && result.value.saved) await commonAnswers.afterSave({ kind: "address" });
      return result;
    },
  });
  // "Where recruiters can find you" (NS-555): the profile footprint checklist, read and saved
  // through `setFootprint`, behind the session. Links are only stored, never fetched.
  const footprint = footprintEndpoints({
    read: async () => readFootprint(db, await candidateId()),
    save: async (entry) => setFootprint(db, { candidateId: await candidateId(), entry }),
  });
  // "Your profile kit" (NS-559): the approved summary and the official record, read only, the
  // same readers as the summary and work-history pages.
  const profileKit = profileKitEndpoints({
    month: () => new Date().toISOString().slice(0, 7),
    profile: async () => readThesisProfile(db, await candidateId()),
    current: async () => readCurrentThesis(db, await candidateId()),
    positions: async () => readEmploymentFacts(db, await candidateId()),
  });
  // "Search yourself" (NS-561): the candidate's last "I looked" and the reminder. Northstar never
  // runs the search itself.
  const selfSearch = selfSearchEndpoints({
    last: async () => readLastSelfSearch(db, await candidateId()),
    record: async () => recordSelfSearch(db, { candidateId: await candidateId() }),
    now: () => new Date(),
  });
  // "Your cover letter" on Settings (NS-390 slice 2a): Paul's own PDF, stored through
  // `setCoverLetter`. No package uses it until slice 2b.
  const coverLetter = coverLetterEndpoints({
    read: async () => readCoverLetter(db, await candidateId()),
    offer: async () => offerCoverLetter(db, await candidateId()),
    dismiss: async () => dismissCoverLetterOffer(db, await candidateId()),
    save: async (bytes) => setCoverLetter(db, { candidateId: await candidateId(), bytes }),
    remove: async () => removeCoverLetter(db, { candidateId: await candidateId() }),
  });
  // "Answers for application forms" on Settings (NS-298 slice 4): `profile settings set`'s own
  // checks in the endpoint, then its write path.
  const answers = answerEndpoints({
    read: async () => readProfileSettings(db, await candidateId()),
    save: async (field, value, qualifier) => {
      const result = await setProfileSetting(db, {
        candidateId: await candidateId(),
        field,
        value,
        qualifier,
      });
      if (!result.ok || !result.value.saved) return result;
      const pickup = await commonAnswers.afterSave({ kind: "setting", field, qualifier });
      return { ok: true, value: { ...result.value, ...pickup } };
    },
  });
  // "Companies to watch" on Settings (NS-298 slice 3): `jobs watch add|list|remove|retry`'s own
  // write path; the link is checked by `detectBoard` in the endpoint.
  const watches = watchEndpoints({
    list: async () => listWatches(db, await candidateId()),
    add: async (watch) =>
      addWatch(db, { candidateId: await candidateId(), now: new Date(), watch }),
    remove: async (watchId) =>
      removeWatch(db, { candidateId: await candidateId(), watchId, now: new Date() }),
    retry: async (watchId) =>
      retryWatch(db, { candidateId: await candidateId(), watchId, now: new Date() }),
    discoveryOn: async () => isSubsystemOn(db, await candidateId(), DISCOVERY_SOURCE),
    now: () => new Date(),
  });
  // "What jobs you want" on Settings (NS-298 slice 2): each field checked by `jobs prefs set`'s own
  // `applyPreference`, saved as a new version, then every open job re-scored and the re-score
  // recorded, as the CLI does.
  const jobPreferences = jobPreferenceEndpoints({
    read: async () => readPreferences(db, await candidateId()),
    save: async (values) =>
      savePreferences(db, { candidateId: await candidateId(), values, now: new Date() }),
    rescore: async (saved) => {
      const run = await scoreAll();
      if (run.status !== "done") return null;
      await recordRescore(db, {
        candidateId: await candidateId(),
        preference: saved,
        counts: run.counts,
        now: new Date(),
      });
      return run.counts.jobs;
    },
  });
  // The approval queue (NS-139): the only path to decideApprovals and undoDecision, behind
  // Paul's session, so every decision is his (ADR-0002).
  // Drafted cover letters the preview served to Paul (NS-390 slice 3): one set, shared, so the
  // Queue approves such a package only once he was shown its letter.
  const lettersRead = createReadMarks(Date.now, ANSWERS_READ_MS);
  // Outreach notes To approve served to Paul (NS-538): shared the same way with the note's route.
  const notesRead = createReadMarks(Date.now, ANSWERS_READ_MS);
  const approvals = approvalEndpoints(
    dbApprovalPorts(db, candidateId),
    Date.now,
    lettersRead,
    notesRead,
  );
  // The cover letter a waiting package sends, for the Queue's preview (NS-390 slice 2b).
  const packageCoverLetter = packageCoverLetterEndpoints(
    {
      read: async (requestId) => readPackageCoverLetter(db, await candidateId(), requestId),
    },
    lettersRead,
  );
  // The tailored resume a waiting application request sends (NS-318 slice 1), read-only.
  // Since NS-413 also each line's source, the checks it passed, and the job page's own route.
  const packageResume = packageResumeEndpoints({
    read: async (requestId) => readPackageResume(db, await candidateId(), requestId),
    readForJob: async (jobId) => readJobResume(db, await candidateId(), jobId),
    pages: pdfPageCount,
  });
  // Paul's choices for one job's resume (NS-413 slice 2): stored as ids and hashes, then the job
  // is tailored again at once, his own lines only (no rewording: no `reword` port here).
  const resumeChoices = resumeChoicesEndpoints({
    originalOnly: async () => readOriginalOnly(db, await candidateId()),
    // Even after choices made a page fail its check, so Paul can always see and change them.
    readForJob: async (jobId) =>
      readJobResume(db, await candidateId(), jobId, { evenIfRefused: true }),
    read: async (jobId) => readResumeChoices(db, await candidateId(), jobId),
    save: async (jobId, choices) => {
      const r = await setResumeChoices(db, { candidateId: await candidateId(), jobId, ...choices });
      if (r.ok) return { ok: true, changed: r.value.changed };
      return { ok: false, reason: r.error.kind === "NotFound" ? "not_found" : "invalid" };
    },
    retailor: async (jobId) => {
      const id = await candidateId();
      const run = await tailorForJob(
        {
          readInput: (job) => readTailorInput(db, id, job),
          save: (input) => saveTailoredResume(db, { ...input, candidateId: id }),
          readWork: async () => {
            const view = await readIndependentWork(db, id);
            return view === null ? null : { version: view.version, entries: view.entries };
          },
          readFacts: () => readEmploymentFacts(db, id),
          readContact: () => readContact(db, id),
          readThesis: () => readCurrentThesis(db, id),
          readChoices: (job) => readResumeChoices(db, id, job),
          readLatest: async (job) => (await readTailoredResumes(db, id, job))[0]?.resume ?? null,
          // A refused page is recorded (NS-403), so no older page goes out in its place.
          refused: async (r) => {
            await recordTailorRefused(db, {
              candidateId: id,
              jobId,
              profileSourceId: r.profileSourceId,
              pageSha256: pageSha256(r.page),
              failures: r.failures,
            });
          },
        },
        jobId,
        [],
      );
      if (run.kind === "tailored") return "tailored";
      return run.kind === "invalid" ? "invalid" : "refused";
    },
    skillId: skillSha256,
  });
  // Jobs Paul applies to himself (NS-393 slice 2): his "I applied" and the resume he uploads.
  const byHand = byHandEndpoints({
    applied: async (id) => markAppliedByHand(db, await candidateId(), id),
    resume: async (id) => readApplicationResumePdf(db, await candidateId(), id),
    fileName: async () => {
      const contact = await readContact(db, await candidateId());
      return contact ? resumeFileName(contact) : null;
    },
    // Paul applied, so a one-click arm for it ends (NS-522).
    onApplied: (applicationId) => fillArms.disarm(applicationId),
  });
  // Files a job asks for besides the resume and cover letter (#794 item 11): Paul adds them on the
  // application's page, through packages/db's own checks.
  const applicationFiles = applicationFileEndpoints({
    read: async (id) => readApplicationFileView(db, await candidateId(), id),
    save: async (input) => setApplicationFile(db, { candidateId: await candidateId(), ...input }),
  });
  // What was actually sent on an application (NS-327), read-only.
  const sent = sentEndpoints({
    read: async (id) => readSentApplication(db, await candidateId(), id),
    answers: async (requestId) => readPackageAnswers(db, await candidateId(), requestId),
  });
  // What the browser saw when a submission stopped (NS-358), read-only.
  const diagnostic = diagnosticEndpoints({
    read: async (id) => readDiagnostic(db, await candidateId(), id),
  });
  // A prep plan as the Queue shows it (NS-241 slice 6), read-only.
  const prepPlan = prepPlanEndpoints({
    read: async (requestId) => readPrepPlanView(db, await candidateId(), requestId),
  });
  // The pipeline board and application timeline (NS-168), read-only.
  const usualMinutes = cachedFor(10 * 60_000, async () =>
    usualStepMinutes(await readApplicationHistories(db, await candidateId())),
  );
  // "Add your own tracker" on the metrics page (NS-510): `funnel import`'s checks and write path.
  const tracker = trackerImportEndpoints({
    rows: async () => (await readManualRows(db, await candidateId())).length,
    save: async (input) => setManualRows(db, { candidateId: await candidateId(), ...input }),
  });
  // "People you know" (NS-531, ADR-0082): Paul's own connections export, matched by plain code
  // to his applications' companies and his past employers. Only network-write.ts writes them.
  const network = networkEndpoints({
    lists: async () => readNetworkLists(db, await candidateId()),
    save: async (input) => setNetworkImport(db, { candidateId: await candidateId(), ...input }),
    forget: async (what) => forgetNetwork(db, await candidateId(), what),
    ...networkReads({
      jobCompany: async (jobId) => {
        const detail = await readJobDetail(db, await candidateId(), jobId);
        return { found: detail !== null, company: detail?.company ?? null };
      },
      peopleAtJob: async (jobId, companyKey, limit) =>
        readPeopleAtJob(db, { candidateId: await candidateId(), jobId, companyKey, limit }),
      peopleAtCompanies: async (keys, limit) =>
        readPeopleAtCompanies(db, { candidateId: await candidateId(), keys, limit }),
      // Past employers only: people at Paul's current job are his coworkers now.
      employers: async () =>
        (await readEmploymentFacts(db, await candidateId()))
          .filter((p) => !p.current)
          .map((p) => p.employer),
      applications: async () => listApplications(db, await candidateId()),
    }),
  });
  // People Paul writes to about an application, and To approve's view of a note (NS-538,
  // ADR-0085). Only outreach-write.ts writes them.
  const outreach = outreachEndpoints(
    {
      targets: async (applicationId) => readOutreachTargets(db, await candidateId(), applicationId),
      add: async (input) => addOutreachTarget(db, { candidateId: await candidateId(), ...input }),
      optOut: async (targetId) => optOutTarget(db, await candidateId(), targetId),
      forget: async (targetId) => forgetOutreachTarget(db, await candidateId(), targetId),
      note: async (requestId) => readOutreachDraft(db, await candidateId(), requestId),
      // "Draft a note" (slice 4b-3): only while the setting is on with a real Claude key, through
      // the same gateway as capture, so agent:outreach-draft, the anthropic breaker and the spend
      // cap hold it. Drafted from the evidence answer drafts use; filed for Paul's approval.
      ...(outreachDraftOn && isRealKey(runtime.anthropicKey)
        ? {
            draftNote: (targetId: string) =>
              draftNote(
                {
                  input: async (id) => readOutreachDraftInput(db, await candidateId(), id),
                  evidence: async () => {
                    const owner = await candidateId();
                    const [stories, profile, voice] = await Promise.all([
                      readStories(db, owner),
                      readThesisProfile(db, owner),
                      loadVoice(db, owner),
                    ]);
                    return {
                      items: [
                        ...stories.map(storyEvidence),
                        ...(profile?.atoms ?? []).map((a) =>
                          atomEvidence({ id: a.id, sourceQuote: a.quote }),
                        ),
                      ],
                      voiceGuide: voice.guide ?? "",
                      avoid: voice.avoid,
                    };
                  },
                  draft: (request) =>
                    draftOutreach({ gateway: lazyGateway, enabled: true }, request),
                  file: async (note) =>
                    fileOutreachDraft(db, { candidateId: await candidateId(), note }),
                },
                targetId,
              ),
          }
        : {}),
    },
    notesRead,
  );
  // "Draft it" on the Profile grade's text fixes (NS-558 slice 2, GRD-003): only while the setting
  // is on with a real Claude key, through the same gateway as capture, so agent:profile-copy-draft,
  // the anthropic breaker and the spend cap hold it. Drafted from the evidence answer drafts use,
  // led by Paul's saved roles; nothing is stored or sent.
  const profileCopy = profileCopyEndpoints(
    profileCopyDraftOn && isRealKey(runtime.anthropicKey)
      ? (kind) =>
          draftCopy(
            {
              evidence: async () => {
                const owner = await candidateId();
                const [stories, profile, voice, preferences] = await Promise.all([
                  readStories(db, owner),
                  readThesisProfile(db, owner),
                  loadVoice(db, owner),
                  readPreferences(db, owner),
                ]);
                return {
                  items: [
                    ...stories.map(storyEvidence),
                    ...(profile?.atoms ?? []).map((a) =>
                      atomEvidence({ id: a.id, sourceQuote: a.quote }),
                    ),
                  ],
                  voiceGuide: voice.guide ?? "",
                  avoid: voice.avoid,
                  focus: (preferences?.titles ?? []).join(", "),
                };
              },
              draft: (request) =>
                draftProfileCopy({ gateway: lazyGateway, enabled: true }, request),
            },
            kind,
          )
      : undefined,
  );
  // "Draft a follow-up" (NS-538 slice 4c-3b): the one follow-up to a person, on Paul's press.
  const outreachFollowUp = outreachFollowUpEndpoints({
    file: async (targetId) =>
      fileOutreachFollowUp(db, { candidateId: await candidateId(), targetId }),
  });
  // What came of writing to someone (NS-538 slice 4c-1): Paul's word, on the timeline.
  const outreachOutcomes = outreachOutcomeEndpoints({
    record: async (targetId, outcome) =>
      recordOutreachOutcome(db, { candidateId: await candidateId(), targetId, outcome }),
    list: async (applicationId) => readOutreachOutcomes(db, await candidateId(), applicationId),
  });
  const pipeline = pipelineEndpoints({
    wake: wakeApplicationNow,
    list: async (filter) => listApplications(db, await candidateId(), filter),
    timeline: async (id) => readApplicationTimeline(db, await candidateId(), id),
    // The funnel and breakdowns (NS-208): plain code over the status histories.
    metrics: async () => pipelineMetrics(await readApplicationHistories(db, await candidateId())),
    // "Your results" (NS-414): the same histories, with this week from Monday where Paul lives.
    results: async () =>
      results(
        await readApplicationHistories(db, await candidateId()),
        new Date(),
        await paulZone(),
      ),
    // "Prepare it again" (NS-293): only Paul's signed-in path reaches it, so the move is his.
    canPrepareAgain: async (id) => canPrepareAgain(db, await candidateId(), id),
    requeue: async (id) => {
      const r = await requeueTurnedDown(db, await candidateId(), id);
      if (r.ok) return "queued";
      return r.error.kind === "NotFound" ? "not_found" : "not_turned_down";
    },
    // "Remove from queue" and "Keep" (NS-405 slice 2): only Paul's signed-in path reaches them.
    remove: async (id) => {
      const r = await removeFromQueue(db, await candidateId(), id);
      if (r.ok) return "removed";
      return r.error.kind === "NotFound" ? "not_found" : "not_in_queue";
    },
    keep: async (id, kept) => {
      const r = await setKept(db, await candidateId(), id, kept);
      if (r.ok) return r.value.changed ? "changed" : "unchanged";
      return r.error.kind === "NotFound" ? "not_found" : "not_in_queue";
    },
    kept: async (ids) => readKept(db, await candidateId(), ids),
    // "Put it back" (NS-417): only Paul's signed-in path reaches it.
    putBack: async (id) => {
      const r = await putBackInQueue(db, await candidateId(), id);
      if (r.ok) return "put_back";
      // A request it couldn't close yet: the route answers 503, and a later try closes it.
      if (r.error.kind === "StillClosing") throw new Error("still closing");
      if (r.error.kind === "PostingClosed") return "posting_closed";
      if (r.error.kind === "LinkedApplication") return "linked_application";
      return r.error.kind === "NotFound" ? "not_found" : "not_removed";
    },
    putBackable: async (ids) => readPutBackable(db, await candidateId(), ids),
    // Live progress (NS-318 slice 2b): stored facts, and the job pipeline's effective setting.
    progress: async (ids) => readApplicationProgress(db, await candidateId(), ids),
    pickups: async (eligible) => readApplicationPickups(db, await candidateId(), eligible),
    stops: async (ids) => readApplicationStops(db, await candidateId(), ids),
    failures: async (ids) => readOpenApplicationDeadLetters(db, await candidateId(), ids),
    blockers: async (ids) =>
      readApplicationBlockers(db, await candidateId(), ids, featureEnvText(process.env)),
    skipReasons: async (ids) => readApplicationSkipReasons(db, await candidateId(), ids),
    // The time-left estimate (NS-337 slice 2): when each step began, and the usual step times from
    // every application's moves, read at most every 10 minutes.
    stepStarts: async (ids) => readStepStartedAt(db, await candidateId(), ids),
    usualMinutes,
    preparing: async () =>
      effectiveFeature(
        "job_pipeline",
        (await readFeatureSettings(db, await candidateId())).job_pipeline,
        featureEnv.job_pipeline,
      ).value === true,
    // Whether the pipeline pool beats now (NS-431): readSetupFacts' running rule, so a queued
    // application never reads "Tailoring your resume" while nothing runs.
    running: async () =>
      (await readWorkerHeartbeats(db, await candidateId())).some(
        (w) => w.queue === "pipeline" && w.enabled && w.secondsSinceSeen <= WORKER_STALE_SECONDS,
      ),
  });
  // The unified job inbox (NS-165), and Paul's link or dismiss on a queued thread (NS-262).
  const inbox = inboxEndpoints({
    read: async () => readInboxThreads(db, await candidateId()),
    targets: async () => readLinkTargets(db, await candidateId()),
    decide: async (input) => decideQueuedThread(db, { candidateId: await candidateId(), ...input }),
    regrade: async (input) => regradeThread(db, { candidateId: await candidateId(), ...input }),
    // Emails that may change a status, and Paul's Confirm or Dismiss (NS-321 slice 2).
    proposals: async () => readOpenStatusProposals(db, await candidateId()),
    decideProposal: async (input) =>
      decideMailStatusProposal(db, { candidateId: await candidateId(), ...input }),
  });
  // Dead letters (NS-215, RES-007): stuck work, and Paul's retry, skip or hand-off.
  const deadLetters = deadLetterEndpoints({
    list: async () => listOpenDeadLetters(db, await candidateId()),
    names: async (subjects) => readFeedNames(db, await candidateId(), subjects, true),
    resolve: async (input) => resolveDeadLetter(db, { candidateId: await candidateId(), ...input }),
  });
  // Web push subscriptions (NS-193 slice 2, ADR-0032): Paul's browsers, behind his session.
  const push = pushEndpoints({
    publicKey: pushPublicKey,
    count: async () => countLivePushSubscriptions(db, await candidateId()),
    subscribe: async (input) => subscribePush(db, await candidateId(), input),
    unsubscribe: async (endpoint) =>
      removePushSubscription(db, await candidateId(), { endpoint }, "user"),
  });
  // Detected interviews and Paul's confirm step (NS-240 slice 5): never moves a status.
  const interviews = interviewEndpoints({
    list: async () => listInterviews(db, await candidateId()),
    names: async (aggregates) => readFeedNames(db, await candidateId(), aggregates, true),
    decide: async (input) => decideInterview(db, { candidateId: await candidateId(), ...input }),
  });
  // The interview brief (NS-283 slice 3a): read-only, built and checked from stored rows.
  const interviewBrief = interviewBriefEndpoints({
    interviews: async () => listInterviews(db, await candidateId()),
    target: async (applicationId) => readBriefTarget(db, await candidateId(), applicationId),
    jobs: async (companyId) => readSnapshotJobs(db, await candidateId(), companyId),
    profile: async () => readScoringProfile(db, await candidateId()),
    stories: async () => readStories(db, await candidateId()),
    // "Read the company's website" (slice 3c): only when Paul presses it, only a domain he
    // entered, through the same safe fetcher as captures; the page goes to the save unchanged.
    site: {
      domains: async (companyId) =>
        (await readCompanyDomains(db, await candidateId())).find((c) => c.companyId === companyId)
          ?.domains ?? [],
      read: (domain) => readCompanySite({ resolve: ingest.resolve, fetch: ingest.fetch }, domain),
      save: async (input) =>
        saveCompanySnapshot(db, { candidateId: await candidateId(), ...input }),
    },
    // "Summarize it" (slice 6): only while the setting is on, through the same gateway as
    // capture, so the agent:interview-brief-summary switch, the anthropic breaker and the spend
    // cap hold it. summarizeBrief keeps only sentences its cited lines back.
    // Without a real Claude key every press would fail, so the page doesn't offer it then.
    ...(briefSummaryOn && isRealKey(runtime.anthropicKey)
      ? { summarize: (input) => summarizeBrief({ gateway: lazyGateway, enabled: true }, input) }
      : {}),
  });
  // Company web and mail addresses on Settings (NS-369): the `jobs domains` write path.
  const companyDomains = companyDomainEndpoints({
    list: async () => readCompanyDomains(db, await candidateId()),
    set: async (input) => setCompanyDomain(db, { candidateId: await candidateId(), ...input }),
    // Suggestions for Paul to answer (NS-404 slice 2); Yes goes through setCompanyDomain.
    suggestions: async () => readDomainSuggestions(db, await candidateId()),
    answer: async (input) =>
      answerDomainSuggestion(db, { candidateId: await candidateId(), ...input }),
  });
  // The Grow tab (NS-214): check-ins, the dashboard and the weekly review, on packages/db's
  // growth write path.
  // Rebuilds Career DNA from the resume, stories, imported sources and Grow evidence (DNA-001/008).
  const refreshOwnerCareerDna = async () => {
    const owner = await candidateId();
    const result = await refreshCareerDna({
      readScoringProfile: () => readScoringProfile(db, owner),
      readThesisProfile: () => readThesisProfile(db, owner),
      readStories: () => readStories(db, owner),
      readSourceAtoms: (kind) => readSourceAtoms(db, owner, kind),
      readGrowthAtoms: () => readCareerGrowth(db, owner),
      readCareerDnaHistory: () => readCareerDnaHistory(db, owner),
      saveCareerDnaReport: (snapshot) => saveCareerDnaReport(db, { candidateId: owner, snapshot }),
    });
    return result.ok || result.error.kind === "NoProfile";
  };

  // One public GitHub client, so project syncs and profile scans share its hourly budget.
  const publicGitHub = createPublicGitHub({ resolve: resolveGitHubHost, fetch });
  // The deps and clock below are used only when no shared client is given; this one is.
  const githubReader = createGitHubReader(
    { resolve: resolveGitHubHost, fetch },
    Date.now,
    publicGitHub,
  );
  const profileScans = profileScanEndpoints({
    readGitHub: createGitHubProfileReader(publicGitHub),
    readSite: (url) => readProfileSite({ resolve: ingest.resolve, fetch: ingest.fetch }, url),
    consistencyInput: async () => {
      const id = await candidateId();
      const official = await readEmploymentFacts(db, id);
      // Each stored profile's roles as claims; a profile never imported has none.
      const claims = (
        await Promise.all(
          (["resume", "linkedin", "site"] as const).map(async (source) =>
            ((await readSourceRoles(db, id, source)) ?? []).map((r) => ({
              source,
              employer: r.employer,
              title: r.title,
              start: r.startMonth,
              end: r.endMonth,
              current: r.current,
            })),
          ),
        )
      ).flat();
      return { official, claims };
    },
    keywordInput: async () => {
      const id = await candidateId();
      const [
        listed,
        open,
        resume,
        resumeSkills,
        linkedinAtoms,
        linkedinSkills,
        siteAtoms,
        siteSkills,
      ] = await Promise.all([
        listJobs(db, id),
        readScorableJobs(db, id),
        readScoringProfile(db, id),
        readSourceSkills(db, id, "resume"),
        readSourceAtoms(db, id, "linkedin"),
        readSourceSkills(db, id, "linkedin"),
        readSourceAtoms(db, id, "site"),
        readSourceSkills(db, id, "site"),
      ]);
      return {
        jobs: keywordJobs(listed, open, MAX_KEYWORD_JOBS),
        profiles: profileTexts({
          // The resume's atoms, with its own skills only (readScoringProfile's skills add Growth's).
          resume: resume ? { atoms: resume.atoms, skills: resumeSkills } : null,
          linkedin: { atoms: linkedinAtoms, skills: linkedinSkills },
          site: { atoms: siteAtoms, skills: siteSkills },
        }),
      };
    },
    latest: async () => readLatestProfileScans(db, await candidateId()),
    history: async () => readGradeHistory(db, await candidateId()),
    save: async (scan) => {
      const saved = await saveProfileScan(db, { candidateId: await candidateId(), ...scan });
      // The audit's own findings always fit; a refusal here is a bug, answered as unavailable.
      if (!saved.ok) throw new Error(`profile scan refused: ${saved.error.kind}`);
    },
    now: () => new Date(),
  });
  const githubProjects = githubProjectEndpoints({
    list: async () => readGitHubProjects(db, await candidateId()),
    read: githubReader,
    save: async (snapshot) => saveGitHubProject(db, { candidateId: await candidateId(), snapshot }),
    refresh: refreshOwnerCareerDna,
  });

  const growth = growthEndpoints({
    now: () => new Date(),
    tracks: async () => readGrowthTracks(db, await candidateId()),
    settings: async () => readGrowthSettings(db, await candidateId()),
    plan: async (weekStart) => readWeekPlan(db, await candidateId(), weekStart),
    checkIns: async (since) => readCheckIns(db, await candidateId(), since),
    review: async (weekStart) => readWeekReview(db, await candidateId(), weekStart),
    recordCheckIn: async (input) =>
      recordCheckIn(db, { candidateId: await candidateId(), ...input }),
    saveReview: async (input) => saveWeekReview(db, { candidateId: await candidateId(), ...input }),
    refreshCareerDna: refreshOwnerCareerDna,
  });
  // Building growth tracks in the app (NS-324 slice 1): the commands' own checks, the same write
  // path as `profile growth tracks set`, `growth settings set` and `growth plan`.
  const growthTracks = growthTrackEndpoints({
    now: () => new Date(),
    tracks: async () => readGrowthTracks(db, await candidateId()),
    usedKeys: async () => readGrowthKeysEverUsed(db, await candidateId()),
    setTracks: async (tracks) => setGrowthTracks(db, { candidateId: await candidateId(), tracks }),
    settings: async () => readGrowthSettings(db, await candidateId()),
    setSettings: async (settings) =>
      setGrowthSettings(db, { candidateId: await candidateId(), settings }),
    savePlan: async (input) => saveWeekPlan(db, { candidateId: await candidateId(), ...input }),
    refreshCareerDna: refreshOwnerCareerDna,
  });
  // How Paul writes, in the app (NS-324 slice 3): the command's own measuring and write path, as
  // `profile voice --save` and `profile voice review`.
  const voice = voiceEndpoints({
    newest: async () => readNewestVoice(db, await candidateId()),
    save: async (measures) => saveVoiceProfile(db, { candidateId: await candidateId(), measures }),
    review: async (input) => reviewVoiceProfile(db, { candidateId: await candidateId(), ...input }),
  });

  // The story interview in the app (NS-324 slice 4): the same script, story-draft route, check and
  // write path as `profile interview`, through the same gateway as capture, so the
  // agent:story-draft switch, the anthropic breaker and the spend cap hold it the same way.
  // Built once: the prompt file is read at start, as for capture's route.
  const storyRoute = storyDraftRoute();
  const storyHelper = storyHelperEndpoints({
    sources: async () => {
      const owner = await candidateId();
      const [profile, stories] = await Promise.all([
        readThesisProfile(db, owner),
        readStories(db, owner),
      ]);
      return [
        ...stories.map(storyEvidence),
        ...(profile?.atoms ?? []).map((atom) =>
          atomEvidence({ id: atom.id, sourceQuote: atom.quote }),
        ),
      ];
    },
    suggest: async (input) => {
      const owner = await candidateId();
      const enabled =
        effectiveFeature(
          "answer_drafts",
          (await readFeatureSettings(db, owner)).answer_drafts,
          featureEnv.answer_drafts,
        ).value === true;
      if (
        !enabled ||
        !isRealKey(runtime.anthropicKey) ||
        (await countRouteCallsToday(db, owner, "answer-draft", new Date())) >= 10
      ) {
        return { kind: "off" };
      }
      const voice = await loadVoice(db, owner);
      return draftAnswer(
        { gateway: lazyGateway, enabled },
        { ...input, voiceGuide: voice.guide ?? "", avoid: voice.avoid },
      );
    },
    remember: async (facts) =>
      rememberStoryFacts(db, { candidateId: await candidateId(), ...facts }),
    refreshCareerDna: refreshOwnerCareerDna,
  });
  const storyInterview = storyInterviewEndpoints({
    nextAtom: async (atomId) => nextAtomForInterview(db, await candidateId(), atomId),
    openInterviewFor: async (atomId) => readOpenInterviewFor(db, await candidateId(), atomId),
    interview: async (interviewId) => readInterview(db, await candidateId(), interviewId),
    start: async (atomId, traceId) =>
      startInterview(db, { candidateId: await candidateId(), atomId, traceId }),
    answers: async (interviewId) => readInterviewAnswers(db, await candidateId(), interviewId),
    record: async (input) => {
      await recordAnswer(db, { candidateId: await candidateId(), ...input });
    },
    draft: (evidence) => draftStoryOnce({ gateway: lazyGateway, route: storyRoute }, evidence),
    draftOutcome: async (input) =>
      recordDraftOutcome(db, { candidateId: await candidateId(), ...input }),
    // The route's own version, as `profile interview` stores it.
    promptVersion: storyRoute.prompt.version,
    approve: async ({ interviewId, draft, promptVersion, model, traceId }) =>
      saveApprovedStory(db, {
        candidateId: await candidateId(),
        interviewId,
        story: {
          title: draft.title,
          situation: draft.situation.text,
          task: draft.task.text,
          action: draft.action.text,
          result: draft.result.text,
          competencies: draft.competencies,
        },
        atomIds: draft.atomIds,
        promptVersion,
        model,
        traceId,
      }),
    abandon: async (interviewId, traceId) =>
      abandonInterview(db, { candidateId: await candidateId(), interviewId, traceId }),
    stories: async () =>
      (await readStories(db, await candidateId())).map((s) => ({
        title: s.title,
        competencies: s.competencies,
        facts: storyEvidence(s).checkText ?? s.action,
      })),
    script: SCRIPT,
    required: REQUIRED,
    // The same rebuild as after a resume (NS-306): an approved story counts toward Career DNA.
    refreshCareerDna: refreshOwnerCareerDna,
    now: () => Date.now(),
    newId: () => randomUUID(),
  });

  // The one-line thesis in the app (NS-324 slice 2c): the command's own check and write path, as
  // `profile thesis set` and `profile thesis show`.
  const thesis = thesisEndpoints({
    month: () => new Date().toISOString().slice(0, 7),
    profile: async () => readThesisProfile(db, await candidateId()),
    current: async () => readCurrentThesis(db, await candidateId()),
    save: async (text, atomIds) =>
      saveApprovedThesis(db, { candidateId: await candidateId(), text, atomIds }),
    // On since NS-195 (Paul: "Turn them all on by default"), through the same gateway as capture,
    // so the agent:positioning-thesis switch, the anthropic breaker and the spend cap apply.
    draft: (profile, asOf) => draftTheses({ gateway: lazyGateway, enabled: true }, profile, asOf),
  });
  // The official employment record in the app (NS-324 slice 2b): the command's own parser, the
  // same write path as `profile facts set`.
  const employmentFacts = employmentFactsEndpoints({
    resumeRoles: async () => readSourceRoles(db, await candidateId(), "resume"),
    facts: async () => readEmploymentFacts(db, await candidateId()),
    setFacts: async (positions) =>
      setEmploymentFacts(db, { candidateId: await candidateId(), positions }),
  });
  // Independent work in the app (NS-324 slice 2a): the command's own parser, the same write path
  // as `profile work set`.
  const independentWork = independentWorkEndpoints({
    work: async () => readIndependentWork(db, await candidateId()),
    setWork: async (entries) =>
      setIndependentWork(db, { candidateId: await candidateId(), entries }),
    facts: async () => readEmploymentFacts(db, await candidateId()),
  });
  // What's set up, for the first-run checklist (NS-297): booleans only.
  // Since NS-377 also what stops an application from going out: the settings in effect (the
  // settings file's starting values by name) and whether a real Claude key is set, never its value.
  const setup = setupEndpoints({
    read: async () => readSetupFacts(db, await candidateId(), featureEnv),
    claudeKey: isRealKey(runtime.anthropicKey),
  });
  // Approved applications that can't go out now, and why (NS-384 slice 2): the same settings in
  // effect as the checklist reads, a count and a code only.
  const waitingToSend = waitingToSendEndpoints({
    read: async () => readWaitingToSend(db, await candidateId(), featureEnv),
  });
  // "Add your resume" in Settings (NS-299): the same reader and import as `profile import-resume`,
  // through the same gateway as capture, so the agent:profile-extract switch, the anthropic breaker
  // and the spend cap hold it the same way.
  const resumeUpload = resumeUploadEndpoints({
    hasClaudeKey: isRealKey(runtime.anthropicKey),
    readText: resumeBytesToText,
    runImport: async (fileName, text, original, recoverVerified) => {
      const owner = await candidateId();
      const result = await importResume(
        {
          gateway: lazyGateway,
          route: profileExtractRoute(),
          recoverVerified,
          currentHash: () => currentResumeHash(db, owner, original),
          store: (input) => writeProfileImport(db, input),
        },
        { candidateId: owner, fileName, text, ...(original ? { original } : {}) },
      );
      if (result.kind === "imported" || result.kind === "unchanged") hints.note(owner, text);
      return result;
    },
    // The same rebuild `profile import-resume` runs after an import (NS-306, DNA-008), on the same
    // stored readers: no Career DNA to build from is nothing failed.
    refreshCareerDna: refreshOwnerCareerDna,
  });
  // Model spend on Health (NS-219): the same caps and stored spend the gateway holds calls by.
  const spend = spendEndpoints({
    caps: llmBudget,
    spent: async (now) => readLlmSpend(db, await candidateId(), now),
    byRoute: async (now) => readLlmSpendByRoute(db, await candidateId(), now),
    history: async () => readApplicationHistories(db, await candidateId()),
  });
  // The Career DNA page (NS-130 slice 8): the stored history, read-only, and the report's own
  // diff wording and dimension names from packages/profile (career-dna-wording.ts).
  const wording = careerDnaWording();
  const careerDna = careerDnaEndpoints({
    history: async () => readCareerDnaHistory(db, await candidateId()),
    ...wording,
  });
  // The share card (NS-525, ADR-0081): Paul's session endpoints over the Publish Gateway's write
  // path, and the one public read, by token hash only. While share_card is off (its default) the
  // public page is a 404 and filing or publishing answers "off"; revoking and the status read work.
  const cardPublish = cardPublishEndpoints(cardPublishPorts(db, candidateId));
  const publicCard = publicCardEndpoints(publicCardPorts(db));
  // The public Career DNA preview (NS-540, ADR-0086): registered only while PUBLIC_CAREER_DNA is
  // on, so off is the same 404 as any unknown route. One parser for the process (one parse at a
  // time), and its own gateway: its own breaker and its route's cap alone, never Paul's caps.
  const previewCapUsd = routeCap(llmBudget, PREVIEW_ROUTE);
  let previewModel: LlmGateway | undefined;
  const publicDna =
    // Start-up already refused on without a cap or key; this also narrows the cap's type.
    publicCareerDnaOn && previewCapUsd !== null && isRealKey(runtime.anthropicKey)
      ? publicDnaEndpoints(
          publicDnaPorts({
            paused: async () =>
              !(await isSubsystemOn(db, await candidateId(), `agent:${PREVIEW_ROUTE}`)),
            parse: createPreviewParser(),
            // Built on first use, like the API's own gateway: the API starts without a key.
            gateway: {
              call: (route, input) => {
                previewModel ??= previewGateway({
                  client: createAnthropicClient(
                    loadLlmConfig({ ANTHROPIC_API_KEY: runtime.anthropicKey }),
                  ),
                  now: () => performance.now(),
                  guard,
                  meter: dbSpendMeter(db, candidateId),
                  capUsd: previewCapUsd,
                });
                return previewModel.call(route, input);
              },
            },
          }),
        )
      : [];
  // Directions and evidence gaps on the same page (NS-130 slice 9): the Fit Score's readers plus
  // confirmed Grow evidence, the newest report's dimensions, and Paul's growth tracks. Read-only.
  const skillsByOwner = concurrentSkillReads((id) => readCareerSkills(db, id));
  const ownerSkills = async () => skillsByOwner(await candidateId());
  const careerDirections = careerDirectionsEndpoints({
    profile: async () => (await ownerSkills()).profile,
    jobs: async () => {
      const id = await candidateId();
      const [scorable, listed] = await Promise.all([readScorableJobs(db, id), listJobs(db, id)]);
      return directionJobs(scorable, listed);
    },
    dimensions: async () => {
      const [newest] = await readCareerDnaHistory(db, await candidateId());
      return (newest?.dimensions ?? []).flatMap((d) => {
        const label = wording.labelOf(d.key);
        return label === null ? [] : [{ ...d, label }];
      });
    },
    tracks: async () => (await readGrowthTracks(db, await candidateId()))?.tracks ?? [],
    now: () => new Date(),
  });
  const careerDnaGrowth = careerDnaGrowthEndpoints({
    courses: async () => readUdemyCourses(db, await candidateId()),
    projects: async () => readAiProjects(db, await candidateId()),
    tracks: async () => readGrowthTracks(db, await candidateId()),
  });
  // Strengths the resume doesn't mention yet (NS-130 slice 15, DNA-005): the newest report's
  // cited LinkedIn and site lines that aren't on the current resume, counted. Read-only.
  const careerOverlooked = careerOverlookedEndpoints({
    strengths: async () => {
      const owner = await candidateId();
      // Four reads, not one snapshot: a reimport in between only undercounts for a moment. The
      // resume's lines are the imported quotes, as scoring cites them (not audit edits).
      const [[newest], linkedin, site, resume] = await Promise.all([
        readCareerDnaHistory(db, owner),
        readSourceAtoms(db, owner, "linkedin"),
        readSourceAtoms(db, owner, "site"),
        readThesisProfile(db, owner),
      ]);
      if (newest === undefined) return [];
      return overlookedStrengths({
        dimensions: newest.dimensions,
        linkedin,
        site,
        resumeQuotes: (resume?.atoms ?? []).map((a) => a.quote),
      });
    },
    labelOf: wording.labelOf,
  });
  // The jobs page (NS-130 slice 10): every job with its newest fit score, and the open ones
  // (ready, posting not known closed) with their remote kind. Read-only.
  const jobsPage = jobsEndpoints({
    alertCoverage: async (include) => alertCoverage(db, await candidateId(), new Date(), include),
    directOnly: async () => readDirectOnly(db, await candidateId()),
    jobs: async () => listJobs(db, await candidateId()),
    open: async () => readOpenJobs(db, await candidateId()),
    why: async (jobIds) => readFitWhy(db, { candidateId: await candidateId(), jobIds }),
    now: () => new Date(),
    // The jobs Paul added on "Add a job you found" (NS-338), whatever their status or score.
    saved: async (scope) => readSavedJobs(db, await candidateId(), scope),
    removeSaved: async (jobId) => removeSavedJob(db, { candidateId: await candidateId(), jobId }),
    // Jobs at a company Paul already applied to (NS-354): the queue skips them; the page says so.
    appliedCompanies: async () => readJobsAtAppliedCompanies(db, await candidateId()),
    duplicates: async () => readDuplicateContext(db, await candidateId()),
    // The queue's own `mayOpen`: `queueMayOpen` over the `termsFor` check the worker's starter
    // passes, so an account-wall site (Workday) and a prohibited site read alike here and there.
    cantPrepare: async (jobIds) =>
      readCantPrepare(db, await candidateId(), jobIds, {
        mayOpen: queueMayOpen((url) => termsFor(url).terms !== "prohibited"),
        // A Copilot page (NS-477): the terms check alone, as the worker's queue asks it.
        allowsVisit: (url) => termsFor(url).terms !== "prohibited",
      }),
    // NS-423: the worker's queue holds an Oracle posting back until the stored Google reads are
    // set up (the same client and vault key the worker needs); Jobs says so instead of nothing.
    needsGoogle: async (jobIds) =>
      googleReadsReady
        ? new Set<string>()
        : readCantPrepare(db, await candidateId(), jobIds, {
            mayOpen: queueMayOpen(
              oracleWaitsForReads((url) => termsFor(url).terms !== "prohibited", false),
            ),
            allowsVisit: (url) => termsFor(url).terms !== "prohibited",
          }),
    // NS-477: jobs Paul applies to himself, the extension filling the form.
    pressSubmit: async (jobIds) =>
      readPressSubmitJobs(
        db,
        await candidateId(),
        jobIds,
        (url) => termsFor(url).terms !== "prohibited",
      ),
    // "Apply to this job" (NS-293): only Paul's signed-in path reaches it, so the event is his.
    applications: async () => readJobApplications(db, await candidateId(), true),
    // One job for its own page (the job queue, slice 1): read-only.
    detail: async (jobId) => readJobDetail(db, await candidateId(), jobId),
    kept: async (ids) => readKept(db, await candidateId(), ids),
    putBackable: async (ids) => readPutBackable(db, await candidateId(), ids),
    queue: async (jobId) => {
      const r = await queueJobForUser(db, await candidateId(), jobId);
      if (r.ok) {
        const kind = r.value.replayed ? "already_added" : "added";
        return { kind, applicationId: r.value.applicationId };
      }
      if (r.error.kind === "AlreadyApplied") {
        return r.error.open
          ? { kind: "already_added", applicationId: r.error.applicationId }
          : { kind: "already_applied" };
      }
      if (r.error.kind === "LinkedApplication") return { kind: "linked_application" };
      if (r.error.kind === "JobNotReady") return { kind: "draft" };
      if (r.error.kind === "PostingClosed") return { kind: "posting_closed" };
      return { kind: "not_found" };
    },
    // "Fill it in" on a draft (NS-338 slice 3): only a draft, through setJobField (fillDraftJob).
    fill: async (input) => {
      const r = await fillDraftJob(db, { ...input, candidateId: await candidateId() });
      if (r.ok) return { kind: r.value.status };
      if (r.error.kind === "NotFound") return { kind: "not_found" };
      if (r.error.kind === "NotDraft") return { kind: "not_draft" };
      // The route's own checks pass every value setJobField takes; anything else is a fault.
      throw new Error(`fillDraftJob refused ${r.error.kind}`);
    },
    score: scoreAll,
  });
  // One set of sessions for the sign-in key and passkeys, so both open the same kind of session
  // and their failures count toward one throttle (ADR-0022).
  const sessions = createSessions(Date.now);
  // Passkey sign-in (NS-178) on packages/db's passkey write path.
  const passkeyStore: PasskeyStore = {
    list: async () => listPasskeys(db, await candidateId()),
    read: async (credentialId) => readPasskey(db, await candidateId(), credentialId),
    save: async (input) => savePasskey(db, { ...input, candidateId: await candidateId() }),
    recordUse: async (passkeyId, signCount) =>
      recordPasskeyUse(db, await candidateId(), passkeyId, signCount),
  };
  const passkeys = passkeyEndpoints({ config, sessions, now: Date.now, store: passkeyStore });
  // Paul's password reveal (NS-230, ADR-0024): a fresh passkey check on the same store, and the
  // master key read from its file for each reveal only, while the `vault` switch is on.
  const vaultKeySettings = { VAULT_MASTER_KEY_FILE: runtime.vaultKeyFile };
  const vaultReveal = vaultRevealEndpoints({
    db,
    candidateId,
    sessions,
    assertion: passkeyAssertion({ config, store: passkeyStore, now: Date.now }),
    isVaultOn: async () => isSubsystemOn(db, await candidateId(), "vault"),
    loadKey: () => loadVaultKey(vaultKeySettings, (path) => readFile(path, "utf8")),
    now: Date.now,
  });
  // Settings → "Gmail and Calendar" (NS-320 slice 2, ADR-0040): connect once and disconnect. The
  // master key is read from its file for each connect or disconnect only, as for a reveal; the
  // code is swapped and the refresh token sealed inside packages/gateways.
  const vaultKeyOrNull = () =>
    loadVaultKey(vaultKeySettings, (path) => readFile(path, "utf8")).catch(() => null);
  const googleConnect = googleConnectEndpoints({
    canConnect: googleReadsClient !== null && vaultKeySettings.VAULT_MASTER_KEY_FILE !== undefined,
    status: async () => readGoogleGrantStatus(db, await candidateId()),
    consentUrl: (at) => {
      if (googleReadsClient === null) throw new Error("GoogleReadsNotSetUp");
      return googleConsentUrl(googleReadsClient, at);
    },
    finish: async (at) => {
      const masterKey = await vaultKeyOrNull();
      if (googleReadsClient === null || masterKey === null) return "unavailable";
      const owner = await candidateId();
      const r = await finishGoogleConnect(
        {
          masterKey,
          client: googleReadsClient,
          save: async (candidate, grantId, sealed) =>
            saveGoogleGrant(db, { candidateId: candidate, grantId, sealed, now: new Date() }),
        },
        owner,
        at,
      );
      return r.kind;
    },
    disconnect: async () => {
      const masterKey = await vaultKeyOrNull();
      if (masterKey === null) return null;
      return revokeGoogleGrant(
        {
          masterKey,
          // A broken grant is revoked too (ADR-0040 item 4).
          readSealedForRevoke: (candidate) =>
            readSealedGoogleGrant(db, candidate, { includeBroken: true }),
          deleteGrant: (candidate, grantId, revoked) =>
            deleteGoogleGrant(db, { candidateId: candidate, grantId, revoked, now: new Date() }),
        },
        await candidateId(),
      );
    },
    pending: createPendingConsents(Date.now),
    redirectUri: `http://127.0.0.1:${config.port}${CALLBACK_PATH}`,
  });
  // "Read your past job emails" on the metrics page (NS-510, DX-001): `funnel backfill`'s own
  // steps with the stored read-only grant (ADR-0040, no new scope), swapped for a token inside
  // packages/gateways for each run only, behind `google_reads`, the `google` and `gmail`
  // breakers, `agent:mail-classify`, the `anthropic` breaker and the spend cap. Paul starts it.
  const readPublicBadges = publicBadges({ resolve: resolveGitHubHost, fetch });
  let mailboxReads: number[] = [];
  async function badgeMailbox() {
    if (!googleReadsClient) return "";
    const now = Date.now();
    mailboxReads = mailboxReads.filter((t) => now - t < 3600000);
    if (mailboxReads.length >= 10) return "";
    mailboxReads.push(now);
    const masterKey = await vaultKeyOrNull();
    if (!masterKey) return "";
    const access = await googleReadAccess(
      {
        masterKey,
        client: googleReadsClient,
        isOn: guard.isOn,
        breaker: { acquire: guard.acquire, report: guard.report },
        readSealed: (c) => readSealedGoogleGrant(db, c),
        markBroken: (c, grantId) =>
          markGoogleGrantBroken(db, { candidateId: c, grantId, now: new Date() }),
      },
      await candidateId(),
    );
    if (access.kind !== "ok") return "";
    return createGmailClient({
      access: new GmailAccess(access.token.value()),
      fetch,
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      random: Math.random,
      guard,
    }).profileAddress();
  }
  const backfill = createBackfillRunner({
    ready: async () => {
      if (googleReadsClient === null || vaultKeySettings.VAULT_MASTER_KEY_FILE === undefined)
        return "not_set_up";
      if (!isRealKey(runtime.anthropicKey)) return "no_key";
      const status = await readGoogleGrantStatus(db, await candidateId());
      if (!status.connected) return "not_connected";
      return status.broken ? "broken" : "ok";
    },
    run: async (options, counts) => {
      const masterKey = await vaultKeyOrNull();
      if (googleReadsClient === null || masterKey === null) return "access";
      const owner = await candidateId();
      const access = await googleReadAccess(
        {
          masterKey,
          client: googleReadsClient,
          isOn: guard.isOn,
          breaker: { acquire: guard.acquire, report: guard.report },
          readSealed: (c) => readSealedGoogleGrant(db, c),
          markBroken: (c, grantId) =>
            markGoogleGrantBroken(db, { candidateId: c, grantId, now: new Date() }),
        },
        owner,
      );
      // A pause, or the `google` breaker holding the swap back, is not something to reconnect.
      if (access.kind === "paused" || access.kind === "held_back") return "paused";
      if (access.kind !== "ok") return "access";
      await runBackfillWith(
        {
          db,
          candidateId: owner,
          guard,
          gateway: lazyGateway,
          token: access.token,
        },
        options,
        counts,
      );
      return "ran";
    },
    record: async (finished, counts, stop) =>
      recordFunnelEvent(db, {
        candidateId: await candidateId(),
        type: "funnel.backfilled",
        reason: finished ? "Gmail backfill finished" : "Gmail backfill stopped",
        payload: { ...counts, ...(stop === null ? {} : { stopped: stop }) },
      }),
    stopOf: backfillStop,
    now: () => new Date(),
  });
  // The write grant (NS-415, ADR-0052): the same steps on its own client, table, seal and callback,
  // so Paul can let Northstar put approved drafts and prep blocks in Gmail and Calendar.
  const googleWriteConnect = googleConnectEndpoints(
    {
      canConnect:
        googleWritesClient !== null && vaultKeySettings.VAULT_MASTER_KEY_FILE !== undefined,
      status: async () => readGoogleWriteGrantStatus(db, await candidateId()),
      consentUrl: (at) => {
        if (googleWritesClient === null) throw new Error("GoogleWritesNotSetUp");
        return googleWriteConsentUrl(googleWritesClient, at);
      },
      finish: async (at) => {
        const masterKey = await vaultKeyOrNull();
        if (googleWritesClient === null || masterKey === null) return "unavailable";
        const owner = await candidateId();
        const r = await finishGoogleWriteConnect(
          {
            masterKey,
            client: googleWritesClient,
            save: async (candidate, grantId, sealed) =>
              saveGoogleWriteGrant(db, {
                candidateId: candidate,
                grantId,
                sealed,
                now: new Date(),
              }),
          },
          owner,
          at,
        );
        return r.kind;
      },
      disconnect: async () => {
        const masterKey = await vaultKeyOrNull();
        if (masterKey === null) return null;
        return revokeGoogleWriteGrant(
          {
            masterKey,
            // A broken grant is revoked too (ADR-0052 item 6).
            readSealedForRevoke: (candidate) =>
              readSealedGoogleWriteGrant(db, candidate, { includeBroken: true }),
            deleteGrant: (candidate, grantId, revoked) =>
              deleteGoogleWriteGrant(db, {
                candidateId: candidate,
                grantId,
                revoked,
                now: new Date(),
              }),
          },
          await candidateId(),
        );
      },
      pending: createPendingConsents(Date.now),
      redirectUri: `http://127.0.0.1:${config.port}${WRITES_CALLBACK_PATH}`,
      // What the write loops would put in place (NS-428): the same readers they use.
      waiting: async () => {
        const candidate = await candidateId();
        const [replies, plans] = await Promise.all([
          readApprovedReplies(db, candidate),
          readApprovedPrepPlans(db, candidate),
        ]);
        return { replies: replies.length, plans: plans.length };
      },
    },
    WRITE_ROUTES,
  );
  const handler = createApi({
    config,
    sessions,
    extensionTokenSha256,
    extra: [
      capture,
      captureList,
      addJob,
      ...system,
      ...run,
      ...handoffs,
      eligibility,
      ...profileAnswers,
      ...commonAnswerEndpoints(commonAnswers),
      ...prefill,
      ...byHandFill,
      ...fillMatch,
      ...accounts,
      ...consent,
      ...alertSettings,
      ...featureSettings,
      ...loops,
      ...diagnostics,
      ...latency,
      ...timeToApply,
      ...checkTime,
      ...telemetry,
      ...evidence,
      ...manualScan,
      ...sendForMe,
      ...typedAnswers,
      ...contact,
      ...plainEmail,
      ...address,
      ...footprint,
      ...profileKit,
      ...selfSearch,
      ...coverLetter,
      ...applicationFiles,
      ...jobPreferences,
      ...watches,
      ...answers,
      ...verificationEndpoints({
        list: async () => listVerifications(await candidateId()),
        act: async (session, input) =>
          verificationAction(await candidateId(), input.id, session, input),
      }),
      ...approvals,
      ...packageResume,
      ...resumeChoices,
      ...byHand,
      ...packageCoverLetter,
      ...sent,
      ...diagnostic,
      ...prepPlan,
      ...pipeline,
      ...tracker,
      ...network,
      ...outreach,
      ...outreachOutcomes,
      ...outreachFollowUp,
      ...profileCopy,
      ...backfillEndpoints(backfill),
      ...inbox,
      ...growth,
      ...growthTracks,
      ...udemyEndpoints({
        readExtractionState: async (courseSlug) =>
          readCourseExtractionState(db, await candidateId(), courseSlug),
        syncCourse: async ({ snapshot, sectionSkills }) =>
          syncUdemyCourse(db, { candidateId: await candidateId(), snapshot, sectionSkills }),
        readCourses: async () => readUdemyCourses(db, await candidateId()),
        decideSkill: async ({ skillId, decision }) =>
          decideLearnedSkill(db, { candidateId: await candidateId(), skillId, decision }),
        refreshCareerDna: refreshOwnerCareerDna,
        ...(runtime.anthropicKey ? { llm: lazyGateway } : {}),
      }),
      ...githubProjects,
      ...learningEndpoints({
        list: async () => learningHistory(db, await candidateId()),
        change: async (input) => changeLearning(db, await candidateId(), input),
        badges: async (url, verifyMailbox) => {
          const owner = await candidateId();
          if (!badgeTarget(url)) return [];
          // Separate read under Google's existing grant, only on explicit request.
          // Neither the mailbox nor any Google credential goes to the badge provider.
          const address = verifyMailbox ? await badgeMailbox().catch(() => "") : "";
          if (verifyMailbox && !address) throw Error("Mailbox unavailable");
          return readPublicBadges(url, owner, address);
        },
        refresh: refreshOwnerCareerDna,
        ...(runtime.anthropicKey ? { llm: lazyGateway } : {}),
      }),
      coursePreview(),
      ...workSampleEndpoints({
        readText: resumeBytesToText,
        list: async () => readWorkSamples(db, await candidateId()),
        change: async (input) => changeWorkSample(db, await candidateId(), input),
        refresh: refreshOwnerCareerDna,
      }),
      ...aiProjectEndpoints({
        list: async () => readAiProjects(db, await candidateId()),
        sync: async (snapshot, options) =>
          syncAiProject(db, {
            candidateId: await candidateId(),
            snapshot,
            restoreRemoved: options?.restoreRemoved,
          }),
        remove: async (projectId) =>
          removeAiProject(db, { candidateId: await candidateId(), projectId }),
        fetchLink: (url) =>
          fetchProjectFromLink(url, {
            resolve: async (host) => (await lookup(host, { all: true })).map((a) => a.address),
            fetch,
          }),
        refreshCareerDna: refreshOwnerCareerDna,
      }),
      ...independentWork,
      ...employmentFacts,
      ...thesis,
      ...storyInterview,
      ...storyHelper,
      ...voice,
      ...careerDna,
      ...cardPublish,
      ...publicCard,
      ...publicDna,
      ...careerDnaGrowth,
      ...careerSkillEndpoints(ownerSkills),
      ...careerDirections,
      ...careerOverlooked,
      ...profileScans,
      ...jobsPage,
      alertCompanyLink(async (postingId, url) =>
        setAlertEmployerUrl(db, await candidateId(), postingId, url, new Date()),
      ),
      linkedInJobs(async (page) => {
        const owner = await candidateId();
        const [result, grant, reads, feeds] = await Promise.all([
          readAlertPage(db, owner, new Date(), page),
          readGoogleGrantStatus(db, owner),
          isSubsystemOn(db, owner, "google_reads"),
          isSubsystemOn(db, owner, "source:feed"),
        ]);
        const state = !feeds
          ? "feeds_paused"
          : !reads
            ? "reads_paused"
            : !googleReadsReady
              ? "setup"
              : !grant.connected
                ? "connect"
                : grant.broken
                  ? "reconnect"
                  : "connected";
        return { ...result, state };
      }),
      // Saved jobs that look like the same role, and "Not the same job" (NS-284).
      ...duplicateEndpoints({
        list: async () => listDuplicateSuggestions(db, await candidateId()),
        confirm: async (suggestionId) =>
          confirmDuplicateSuggestion(db, { candidateId: await candidateId(), suggestionId }),
        dismiss: async (suggestionId) =>
          dismissDuplicateSuggestion(db, { candidateId: await candidateId(), suggestionId }),
      }),
      ...deadLetters,
      ...interviews,
      ...interviewBrief,
      ...companyDomains,
      ...logoEndpoints({
        domains: async (companyName) =>
          readCompanyLogoDomains(db, await candidateId(), companyName),
      }),
      ...push,
      ...spend,
      ...setup,
      ...waitingToSend,
      ...resumeUpload,
      ...resumeReadinessEndpoints(),
      ...resumeManagementEndpoints({
        readMode: async () => readOriginalOnly(db, await candidateId()),
        saveMode: async (value) => setOriginalOnly(db, await candidateId(), value),
        tracks: async () => readResumeTracks(db, await candidateId()),
        track: async (input) => {
          const saved = await changeResumeTrack(db, await candidateId(), input);
          if (saved && input.action === "activate")
            await refreshOwnerCareerDna().catch(() => false);
          return saved;
        },
        current: async () => readActiveResume(db, await candidateId()),
        remove: async (sourceId) =>
          removeActiveResume(db, { candidateId: await candidateId(), sourceId }),
      }),
      ...passkeys,
      ...vaultReveal,
      ...googleConnect,
      ...googleWriteConnect,
    ],
  });
  const server = createServer(handler);
  server.listen(config.port, "127.0.0.1", () => {
    console.log(
      JSON.stringify({
        level: "info",
        msg: "api listening",
        port: config.port,
        extension: extensionTokenSha256 !== null,
      }),
    );
  });
} catch (error) {
  // Config errors name the setting, never its value (config.ts, packages/db's config).
  const message = error instanceof Error ? error.message : "unknown error";
  console.error(JSON.stringify({ level: "error", msg: "api did not start", reason: message }));
  process.exitCode = 1;
}
