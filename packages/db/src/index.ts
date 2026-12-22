export {
  readSavedApplicationAnswers,
  type SavedApplicationAnswer,
  saveApplicationAnswer,
} from "./application-answer-write.js";
// Public entry of @northstar/db: the schema, the status-change write path and the event reader.

// Paul's "I'm done" on an account step's handoff (NS-322 slice 3d-2c, ADR-0039 item 7).
export {
  accountRequeueKey,
  type FinishAccountRefusal,
  finishAccountHandoff,
} from "./account-handoff-write.js";
// Paul's postal address, for forms that ask for one (NS-391).
export { type AddressRefusal, readAddress, setAddress } from "./address-write.js";
// Tracked Claude Artifacts and AI project links in Grow (GRW-001, GRW-005).
export * as aiProjectSchema from "./ai-project-schema.js";
export {
  addAiProject,
  readAiProjects,
  removeAiProject,
  type StoredAiProject,
  syncAiProject,
  updateAiProject,
} from "./ai-project-write.js";
export {
  alertLinkCounts,
  knownLinkedInUrl,
  type LinkedInPosting,
  pendingLinkedInDetails,
  recordAlertLink,
  saveLinkedInJob,
  unscoredLinkedInJobs,
} from "./alert-links.js";
export { countAlertListings, readAlertPage, setAlertEmployerUrl } from "./alert-page.js";
// Paul's fresh-job alert settings, stored over the ALERT_* defaults (NS-199 slice 2).
export {
  type AlertSettingField,
  type AlertSettingsChange,
  type AlertSettingsRefusal,
  readAlertSettings,
  type StoredAlertSettings,
  type StoredQuiet,
  setAlertSettings,
} from "./alert-setting-write.js";
// Fresh-job alerts (NS-163): candidates and the per-job alert events.
export {
  type AlertCandidate,
  type AlertInput,
  ageText,
  FRESH_ALERT,
  FRESH_ALERT_HELD,
  readAlertCandidates,
  recordAlertHeld,
  recordFreshAlert,
} from "./alert-write.js";
// Answer drafts filed with the Gate and banked once approved (NS-281 slice 3).
export * as answerDraftSchema from "./answer-draft-schema.js";
export {
  type AnswerDraftInput,
  type AnswerDraftKey,
  APPROVED_ANSWER_LIMIT,
  type ApprovedAnswerDraft,
  answerRequestIds,
  type BankDraftError,
  bankApprovedAnswer,
  type EditAnswerError,
  editAnswerDraft,
  type FieldAnswer,
  type FiledAnswer,
  fileAnswerDraft,
  fileTypedAnswer,
  missingAnswerDrafts,
  readAnswerDraft,
  readAnswerDraftKeys,
  readApplicationAnswerDrafts,
  readApprovedAnswerDrafts,
  readFieldAnswers,
  reviewApplicationAnswer,
  type StoredAnswerDraft,
  type TypedAnswerError,
  type TypedAnswerInput,
} from "./answer-draft-write.js";
// Manual batch locks never change policy approval or notification rules (ADR-0067).
export { type AnswerLock, batchAnswers, setAnswerLock } from "./answer-locks.js";
export * as answerSchema from "./answer-schema.js";
export {
  BANK_KINDS,
  type BankKind,
  DRAFT_KINDS,
  type DraftKind,
  FIELD_ANSWER_ID,
} from "./answer-schema.js";
export {
  type AlreadySaved,
  type AnswerContent,
  answerContentSha256,
  type BankAnswerView,
  type DecidedByPolicy,
  type InvalidAnswer,
  readBankAnswer,
  recordAnswerReuse,
  type SaveAnswerError,
  type SaveAnswerInput,
  type StoryNotApproved,
  saveApprovedAnswer,
  saveProfileAnswer,
} from "./answer-write.js";
export { claimApplicationDigest, claimEveningDigest } from "./application-digest.js";
// Files Paul adds for one application's other upload fields (#794 item 11).
export {
  type ApplicationFileField,
  packagesWithExtraFiles,
  readApplicationFileView,
} from "./application-file-read.js";
export {
  APPLICATION_FILE_ADDED,
  type ApplicationFile,
  extraFileFields,
  readApplicationFiles,
  type SetApplicationFileRefusal,
  setApplicationFile,
} from "./application-file-write.js";
export {
  type DecisionPackageError,
  type HandoffFill,
  type HandoffLabelFill,
  type HandoffPackage,
  type HandoffPackageError,
  handoffFillTarget,
  missingPackages,
  readDecisionPackage,
  readHandoffFill,
  readHandoffPackage,
} from "./application-package-read.js";
// Stored application packages (NS-192): the package behind each application_package request.
export * as applicationPackageSchema from "./application-package-schema.js";
export {
  type ApplyLimits,
  checkApplyLimits,
  DEFAULT_APPLY_LIMITS,
  loadApplyLimits,
} from "./apply-config.js";
export * as applySchema from "./apply-schema.js";
export {
  type AtsBusy,
  CLAIM_STALE_AFTER_MS,
  type ClaimError,
  type Claimed,
  type ClaimInput,
  claimSubmission,
  DEFAULT_DAILY_CAP,
  DEFAULT_MIN_GAP_MS,
  type DiagnosticError,
  type DiagnosticInput,
  type DiagnosticView,
  type Existing,
  type HalfFinishedClaim,
  listHalfClosedClaims,
  listHalfFinishedClaims,
  listStaleClaims,
  type NotInProgress,
  type ProofInput,
  type ProofView,
  readDiagnostic,
  recordDiagnostic,
  recordNeedsHuman,
  recordSubmitPressed,
  recordSubmitted,
  type SubmissionView,
} from "./apply-write.js";
export * as approvalSchema from "./approval-schema.js";
export {
  type AlreadyDecided,
  type AlreadyUndone,
  type BatchOutcome,
  type ContentChanged,
  type DecideError,
  type DecisionView,
  decideApprovals,
  type EditError,
  type EditResult,
  type InvalidRequest,
  listPendingApprovals,
  type NotEditable,
  type NotPending,
  type PendingApproval,
  type ReasonRequired,
  type Rejected,
  type RequestError,
  type RequestResult,
  readApprovalPolicies,
  requestApproval,
  requestOfDecision,
  type SubjectAlreadyRequested,
  type SubjectMismatch,
  type SubjectReopened,
  setApprovalPolicies,
  type UndoError,
  type Undone,
  type UndoWindowClosed,
  type UndoWindowOpen,
  undoDecision,
  type VerifiedApproval,
  type VerifyError,
  verifyApproval,
  type WithdrawError,
  type WithdrawInput,
  type Withdrawn,
  type WithdrawResult,
  withdrawApproval,
} from "./approval-write.js";
export * as auditSchema from "./audit-schema.js";
// Resume audits, Paul's decisions and his edited lines (NS-190, AUD-001/002).
export {
  type AuditDecideError,
  type AuditDecideInput,
  type AuditInput,
  type AuditView,
  decideSuggestion,
  readAuditInput,
  readLatestAudit,
  rejectedKeys,
  type SaveAuditInput,
  type StoredSuggestion,
  saveResumeAudit,
} from "./audit-write.js";
export {
  readUndoableAutoApprovals,
  UNDOABLE_LIMIT,
  type UndoableAutoApproval,
} from "./auto-approved-read.js";
export {
  type ApplicationBlocker,
  AUTO_SUBMIT_BLOCKER_CODES,
  type AutoSubmitBlockerCode,
  readApplicationBlockers,
} from "./auto-submit-blocker-read.js";
// One board poll pass at a time per candidate (NS-356).
export * as boardPollLeaseSchema from "./board-poll-lease-schema.js";
export {
  POLL_LEASE_SECONDS,
  releasePollLease,
  takePollLease,
} from "./board-poll-lease-write.js";
export {
  acquireCall,
  type BreakerView,
  readBreakers,
  recordCallOutcome,
} from "./breaker-write.js";
// The by-hand fill's reads and event (NS-402, ADR-0048).
export {
  type ByHandTarget,
  readByHandTarget,
  readNewestBankAnswers,
  recordByHandPrefill,
} from "./by-hand-fill-write.js";
export {
  applicationOfferedByHand,
  BY_HAND_OFFER_CODES,
  packagesOfferedByHand,
} from "./by-hand-offered-read.js";
// Jobs Paul applies to himself (NS-393 slice 2): his "I applied" and the resume he uploads.
export {
  type AppliedByHandRefusal,
  appliedByHandKey,
  markAppliedByHand,
  readApplicationResume,
  readApplicationResumePdf,
} from "./by-hand-write.js";
export { soleCandidate } from "./candidate.js";
// The Career DNA share card's Publish Gateway (NS-525, ADR-0081): its only write path, and the
// public read for apps/api's public-card.ts.
export {
  type CardRequestError,
  type CardStatus,
  cardRequests,
  cardServing,
  countCardView,
  MAX_PUBLISHES_PER_DAY,
  type PublishError,
  type PublishResult,
  publishCard,
  readCardRequestView,
  readCardStatus,
  readLiveCardView,
  requestCardPublish,
  revokeCardLink,
  tokenSha256 as cardTokenSha256,
} from "./career-dna-publish-write.js";
export * as careerDnaSchema from "./career-dna-schema.js";
// Career DNA report history (NS-130 slice 4, DNA-008).
export {
  CAREER_DNA_HISTORY_LIMIT,
  CareerDnaSnapshot,
  readCareerDnaHistory,
  type SaveCareerDnaError,
  type StoredCareerDna,
  saveCareerDnaReport,
} from "./career-dna-write.js";
export { readCheckStopRows } from "./check-time-read.js";
// Suggested company domains Paul answers (NS-404, #313's decision).
export {
  type AnswerRefusal,
  answerDomainSuggestion,
  type DomainSuggestion,
  readDomainSuggestions,
  type SuggestionSource,
  type SuggestSkip,
  suggestCompanyDomain,
} from "./company-domain-suggest.js";
// A company's own mail domains, entered by Paul (NS-252).
export {
  type CompanyDomainRefusal,
  type CompanyDomains,
  isSharedDomain,
  normalizeDomain,
  readCompanyDomains,
  setCompanyDomain,
} from "./company-domain-write.js";
// Candidate web domains for a company's public logo (read-only).
export {
  extractOwnDomainFromUrl,
  inferDomainsFromName,
  readCompanyLogoDomains,
  registrableDomain,
} from "./company-logo-read.js";
// Company snapshots, the Research Service's stored snapshot per company (NS-283 slice 2).
export * as companySnapshotSchema from "./company-snapshot-schema.js";
export {
  readCompanySnapshot,
  readSnapshotJobs,
  type SaveSnapshotError,
  SNAPSHOT_JOB_LIMIT,
  type SnapshotJobsRead,
  type StoredCompanySnapshot,
  saveCompanySnapshot,
} from "./company-snapshot-write.js";
// loadMigrationConfig (the owner's URL) is not exported: only src/migrate.ts reads it.
export { type DbConfig, loadDbConfig } from "./config.js";
export { connectDb } from "./connect.js";
// The tenant registry and consent policy (NS-124): one account per tenant (ACC-006), and every
// accepted notice kept with its text (ACC-008).
export {
  type ConsentError,
  type ConsentRecordView,
  listConsentRecords,
  readConsentPolicy,
  readConsentText,
  recordConsent,
  setConsentPolicy,
} from "./consent-write.js";
// Paul's contact details for application packages (NS-227).
export { type ContactRefusal, readContact, setContact } from "./contact-write.js";
// Cover letters Northstar drafted (NS-390 slice 3).
export {
  COVER_LETTER_DRAFTED,
  type DraftedCoverLetterInput,
  readCoverLetterTarget,
  readDraftedCoverLetterSha,
  readDraftedCoverLetterShas,
  type SavedCoverLetter,
  saveDraftedCoverLetter,
} from "./cover-letter-draft-write.js";
export * as coverLetterSchema from "./cover-letter-schema.js";
// Paul's own cover letter (NS-390 slice 2a): the PDF in stored_file, the current one by event.
export {
  COVER_LETTER_REMOVED,
  COVER_LETTER_SET,
  type CurrentCoverLetter,
  dismissCoverLetterOffer,
  offerCoverLetter,
  readCoverLetter,
  removeCoverLetter,
  setCoverLetter,
} from "./cover-letter-write.js";
export type { Db } from "./db.js";
// The dead-letter store (NS-175, RES-007).
export {
  countOpenDeadLetters,
  DEAD_LETTER_KINDS,
  type DeadLetterAction,
  type DeadLetterInput,
  type DeadLetterKind,
  type DeadLetterView,
  type InvalidDeadLetter,
  listOpenDeadLetters,
  readDeadLetterKeys,
  readOpenApplicationDeadLetters,
  recordDeadLetter,
  resolveDeadLetter,
} from "./dead-letter-write.js";
// Descriptions read again for Workday and SmartRecruiters jobs saved without one (#794 item 30).
export {
  BACKFILL_ATS,
  type BackfillAts,
  type DescriptionGap,
  type DescriptionReadOutcome,
  type DescriptionReadResult,
  descriptionReadKey,
  readDescriptionGaps,
  recordDescriptionRead,
} from "./description-backfill-write.js";
// Drafts Northstar reads again with the job-extract route (NS-374 item 32), once per job.
export {
  type DraftExtractOutcome,
  type DraftExtractResult,
  draftExtractKey,
  type ExtractableDraft,
  hiringThreadNew,
  readExtractableDrafts,
  recordDraftExtract,
} from "./draft-extract-write.js";
// Duplicates of a job Paul already applied to (NS-409), held out of the queue.
export {
  type AppliedTwin,
  CLOSED_FOR_DUPLICATES,
  type DuplicateContext,
  readDuplicateContext,
  readDuplicatePairs,
  readDuplicatesOfApplied,
  readRepostCandidates,
} from "./duplicate-hold-read.js";
export type { StoredEvent } from "./events.js";
// The one-click fill's own events (NS-522, ADR-0080).
export {
  type ExtensionFillEvent,
  recordExtensionFillEvent,
} from "./extension-fill-write.js";
export {
  type OfficialPosition,
  readEmploymentFacts,
  recordFactsCheck,
  type SetFactsResult,
  setEmploymentFacts,
} from "./facts-write.js";
// The failure-evidence export's facts, read now and never stored (NS-550, ADR-0089).
export {
  type EvidenceExport,
  type EvidenceRow,
  type EvidenceRows,
  MAX_EVIDENCE_ROWS,
  readFailureEvidenceRows,
  recordEvidenceExport,
} from "./failure-evidence.js";
// Paul's feature settings, stored over the environment's values (NS-319, ADR-0035).
export {
  type FeatureRefusal,
  readFeatureSettings,
  type StoredFeatures,
  setFeaturePreset,
  setFeatureSetting,
} from "./feature-setting-write.js";
export {
  type FeedItem,
  type FeedNames,
  MAX_FEED_PAGE,
  readFeed,
  readFeedAfter,
  readFeedNames,
} from "./feed-read.js";
// Files an application sends, by SHA-256 (NS-227): read only; tailor-write.ts stores them.
export { readStoredFile } from "./file-write.js";
export * as fitSchema from "./fit-schema.js";
// The "why" behind the jobs page's scores (NS-130 slice 11).
export { FIT_WHY_MAX, type FitWhy, readFitWhy } from "./fit-why-read.js";
export {
  FIT_METHODS,
  type FitBand,
  type FitMethod,
  type FitScoreInput,
  type FitScoreView,
  PREFERENCE_DEFAULTS,
  type Preferences,
  type PreferenceValues,
  type RemoteKind,
  type RescoreCounts,
  readAtomTexts,
  readFitScore,
  readOpenJobs,
  readPreferences,
  readScorableJobs,
  readScoreKeys,
  readScoringProfile,
  recordRescore,
  type SavePreferencesResult,
  type ScorableJob,
  type ScoringAtom,
  type ScoringProfile,
  saveFitScore,
  savePreferences,
} from "./fit-write.js";
// The profile footprint checklist (NS-555, VIS-001/002).
export { readFootprint, setFootprint } from "./footprint-write.js";
export * as funnelSchema from "./funnel-schema.js";
export {
  type Channel,
  type FunnelMessageInput,
  type FunnelMessageRow,
  type FunnelOutcome,
  type FunnelStage,
  knownGmailIds,
  latestFactsCheck,
  type MailKind,
  type ManualRowInput,
  type ReviewDecision,
  type ReviewError,
  type ReviewReason,
  readFunnelMessages,
  readManualRows,
  recordFunnelEvent,
  resolveReview,
  type StageSignal,
  saveFunnelMessages,
  setManualRows,
} from "./funnel-write.js";
// The general form filler's package, filed with the Gate (NS-316 slice 5, ADR-0034).
export { requestGenericPackageApproval } from "./generic-package-approval.js";
export {
  type GenericFill,
  type GenericPackageView,
  genericPackageRequests,
  genericPackageSites,
  readGenericPackageView,
  SHOWN_HOST,
} from "./generic-package-read.js";
export * as genericPackageSchema from "./generic-package-schema.js";
export { readGenericTickContext, tickGenericLaterValues } from "./generic-package-tick.js";
export {
  githubProjectEvidence,
  readGitHubProjects,
  type StoredGitHubProject,
  saveGitHubProject,
} from "./github-project-write.js";
// The stored read-only Google grant (NS-320, ADR-0040).
export * as googleGrantSchema from "./google-grant-schema.js";
export {
  deleteGoogleGrant,
  GOOGLE_READ_SCOPES,
  type GoogleGrantStatus,
  markGoogleGrantBroken,
  readGoogleGrantStatus,
  readSealedGoogleGrant,
  type SealedGoogleGrant,
  saveGoogleGrant,
} from "./google-grant-write.js";
// The stored Google write grant (NS-415, ADR-0052), apart from the read grant.
export * as googleWriteGrantSchema from "./google-write-grant-schema.js";
export {
  deleteGoogleWriteGrant,
  GOOGLE_WRITE_SCOPES,
  type GoogleWriteGrantStatus,
  markGoogleWriteGrantBroken,
  readGoogleWriteGrantStatus,
  readSealedGoogleWriteGrant,
  type SealedGoogleWriteGrant,
  saveGoogleWriteGrant,
} from "./google-write-grant-write.js";
export {
  type GrowthEvidenceAtom,
  type GrowthEvidenceKind,
  readCareerGrowth,
  readGrowthEvidence,
  readGrowthSources,
} from "./growth-evidence.js";
export * as growthSchema from "./growth-schema.js";
export { GrowthStorageError } from "./growth-storage-error.js";
export {
  type CheckInInput,
  type GrowthSettingsInput,
  type GrowthTrackInput,
  type GrowthTrackView,
  readCheckIns,
  readGrowthKeysEverUsed,
  readGrowthSettings,
  readGrowthTracks,
  readWeekPlan,
  readWeekReview,
  recordCheckIn,
  recordGrowthTouch,
  type StoredCheckIn,
  type StoredPlan,
  type StoredReview,
  saveWeekPlan,
  saveWeekReview,
  setGrowthSettings,
  setGrowthTracks,
} from "./growth-write.js";
export {
  type ClearHandoffRefusal,
  clearHandoffByMail,
  mailClearKey,
} from "./handoff-mail-write.js";
export {
  applicationSentBackByPaul,
  handoffRetryKey,
  type RetryHandoffRefusal,
  retryHandoff,
} from "./handoff-retry-write.js";
export {
  HANDOFF_OUTCOMES,
  HANDOFF_STAGES,
  type HandoffOutcome,
  type HandoffStage,
} from "./handoff-schema.js";
export {
  type ApplicationStopView,
  CHALLENGE_REASONS,
  HANDOFF_REASONS,
  type HandoffView,
  listOpenHandoffs,
  type MissingFields,
  type Resolved,
  type ResolveError,
  readApplicationStops,
  readHandoffMissingFields,
  recordHandoffPrefill,
  resolveHandoff,
} from "./handoff-write.js";
export { readSystemHealth } from "./health-read.js";
// The unified job inbox's read (NS-165).
export {
  type Inbox,
  type InboxApplication,
  type InboxThread,
  MAX_INBOX_THREADS,
  type QueuedThread,
  readInboxThreads,
} from "./inbox-read.js";
export * as independentWorkSchema from "./independent-work-schema.js";
export {
  type IndependentWorkInput,
  type IndependentWorkView,
  readIndependentWork,
  type SetIndependentWorkResult,
  setIndependentWork,
} from "./independent-work-write.js";
// What an interview brief is about: the application's job and company (NS-283 slice 3a).
export { readBriefTarget } from "./interview-brief-read.js";
// Proposed interview prep (NS-241).
export {
  type PrepBlockKind,
  type PrepError,
  PrepRequest,
  prepReason,
  proposeInterviewPrep,
  readPrepProposal,
  type StoredPrepProposal,
} from "./interview-prep-write.js";
export * as interviewSchema from "./interview-schema.js";
export {
  cancelInterview,
  type DecisionError,
  type DetectionError,
  DetectionInput,
  decideInterview,
  type InterviewDecisionKind,
  listInterviews,
  recordInterviewDetection,
  type StoredInterview,
} from "./interview-write.js";
// Jobs Paul added himself (NS-338).
export {
  JOB_ADDED_BY_YOU,
  MAX_ADDED_BY_YOU,
  readJobsAddedByUser,
  readSavedJobs,
  recordJobAddedByUser,
  removeSavedJob,
} from "./job-added-write.js";
export { readDirectOnly, recordJobChannel } from "./job-channel.js";
// Requests to the job-data provider (NS-514), counted for its daily and monthly caps.
export {
  countJobDataRequests,
  JOB_DATA_REQUESTED,
  recordJobDataRequest,
} from "./job-data-request-write.js";
export { type JobDetail, readJobDetail } from "./job-detail-read.js";
// Job embeddings and duplicate suggestions (NS-129 slice 2, ADR-0033): vectors of employer text
// only, and suggestions that never merge a job.
export {
  jobDuplicateConfirmation,
  jobDuplicateDismissal,
  jobDuplicateSuggestion,
  jobEmbedding,
  STORED_EMBED_DIMENSIONS,
  STORED_EMBED_MODEL,
} from "./job-embedding-schema.js";
export {
  type ConfirmDuplicateResult,
  confirmDuplicateSuggestion,
  type DismissResult,
  DUPLICATE_DISMISSED_REASON,
  DUPLICATE_SUGGESTED_REASON,
  type DuplicateSuggestionItem,
  dismissDuplicateSuggestion,
  type EmbeddableJob,
  type EmbeddingRefusal,
  findSimilarJobs,
  listDuplicateSuggestions,
  readEmbeddableJobs,
  readEmbeddingHashes,
  recordDuplicateSuggestion,
  type SimilarJob,
  type SuggestedJob,
  saveJobEmbedding,
} from "./job-embedding-write.js";
// A job's application form (NS-227).
export type { JobFormQuestion } from "./job-form-schema.js";
export * as jobFormSchema from "./job-form-schema.js";
export {
  readJobAtsSources,
  readJobForm,
  type SaveJobFormResult,
  saveJobForm,
} from "./job-form-write.js";
export {
  type Ats,
  type DedupeCandidate,
  employerSourceJobs,
  type FillDraftError,
  fillDraftJob,
  type JobFields,
  type JobListItem,
  type JobSourceInput,
  listJobs,
  readDedupeCandidates,
  type SaveResult,
  type SetFieldError,
  type SourceMethod,
  saveIngestedJob,
  setJobField,
} from "./job-write.js";
export {
  isSubsystemOn,
  type KillSwitchView,
  readKillSwitches,
  type SetKillSwitchResult,
  setKillSwitch,
} from "./kill-switch-write.js";
export { changeLearning, type EvidenceChange, learningHistory } from "./learning-history.js";
export {
  alertCoverage,
  alertReceipts,
  alertSince,
  alertTargets,
  linkAlert,
  pendingAlerts,
  saveAlert,
} from "./linkedin-alerts.js";
// Posting liveness (NS-173 slice 2, SRC-010).
export * as livenessSchema from "./liveness-schema.js";
export {
  CHECKABLE_ATS,
  type CheckableAts,
  type CheckSource,
  isJobPostingClosed,
  isPostingClosed,
  type JobToCheck,
  type PostingOutcome,
  readClosedJobIds,
  readJobsToCheck,
  recordBoardListing,
  recordPostingCheck,
  withdrawClosedApplications,
} from "./liveness-write.js";
// Each background loop's last pass (NS-351 slice 3), shown on Status.
export * as loopPassSchema from "./loop-pass-schema.js";
export { readLoopPasses, recordLoopPass } from "./loop-pass-write.js";
// A linked message's stored classification (NS-261).
export { CLASSIFICATION_REVIEW_REASONS } from "./mail-classification-schema.js";
export {
  type ClassificationError,
  ClassificationResult,
  readMailClassifications,
  recordMailClassification,
  type StoredClassification,
} from "./mail-classification-write.js";
// Paul's link or dismiss on a confirm-queue thread (NS-262).
export * as mailLinkDecisionSchema from "./mail-link-decision-schema.js";
export {
  decideQueuedThread,
  type LinkTarget,
  MAX_LINK_TARGETS,
  type QueueDecision,
  type QueueDecisionError,
  readLinkTargets,
} from "./mail-link-decision-write.js";
export * as mailLinkSchema from "./mail-link-schema.js";
export {
  assignTag,
  type LinkCandidateRow,
  type LinkDecision,
  listConfirmQueue,
  type QueuedMail,
  type RecordLinkInput,
  readApplicationTag,
  readLinkCandidates,
  readLinkedThreads,
  readTags,
  recordMailLink,
  type TagTarget,
  type TagView,
} from "./mail-link-write.js";
// What `funnel inbox` still has to classify and grade (NS-238 item 1).
export {
  countUngradedRecruiterMail,
  type ReplyCandidate,
  readRecordedMessageIds,
  readReplyCandidates,
  readUnclassifiedMail,
  readUngradedRecruiterMail,
  type UnclassifiedMail,
} from "./mail-loop-read.js";
// The mail poll's stored cursor (NS-247 slice 2).
export {
  CURSOR_SKEW_MS,
  FutureCursorError,
  type MailCursor,
  readMailCursor,
  saveMailCursor,
} from "./mail-poll-write.js";
export {
  readTaggedHandoffMail,
  receiptSearchTargets,
  recordReceiptCheck,
  recordReceiptProgress,
  type TaggedHandoffMail,
} from "./mail-receipt-write.js";
// Emails that move an application's status (NS-321).
export {
  decideMailStatusProposal,
  MAX_OPEN_PROPOSALS,
  type MailStatusCandidate,
  type MailStatusProposalReason,
  mailStatusKeys,
  moveByMail,
  type OpenStatusProposal,
  type ProposalDecisionError,
  readMailStatusCandidates,
  readOpenStatusProposals,
  recordMailStatusProposal,
} from "./mail-status-write.js";
// Whether the database's updates are applied (NS-295, beta:check).
export { type MigrationState, readMigrationState, updatesWaiting } from "./migration-state.js";
// The people Paul knows (NS-531, ADR-0082): their only writer and readers.
export {
  type ForgetScope,
  forgetNetwork,
  type KnownPerson,
  type NetworkKindDb,
  type NetworkPersonInput,
  readNetworkLists,
  readPeopleAtCompanies,
  readPeopleAtJob,
  setNetworkImport,
} from "./network-write.js";
// Which applications are due a follow-up nudge (NS-237 slice 3).
export { readNudgeCandidates } from "./nudge-read.js";
// Application origin and the credit report (NS-188, INB-007, INB-010).
export {
  type CreditReport,
  createApplication,
  type InboxCreditReport,
  type InboxStageCounts,
  type Origin,
  readCreditReport,
  readInboxCreditReport,
  readOrigin,
  type StageCounts,
} from "./origin-write.js";
// The approved outreach notes not yet written as Gmail drafts (NS-538).
export {
  APPROVED_OUTREACH_LIMIT,
  type ApprovedOutreach,
  outreachRequestIds,
  readApprovedOutreach,
} from "./outreach-approved-read.js";
// The companies Paul reached out at, for diagnostics' outreach channel (NS-538 slice 4c-2).
export { type ReachedOut, readOutreachCompanies } from "./outreach-companies-read.js";
// What a note to one person is drafted from (NS-538 slice 4b-3), read-only.
export { type OutreachDraftInput, readOutreachDraftInput } from "./outreach-draft-read.js";
// The outreach note writer's claims (NS-538): an attempt in doubt is never followed by a blind
// second create.
export {
  claimOutreachDraft,
  dbOutreachLedger,
  markNothingWritten,
  NOTHING_WRITTEN_TYPE,
} from "./outreach-ledger.js";
// What came of writing to someone (NS-538 slice 4c-1): Paul's word, on the timeline.
export {
  OUTREACH_OUTCOMES,
  type OutreachOutcome,
  readOutreachOutcomes,
  recordOutreachOutcome,
} from "./outreach-outcome-write.js";
// The people Paul picks to write to, and the notes filed for them (NS-538, ADR-0085).
export {
  addOutreachTarget,
  fileOutreachDraft,
  fileOutreachFollowUp,
  forgetOutreachTarget,
  type KnownFromDb,
  MAX_OUTREACH_PER_DAY,
  MAX_TARGETS_PER_COMPANY,
  OUTREACH_ROLES,
  type OutreachRefusal,
  type OutreachRoleDb,
  type OutreachTargetView,
  optOutTarget,
  readOutreachDraft,
  readOutreachTargets,
  stopOutreachFollowUps,
  type TargetInput,
  type TargetRefusal,
} from "./outreach-write.js";
// A package's inputs and the needs-you event (NS-227).
// The Gate derives a package's policy facts itself (NS-213).
export { type BankClaim, type OwnAnswer, requestPackageApproval } from "./package-approval.js";
// The cover letter a waiting package sends (NS-390 slice 2b), for the Queue.
export {
  type PackageCoverLetter,
  type PackageLetter,
  packagesWithCoverLetter,
  readPackageCoverLetter,
} from "./package-cover-letter-read.js";
// Paul's edit of a waiting application package (NS-203 slice 4).
export { editPackage, type PackageAnswer, readPackageAnswers } from "./package-edit.js";
export { type PackageInputs, readPackageInputs, readPackageRounds } from "./package-read.js";
export { type PackageResume, readJobResume, readPackageResume } from "./package-resume-read.js";
// The Gate's settled package outcomes for the worker's signal relay (NS-213 slice 2).
export {
  type PackageSignal,
  RELAY_LIMIT,
  RELAY_WINDOW_DAYS,
  readPackageSignals,
} from "./package-signal-read.js";
export { type PackageNeedsHumanRefusal, recordPackageNeedsHuman } from "./package-write.js";
export * as passkeySchema from "./passkey-schema.js";
// Paul's passkeys (NS-178, ADR-0022).
export {
  listPasskeys,
  type PasskeyInput,
  readPasskey,
  recordPasskeyUse,
  type StoredPasskey,
  savePasskey,
} from "./passkey-write.js";
export { type PickupCandidates, readApplicationPickups } from "./pickup-read.js";
// The pipeline board and application timeline (NS-168), read-only.
export {
  APPLICATION_SKIP_REASONS,
  type ApplicationFilter,
  type ApplicationRow,
  type ApplicationSkipReason,
  listApplications,
  MAX_APPLICATIONS,
  queuedAnswerJobs,
  readApplicationHistories,
  readApplicationSkipReasons,
  readApplicationTimeline,
  type TimelineItem,
} from "./pipeline-read.js";
export {
  PIPELINE_WORK_LIMIT,
  type PipelineState,
  type PipelineWork,
  readPipelineState,
  readPipelineWork,
} from "./pipeline-state-read.js";
// Applying with a plain email address (NS-479): an event, no table.
export { PLAIN_EMAIL_SET, readPlainEmail, setPlainEmail } from "./plain-email-write.js";
// What an auto-approve rule would have sent over the last month (NS-326), read-only.
export { type PolicyPreview, PREVIEW_DAYS, previewPolicy } from "./policy-preview-read.js";
// Prep plans through the Gate and the Calendar writer's ledger (NS-241 slice 4, ADR-0031).
export {
  claimPrepWrite,
  dbCalendarLedger,
  MAX_PREP_CLAIMS,
  NorthstarCalendarConflict,
  PREP_CLAIM_LEASE_MS,
  type PrepClaim,
  PrepClaimsExhausted,
  PrepRecordConflict,
  prepWrittenReason,
  readNorthstarCalendar,
  recordPrepWrite,
  saveNorthstarCalendar,
} from "./prep-ledger-write.js";
// The approved prep plans not yet written, for `funnel prep` (NS-241 slice 5), and one plan as
// the Queue shows it (slice 6).
export {
  APPROVED_PREP_LIMIT,
  type ApprovedPrepPlan,
  type PrepPlanView,
  readApprovedPrepPlans,
  readPrepPlanView,
} from "./prep-plan-read.js";
export * as prepPlanSchema from "./prep-plan-schema.js";
export {
  type DetectionRef,
  type FiledPrepPlan,
  type PrepPlanFileError,
  readPrepPlan,
  requestPrepPlanApproval,
  type StoredPrepPlan,
} from "./prep-plan-write.js";
export * as profileScanSchema from "./profile-scan-schema.js";
// Profile scans and their findings (NS-530 slice 5, PRF-001…005).
export {
  type GradeSnapshot,
  MAX_GRADE_HISTORY,
  MAX_SCAN_FINDINGS,
  type ProfileScanInput,
  readGradeHistory,
  readLatestProfileScans,
  type SaveProfileScanError,
  type StoredProfileScan,
  saveProfileScan,
} from "./profile-scan-write.js";
export * as profileSchema from "./profile-schema.js";
export { PROFILE_SETTING_FIELDS, QUALIFIED_SETTING_FIELDS } from "./profile-schema.js";
export {
  changeResumeTrack,
  currentResumeHash,
  currentResumeHeaderSource,
  type EditLockedFactError,
  type EditLockedFactInput,
  editLockedFact,
  type ImportReport,
  PROFILE_SOURCE_KINDS,
  type ProfileCounts,
  type ProfileImportInput,
  type ProfileSourceKind,
  type ProfileView,
  readActiveResume,
  readProfile,
  readResumeTracks,
  readSourceAtoms,
  readSourceRoles,
  readSourceSkills,
  readThesisProfile,
  removeActiveResume,
  type SourceAtom,
  type SourceRole,
  type ThesisProfile,
  writeProfileImport,
} from "./profile-write.js";
export {
  type ApplicationProgressFacts,
  readApplicationProgress,
  readStepStartedAt,
} from "./progress-read.js";
// Provider postings (NS-515): takedowns within 30 days and pruning past the retention window.
export {
  PROVIDER_REMOVAL_REASONS,
  type ProviderRemovalReason,
  providerPostingRemoval,
} from "./provider-posting-schema.js";
export {
  deleteByExternalProviderId,
  PROVIDER_RETENTION_DAYS,
  PRUNE_BATCH,
  pruneExpiredProviderPostings,
  readProviderRemovals,
  type TakedownReason,
  type TakedownResult,
} from "./provider-posting-write.js";
export {
  APPROVAL_PUSH_WINDOW_HOURS,
  ApprovalClaimMismatch,
  type ApprovalToNotify,
  approvalNotifyKey,
  claimApprovalNotification,
  claimApprovalNotifications,
  MAX_APPROVAL_PUSHES_PER_PASS,
  MAX_APPROVALS_READ,
  quickItemsPushedToday,
  readApprovalsToNotify,
  recordApprovalPushResult,
} from "./push-approval-write.js";
export {
  ATTENTION_PUSH_GAP_MINUTES,
  ATTENTION_PUSH_WINDOW_HOURS,
  AttentionClaimMismatch,
  attentionNotifyKey,
  claimAttentionNotifications,
  readAttentionToNotify,
  recordAttentionPushResult,
} from "./push-attention-write.js";
export {
  APPLIED_PUSH_WINDOW_HOURS,
  type AppliedToNotify,
  appliedNotifyKey,
  CONFIRMED_PUSH_WINDOW_HOURS,
  type ConfirmedToNotify,
  claimAppliedNotification,
  claimConfirmedNotification,
  claimLiveCheckNotification,
  claimReplyNotification,
  confirmedNotifyKey,
  type EventClaimResult,
  liveCheckNotifyKey,
  REPLY_PUSH_WINDOW_HOURS,
  type ReplyToNotify,
  readAppliedToNotify,
  readConfirmedToNotify,
  readRepliesToNotify,
  replyNotifyKey,
} from "./push-event-write.js";
export {
  type ClaimResult,
  claimFreshJobNotification,
  claimHandoffNotification,
  FRESH_PUSH_WINDOW_MINUTES,
  type FreshAlertToNotify,
  freshJobNotifyKey,
  type HandoffToNotify,
  handoffNotifyKey,
  MAX_NOTIFY_PER_PASS,
  PUSH_CLAIM_LEASE_SECONDS,
  type PushCounts,
  type PushSubject,
  readFreshAlertsToNotify,
  readHandoffsToNotify,
  readStalePushClaims,
  recordPushResult,
  type StaleClaim,
} from "./push-notify-write.js";
export * as pushSchema from "./push-schema.js";
export {
  PUSH_ITEM_KEY_PATTERN,
  PUSH_OUTCOMES,
  PUSH_REMOVAL_REASONS,
  type PushOutcome,
  type PushRemovalReason,
} from "./push-schema.js";
export {
  countLivePushSubscriptions,
  type LivePushSubscription,
  type PushSubscriptionInput,
  type RemoveResult,
  readLivePushSubscriptions,
  removePushSubscription,
  type SubscribeResult,
  subscribePush,
} from "./push-write.js";
export {
  IN_QUEUE,
  type PutBackRefusal,
  putBackInQueue,
  type QueueActionRefusal,
  readKept,
  readPutBackable,
  removeFromQueue,
  setKept,
} from "./queue-actions-write.js";
// Who each waiting Queue request is for (NS-296 slice 2b): job title and company, read-only.
export { readQueueNames } from "./queue-names-read.js";
// The queueing rule's reads (NS-280 slice 1).
export {
  countQueuedToday,
  MAX_QUEUE_READ,
  readCantPrepare,
  readJobsAtAppliedCompanies,
  readPressSubmitJobs,
  readQueueCandidates,
  readQueuePass,
} from "./queue-read.js";
// Paul's own "Queue it" on Jobs (NS-293).
export {
  type Queued,
  type QueueRefusal,
  queueJobForUser,
  queueKey,
  readJobApplications,
} from "./queue-write.js";
export { readEventsAfter } from "./read-events.js";
// Recruiter grades (NS-238, REC-001/002).
export * as recruiterGradeSchema from "./recruiter-grade-schema.js";
export {
  type GradeError,
  GradeInput,
  readRecruiterGrades,
  recordRecruiterGrade,
  type StoredGrade,
} from "./recruiter-grade-write.js";
// Paul's regrade of a recruiter message (NS-238 item 3).
export * as recruiterRegradeSchema from "./recruiter-regrade-schema.js";
export {
  LETTERS as RECRUITER_LETTERS,
  type RegradeError,
  readRegrades,
  regradeRecruiterMessage,
  regradeThread,
} from "./recruiter-regrade-write.js";
// Recruiter grading's learned adjustments from Paul's regrades (NS-238 item 3 slice 2).
export * as recruiterWeightSchema from "./recruiter-weight-schema.js";
export {
  readRecruiterWeights,
  readRecruiterWeightsVersion,
  refreshRecruiterWeights,
} from "./recruiter-weight-write.js";
// The approved replies not yet written as Gmail drafts, for `funnel drafts` (NS-281 slice 1).
export {
  APPROVED_REPLY_LIMIT,
  type ApprovedReply,
  readApprovedReplies,
} from "./reply-approved-read.js";
export * as replyLedgerSchema from "./reply-ledger-schema.js";
// The Gmail draft writer's ledger (NS-237 slice 6): one approval, one draft.
export {
  claimBudget,
  claimDraft,
  DRAFT_CLAIM_LEASE_MS,
  type DraftClaim,
  DraftClaimsExhausted,
  DraftRecordConflict,
  dbMailLedger,
  MAX_CLAIM_ROUNDS,
  MAX_DRAFT_CLAIMS,
  recordDraft,
} from "./reply-ledger-write.js";
export * as replySchema from "./reply-schema.js";
// Reply drafts filed with the Gate (NS-237), and Paul's edits of them (NS-203).
export {
  editReplyDraft,
  type FiledReply,
  fileReplyDraft,
  missingReplyDrafts,
  otherDomainReplies,
  readReplyDraft,
} from "./reply-write.js";
// Why a waiting package needs Paul, from its stored facts (NS-419).
export { type RequestFacts, readRequestFacts } from "./request-facts-read.js";
export { type RequestUrgencyFacts, readRequestUrgency } from "./request-urgency-read.js";
// Paul's "Prepare it again" on a turned-down application (NS-293).
export {
  canPrepareAgain,
  type RequeueRefusal,
  requeueKey,
  requeueTurnedDown,
} from "./requeue-write.js";
export * as resilienceSchema from "./resilience-schema.js";
// Paul's choices for one job's resume (NS-413 slice 2): events on the job, ids and hashes only.
export {
  EMPTY_CHOICES,
  MAX_CHOICES,
  type ResumeChoices,
  type ResumeChoicesRefusal,
  readResumeChoices,
  setResumeChoices,
} from "./resume-choices-write.js";
export { readOriginalOnly, setOriginalOnly } from "./resume-mode.js";
export { rewordedPackageRequests } from "./reworded-resume-read.js";
// The newest round's stored package, for a fill-only run that never presses (NS-459).
export { type RoundPackage, readRoundPackage } from "./round-package-read.js";
// Which waiting requests To approve gathers into its daily digest (NS-353).
export { routineRequests } from "./routine-read.js";
export {
  type RuleAnswerReview,
  ruleAnswerReview,
  ruleBankedAnswerPackages,
} from "./rule-answer-read.js";
export {
  MAX_RUN_STEPS,
  type RunCall,
  type RunStep,
  type RunTotals,
  type RunView,
  readRun,
} from "./run-read.js";
// The run-telemetry rates' facts, derived on read (NS-546, ADR-0087).
export {
  MAX_TELEMETRY_ROWS,
  readRunTelemetryRows,
  type TelemetryAttempt,
  type TelemetryRows,
  type TelemetrySubmitted,
} from "./run-telemetry-read.js";
export * as schema from "./schema.js";
export { JOB_PROVIDERS, type JobProvider, PROVIDER_POSTING_ID } from "./schema.js";
// The "search yourself" check (NS-561, VIS-005).
export {
  readLastSelfSearch,
  recordSelfSearch,
  SELF_SEARCH_CHECKED,
} from "./self-search-write.js";
export { readSentApplication, type SentApplication } from "./sent-read.js";
// Profile settings for factual questions (NS-141, ANS-001).
export {
  type FactualUse,
  isQualifiedField,
  isSettingField,
  type ProfileSettingView,
  readProfileSettings,
  recordFactualAnswer,
  type SettingField,
  type SettingRefusal,
  setEligibility,
  setProfileSetting,
} from "./settings-write.js";
// What's set up, for the first-run checklist (NS-297): booleans only.
export {
  hasRequiredAnswers,
  REQUIRED_FACTUAL_FIELDS,
  readSetupFacts,
  type SetupEnvText,
  type SetupFacts,
} from "./setup-read.js";
// LLM spend for the spend cap (NS-176, ADR-0021).
export {
  countRouteCallsToday,
  dbSpendMeter,
  type RouteSpend,
  readLlmSpend,
  readLlmSpendByRoute,
  readRouteSpendToday,
  recordLlmSpend,
} from "./spend-write.js";
export * as storySchema from "./story-schema.js";
export { COMPETENCIES, type Competency } from "./story-schema.js";
export {
  type ApprovedStoryInput,
  type AtomView,
  abandonInterview,
  type InterviewAnswer,
  nextAtomForInterview,
  readInterview,
  readInterviewAnswers,
  readOpenInterviewFor,
  readStories,
  recordAnswer,
  recordDraftOutcome,
  rememberStoryFacts,
  type StoryView,
  saveApprovedStory,
  startInterview,
} from "./story-write.js";
export { readSubmissionDurations } from "./submission-latency-read.js";
export {
  REDRIVE_LIMIT,
  type RedriveRound,
  readRedriveRounds,
  recordRedrive,
  SUBMISSION_REDRIVEN,
} from "./submission-redrive.js";
export * as submissionRunStartSchema from "./submission-run-start-schema.js";
// Rounds whose submission run the starter started, and approved ones it never reached (NS-286).
export {
  MISSED_ROUND_DAYS,
  type Round,
  readMissedRounds,
  recordRoundStart,
} from "./submission-run-start-write.js";
export * as tailorSchema from "./tailor-schema.js";
// Which tailored resume a job may send, and a refused tailoring (NS-403).
export {
  pageSha256,
  readUsableTailoredResume,
  recordTailorRefused,
  resumeLayoutCurrent,
  TAILOR_REFUSED,
  type TailorRefusal,
  type UsableResume,
} from "./tailor-usable.js";
// Tailored resumes (NS-146, TLR-001/003/005).
export {
  readResumeMaster,
  readTailoredResumes,
  readTailorInput,
  type SaveTailoredInput,
  saveTailoredResume,
  type TailoredVersion,
  type TailorInput,
  type TailorInputError,
  type TailorJobView,
  type TailorMaster,
  type TailorSummary,
} from "./tailor-write.js";
export {
  type AccountActor,
  type AccountTenantView,
  beginAccountCreation,
  countAccountsStartedToday,
  listTenants,
  type MoveError,
  markAccountPaulOwned,
  moveAccount,
  readAccountTenant,
  registerTenant,
  type TenantView,
} from "./tenant-write.js";
export * as thesisSchema from "./thesis-schema.js";
export {
  readCurrentThesis,
  readThesisHistory,
  type SaveThesisResult,
  saveApprovedThesis,
  type ThesisView,
} from "./thesis-write.js";
export { readTimeToApplyRows } from "./time-to-apply-read.js";
export {
  type IdempotencyKeyReused,
  type NotFound,
  type StaleStatus,
  type TransitionError,
  type TransitionInput,
  type TransitionReasonCode,
  type TransitionResult,
  transitionApplication,
} from "./transition-application.js";
// Synced Udemy courses and unlocked skills (GRW-001, GRW-002, GRW-005, GRW-009).
export * as udemySchema from "./udemy-schema.js";
export {
  decideLearnedSkill,
  type ExtractedSkillInput,
  type LearnedSkillStatus,
  readCourseExtractionState,
  readUdemyCourses,
  type StoredCourse,
  type StoredCourseSection,
  type StoredLearnedSkill,
  type SyncUdemyCourseInput,
  type SyncUdemyCourseResult,
  syncUdemyCourse,
  type UdemyCoursesRead,
} from "./udemy-write.js";
// Only the audit table is exported: sealed rows are read only through openSealedSecret, so code
// outside this package can't fetch them without an audit row and the kill-switch check.
export { vaultAccess } from "./vault-schema.js";
export {
  ACCOUNT_SIGN_IN_PURPOSE,
  type AccountOpenInput,
  type ClaimNotLive,
  hasTenantSecret,
  type InvalidVaultInput,
  type NotApproved,
  type NotThisAccount,
  type OpenInput,
  openAccountSecret,
  openSealedSecret,
  REVEAL_ACTOR,
  REVEAL_PURPOSE,
  revealSealedSecret,
  type SealedSecret,
  type SealedVersion,
  type SecretNotFound,
  storeAccountSecret,
  storeSealedSecret,
  VAULT_SUBSYSTEM,
  type VaultLocked,
} from "./vault-write.js";
export * as verificationSchema from "./verification-schema.js";
// Verification windows shared by the mail reader and the gateway (NS-151).
export {
  claimVerificationMessage,
  closeVerificationWindow,
  dbWindowStore,
  isMessageUsed,
  openVerificationWindow,
  readOpenWindows,
  readVerificationWindow,
  restartVerificationWindow,
  type StoredWindowRow,
  type WindowCloseReason,
  type WindowPurpose,
} from "./verification-write.js";
export * as voiceSchema from "./voice-schema.js";
// Paul's voice profile, its review and his draft edits (NS-185).
export {
  readNewestVoice,
  readReviewedVoice,
  readVoiceEdits,
  recordVoiceEdit,
  reviewVoiceProfile,
  saveVoiceProfile,
  type VoiceMeasures,
} from "./voice-write.js";
// Approved applications that can't go out now, and why (NS-384 slice 2): a count and a code.
export {
  countApprovedWaiting,
  readWaitingToSend,
  type WaitingToSend,
  type WaitingWhy,
} from "./waiting-to-send-read.js";
export {
  addWatch,
  type DiscoverOutcome,
  discoverBoard,
  dueWatches,
  listWatches,
  type NextState,
  type PollResult,
  readKnownBoards,
  readLastBoardScan,
  removeWatch,
  retryWatch,
  savePollResult,
  type Watch,
  type WatchAts,
  type WatchInput,
  type WatchStatus,
} from "./watch-write.js";
export { changeWorkSample, readWorkSamples } from "./work-samples.js";
// The worker process's heartbeats (NS-225 slice 3), shown on Health.
export * as workerHealthSchema from "./worker-health-schema.js";
export {
  readWorkerHeartbeats,
  recordWorkerHeartbeat,
  WORKER_QUEUES,
  type WorkerQueue,
} from "./worker-health-write.js";
