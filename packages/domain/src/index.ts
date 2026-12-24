// Public entry of @northstar/domain: the application state machine, the Approval Gate's
// policies, circuit breakers (NS-126), domain events and ids, and since NS-125 the health
// model and feed lines.
// Pure code with no I/O; packages/db stores what this package defines.

export * from "./account-tenant.js";
// Tracking Claude Artifacts and AI project links in Grow (GRW-001, GRW-005).
export * from "./ai-project.js";
export * from "./answer-draft.js";
export * from "./answer-evidence.js";
export * from "./answer-grounding.js";
export * from "./answer-names.js";
export * from "./answer-quote.js";
export * from "./application-status.js";
export * from "./apply-package.js";
export * from "./approval.js";
// How an answer for one application names its question (NS-374 item 10).
export {
  askedAs,
  decodeGreenhouseSelection,
  fieldAnswerId,
  greenhouseCheckboxes,
  greenhouseSelectionId,
  usableChoiceLabels,
} from "./asked-as.js";
export * from "./autonomy-presets.js";
export * from "./breaker.js";
export * from "./by-hand-site.js";
// JSON with keys sorted at every level (NS-550 hashes its evidence bundle with it).
export { canonicalJson } from "./canonical-json.js";
// The Career DNA share card's allow-listed public view and its page and image (NS-525, ADR-0081).
export * from "./career-dna-card.js";
export * from "./career-dna-card-render.js";
export * from "./career-dna-preview.js";
export * from "./check-time.js";
export * from "./command-paths.js";
export * from "./company-name.js";
// The Research Service's company snapshot and the interview brief (NS-283 slice 1).
export * from "./company-snapshot.js";
export * from "./consent.js";
// NS-407 (ADR-0050): label readers the Gate shares with the producers.
export { contactFieldOf } from "./contact-label.js";
// Ranking the people Paul knows for a referral (NS-588).
export * from "./contact-rank.js";
export { countryKey, countryQuestion, isWorkCountry } from "./country-eligibility.js";
export * from "./domain-event.js";
export * from "./employer-url.js";
export {
  answerFactual,
  type FactualAnswer,
  knownWording,
  parseQualifier,
  parseSettingValue,
  QUALIFIED_FIELDS,
  type Setting,
  type SettingValueError,
} from "./factual-answer.js";
export * from "./feature-settings.js";
export * from "./feed.js";
export * from "./file-labels.js";
export * from "./follow-up.js";
// The profile footprint checklist (NS-555, VIS-001/002).
export * from "./footprint.js";
export * from "./generic-package.js";
export * from "./github-dependencies.js";
export * from "./github-project.js";
export * from "./google-reads-client.js";
export * from "./greenhouse-careers.js";
export * from "./growth.js";
export * from "./growth-progress.js";
export * from "./health.js";
// Whether a job's sources can become an application package (NS-380).
export * from "./hosted-form.js";
export * from "./ids.js";
export * from "./interview-brief.js";
export * from "./interview-prep.js";
export * from "./mail-status.js";
export * from "./mail-tag.js";
export * from "./one-click.js";
export * from "./oracle-tenant.js";
export * from "./origin.js";
export * from "./outreach-package.js";
export * from "./package-account.js";
export * from "./part-names.js";
export * from "./pipeline-metrics.js";
export * from "./postal-address.js";
export * from "./prep-plan.js";
export * from "./preparable.js";
// Profile scanners' findings as fixed codes (NS-530, PRF-001…005).
export * from "./profile-findings.js";
export * from "./profile-grade.js";
export * from "./profile-sites.js";
export * from "./push-endpoint.js";
export * from "./push-payload.js";
// The question canon and its matcher (NS-249, moved from packages/profile): plain code the Gate
// uses too. Named exports only, so the matcher's internals stay internal.
export {
  CANONICAL_QUESTIONS,
  type CanonicalQuestion,
  type CanonicalQuestionId,
  FACTUAL_FIELDS,
  type FactualField,
  fitsEligibility,
  KNOWN_WORDING_FIELDS,
  QUESTION_KINDS,
  type QuestionKind,
  YES_EXACT_FIELDS,
} from "./question-canon.js";
export {
  AMBIGUITY_MARGIN,
  classifyQuestion,
  FACTUAL_THRESHOLD,
  isNegatedQuestion,
  MATCH_THRESHOLD,
  matchQuestion,
  type QuestionClassification,
  type QuestionMatch,
  questionConcepts,
  rankCanonical,
} from "./question-match.js";
// One rule for how a reused banked answer counts (NS-249 slice 3): producer and Gate share it.
export {
  isDisguisedLabel,
  isExactWording,
  isKnownWording,
  isReuseCompany,
  KNOWN_FILLER,
  labelReuse,
  labelWords,
  REUSE_COMPANY_MAX_LENGTH,
  REUSE_COMPANY_MAX_WORDS,
  REUSE_HIGH_CONFIDENCE,
  type ReuseSource,
  reuseStrength,
  weakerReuse,
} from "./question-reuse.js";
// The post-submit mail-receipt confirmation window (NS-604, ADR-0101).
export * from "./receipt-confirm.js";
export * from "./recruiter-grade.js";
export * from "./recruiter-learn.js";
export * from "./recruiter-reply.js";
export * from "./reply-draft.js";
export * from "./reply-need.js";
export * from "./result.js";
export { reusableFact } from "./reusable-fact.js";
export * from "./school-question.js";
// The job site's answer after an unclear send, as a fixed code (NS-562, ADR-0094).
export * from "./site-answer.js";
export * from "./site-breaker.js";
export * from "./skill-mentions.js";
export * from "./stats.js";
export * from "./step-timing.js";
export * from "./submission-diagnostic.js";
export * from "./submission-latency.js";
// The submission-proof verdict (NS-549, ADR-0088).
export * from "./submission-proof.js";
export * from "./tenant-account.js";
export { normalize } from "./text-normalize.js";
export * from "./time-to-apply.js";
export * from "./udemy.js";
export * from "./unbuilt-switches.js";
export * from "./work-sample.js";
export * from "./worker-loops.js";
// One rule for a Yes/No answer against a choice starting with that word (NS-388).
export { yesNoOption } from "./yes-no-option.js";
