// Public entry of @northstar/sources (NS-114): link ingest, ATS clients, JSON-LD and the
// job-extract route, dedupe, and each source's terms status.
// Fresh-job alerts (NS-163): the plain-code decision, quiet hours and the alert pass.

// The preferences' defaults and shape, for the recruiter grade's agreement measure (NS-238 item 4).
export { PREFERENCE_DEFAULTS, type PreferenceValues } from "@northstar/db";
export {
  type AlertConfig,
  AlertSettingError,
  type AlertStore,
  alertPass,
  decideAlert,
  type EffectiveAlertConfig,
  effectiveAlertConfig,
  FRESH_MINUTES,
  freshSince,
  inQuietHours,
  jobTier,
  loadAlertConfig,
  parseQuietHours,
  parseTier1,
  parseTimeZone,
  scoreThenAlert,
  settingsSource,
} from "./alerts.js";
// Alert settings as `jobs alerts` checks and words them (NS-199), shared with the API.
export {
  ALERT_FIELD_WORDS,
  type AlertFieldWord,
  type AlertSettingsView,
  alertChange,
  alertReset,
  alertSettingsView,
} from "./alerts-cli.js";
export { type AtsTarget, detectAts, greenhouseFormTarget } from "./ats/detect.js";
// A Greenhouse posting's application form (NS-227), for the job pipeline's form step (NS-280).
export {
  type GreenhouseFormRead,
  readGreenhouseForm,
  readGreenhouseFormResult,
} from "./ats/greenhouse-form.js";
// Descriptions read again for jobs saved without one (#794 item 30's backfill).
export {
  BACKFILL_PER_PASS,
  type BackfillPorts,
  type BackfillStep,
  backfillDescriptions,
  detailOf,
} from "./boards/backfill.js";
// `jobs watch add`'s own board check (NS-115), for "Companies to watch" (NS-298 slice 3).
export { type BoardTarget, detectBoard } from "./boards/detect.js";
export { boardsIn } from "./boards/discover.js";
export { DISCOVERY_DAILY_CAP, dbDiscover } from "./boards/discover-db.js";
export {
  DISCOVERY_SOURCE,
  SEED_DAILY_CAP,
  type SeedDeps,
  type SeedResult,
  seedBoards,
} from "./boards/seed.js";
export { findDuplicate, type Match, nameKey, SIMILARITY, similarity } from "./dedupe.js";
// Drafts read again with the job-extract route (NS-374 item 32).
export {
  completeDrafts,
  DRAFTS_PER_PASS,
  type DraftPorts,
  type DraftStep,
  isDuplicateDraft,
  MAX_DRAFT_EXTRACTS_PER_DAY,
  NAME_MAX,
  plainName,
} from "./drafts.js";
// Duplicate suggestions from job embeddings (NS-129 slice 2): they never merge a job.
export { MAX_SUGGESTIONS_PER_JOB, type SuggestResult, suggestDuplicates } from "./dupes.js";
// One embedding pass and the setting in effect (NS-129 slice 3, NS-319 slice 5); since NS-355 the
// worker's board poll runs them too.
export { type EmbedPassReport, embedPass } from "./embed-pass.js";
export {
  EmbeddingSettingError,
  type EmbeddingSettings,
  embeddingSettings,
} from "./embed-settings.js";
// The text a job is embedded by (NS-129), for the duplicate threshold's measurement (NS-284).
export { embeddingText } from "./embedding-text.js";
export { avatureId, type EmployerPostingDeps, readEmployerPosting } from "./employer-posting.js";
export { type Extraction, emptyFields, htmlToText, remoteFrom } from "./extraction.js";
export * from "./fetch.js";
export { canonicalUrl } from "./fetch.js";
// Career directions (NS-130 slice 2, DNA-004): role families ranked by evidence coverage.
export {
  type CareerDirection,
  careerDirections,
  type DirectionJob,
  FRESH_DIRECTION_DAYS,
  MIN_DIRECTION_JOBS,
  roleFamily,
} from "./fit/directions.js";
// The Fit Score's requirement matcher (NS-116), for the interview brief (NS-283 slice 3a).
export { matchRequirements } from "./fit/match.js";
// Model-assisted requirement matching (NS-138): the job-match route, its provenance check and the
// assist step scorePending can take. Off by default.
export {
  type AssistResult,
  assistUnmatched,
  checkJobMatches,
  JOB_MATCH_VERSION,
  type JobMatchInput,
  JobMatchOutput,
  jobMatchInput,
  jobMatchRoute,
  type ModelMatch,
} from "./fit/model-match.js";
// `jobs prefs set`'s own check of one field (NS-116), for the "What jobs you want" page (NS-298).
export {
  applyPreference,
  applyPreferenceItems,
  PREFERENCE_FIELDS,
  type PreferenceError,
  type PreferenceField,
} from "./fit/prefs.js";
// One Fit Score pass (NS-116), exported for the API's capture (NS-186).
export {
  type ScoreCounts,
  type ScoreRun,
  type ScoreStore,
  scorePending,
} from "./fit/run.js";
export { descriptionRequirements } from "./fit/score.js";
export {
  type DiscoverBoards,
  type IngestDeps,
  type IngestResult,
  ingestText,
  ingestUrl,
  type ProviderPosting,
  storeProviderPosting,
} from "./ingest.js";
export {
  checkJobProvenance,
  type DroppedField,
  JOB_EXTRACT_VERSION,
  type JobExtractInput,
  jobExtractRoute,
  PAGE_LIMIT,
  renderPage,
} from "./job-extract-route.js";
export { JobExtract } from "./job-extract-schema.js";
// The job-data provider's client (NS-514): career-site endpoints only, behind its setting, caps,
// kill switch and breaker. No caller yet.
export {
  JOB_DATA_MAX_BYTES,
  JOB_DATA_SUBSYSTEM,
  JOB_DATA_TIMEOUT_MS,
  type JobDataPorts,
  type JobDataResult,
  requestJobData,
} from "./jobdata/client.js";
export {
  DEFAULT_DAILY_REQUESTS,
  DEFAULT_MONTHLY_REQUESTS,
  type JobDataConfig,
  JobDataSettingError,
  loadJobDataConfig,
} from "./jobdata/config.js";
export {
  EndpointNotAllowed,
  JOB_DATA_ENDPOINTS,
  type JobDataEndpoint,
  jobDataUrl,
} from "./jobdata/endpoints.js";
// The provider's poll pass (NS-527): a request from Paul's preferences, saved without discovery.
export {
  type ProviderPassDeps,
  type ProviderPassResult,
  providerFields,
  providerPass,
} from "./jobdata/pass.js";
export { type JobDataPosting, parseExpiredIds, parseJobs } from "./jobdata/postings.js";
export { phrase, providerQuery } from "./jobdata/query.js";
export { findJobPosting, fromJsonLd } from "./jsonld.js";
// Posting liveness (NS-173), for the worker's own loop (#794 item 31) as well as `jobs check`.
export {
  CHECK_LIMIT,
  type CheckPassDeps,
  type CheckPassSummary,
  checkPass,
  checkWindow,
  // NS-592: the API's Jobs badge reads the same rule the pass skips by.
  postingUncheckable,
} from "./liveness.js";
export { repostScore, suggestLocalReposts } from "./local-reposts.js";
// Each ATS's stored kill switch and breaker (`source:<ats>`), shared with the pipeline's form step.
export type { PollGuard } from "./poll.js";
// One poll pass over the due boards (NS-115), for the worker's board poll (NS-294).
export { LISTING_CLOSED_GAP_MS, type PassSummary, type PollDeps, pollDue } from "./poll.js";
export { dbPollGuard } from "./poll-guard.js";
export { postingFetch } from "./posting-fetch.js";
// The GitHub check (NS-530 slice 2, PRF-001): fixed codes from a public profile and repos.
export {
  auditGitHub,
  type GitHubProfileFacts,
  type GitHubRepoFacts,
  MAX_AUDITED_REPOS,
  STALE_AFTER_DAYS,
} from "./profile-scan/github.js";
// The personal site check (NS-530, PRF-003): fixed codes from a fetched page.
export { auditSiteHtml } from "./profile-scan/site.js";
// The personal site read (NS-530 slice 6b, PRF-003): one page at the user's own URL.
export {
  MAX_SITE_URL,
  type ProfileSiteRead,
  type ProfileSiteRefusal,
  readProfileSite,
} from "./profile-scan/site-read.js";
// The queue's fresh-first order (SRC-013), for the jobs page (NS-130 slice 10).
export { ageHours, freshness, queueScore } from "./queue.js";
// Recruiter grading (NS-167, REC-001): A–F from the checked facts and the search preferences.
export {
  type Grade,
  type GradeReason,
  gradeRecruiterMessage,
  type RecruiterFactsInput,
  type RecruiterGrade,
} from "./recruiter/grade.js";
// The brief's off-by-default model summary (NS-283 slice 5): code keeps only backed sentences.
export {
  BRIEF_SUMMARY_VERSION,
  BriefSummary,
  type BriefSummaryInput,
  type BriefSummaryResult,
  briefSummaryRoute,
  renderBrief,
  type SummaryProblem,
  type SummarySentence,
  summarizeBrief,
  summaryProblems,
} from "./research/brief-summary.js";
// The Research Service's site read (NS-283): a company's own home page, as text to quote.
export { htmlText, MAX_SITE_TEXT } from "./research/html-text.js";
export {
  readCompanySite,
  robotsAllowsHome,
  type SiteRead,
  type SiteRefusal,
} from "./research/site.js";
export { sourceCoverage } from "./source-coverage.js";
export { companySiteTerms, type SourceTerms, type Terms, termsFor } from "./terms.js";
