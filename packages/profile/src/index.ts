// Public entry of @northstar/profile: resume import into the profile graph (NS-110, ADR-0004), the
// guided story interview (NS-111), the employment-facts consistency check (NS-112, DX-011) and the
// question canon for the answer bank (NS-118, ANS-001/002), answer reuse (GH-59, ANS-003),
// resume tailoring (NS-117, TLR-001…004), answer drafting (NS-135, ANS-004), the voice profile
// (NS-136, ANS-007/008), the resume audit (NS-159, AUD-001/002), reply drafting (NS-166,
// RPL-001) and cover letters (NS-390).

export { type DraftRequest, type DraftResult, draftAnswer } from "./answer/draft.js";
export {
  atomEvidence,
  contentWords,
  EVIDENCE_LIMIT,
  type EvidenceItem,
  selectEvidence,
  storyEvidence,
} from "./answer/evidence.js";
export {
  ANSWER_DRAFT_VERSION,
  type AnswerDraftInput,
  answerDraftRoute,
  renderEvidence,
} from "./answer/route.js";
export { AnswerDraft } from "./answer/schema.js";
export {
  type AnswerFailure,
  type AnswerValidation,
  answerText,
  validateAnswerDraft,
} from "./answer/validate.js";
export {
  type AdaptedAnswer,
  adaptAnswer,
  narrativeKindOf,
  reuseNote,
  type StoredAnswer,
} from "./answer-bank.js";
export { type ApplyRefusal, type ApplyResult, applySuggestion } from "./audit/apply.js";
export {
  type AuditDimension,
  auditResume,
  fullResume,
  LONG_LINE,
  type ResumeAudit,
  type Suggestion,
  type SuggestionKind,
  type SuggestionTarget,
} from "./audit/audit.js";
export {
  type Archetype as CareerDnaArchetype,
  archetypeOf,
  buildCareerDna,
  CAREER_DNA_RUBRIC,
  type CareerDnaDiff,
  type CareerDnaEvidence,
  type CareerDnaFailure,
  type CareerDnaReport,
  careerDnaSnapshot,
  changeLines as careerDnaChangeLines,
  checkCareerDna,
  type DimensionChange as CareerDnaDimensionChange,
  type DimensionScore as CareerDnaDimension,
  diffCareerDna,
  type EvidenceGap,
  evidenceGaps,
  type GapDirection,
  type OverlookedInput,
  type OverlookedStrength,
  overlookedStrengths,
  scoreDimensions,
} from "./career-dna/index.js";
// The public preview (NS-540, ADR-0086): an extraction held in memory, never stored.
export {
  capPreviewText,
  PREVIEW_MAX_ATOMS,
  PREVIEW_MAX_BYTES,
  PreviewExtract,
  type PreviewResult,
  previewFromExtract,
} from "./career-dna/preview.js";
export { CAREER_DNA_PREVIEW_VERSION, careerDnaPreviewRoute } from "./career-dna/preview-route.js";
export {
  PREVIEW_MAX_PAGES,
  type PreviewText,
  previewFileText,
} from "./career-dna/preview-text.js";
// The Career DNA refresh the CLI runs after an import, for the app's resume upload too (NS-306).
export {
  type CareerDnaStorePorts,
  type RefreshError,
  type RefreshedCareerDna,
  refreshCareerDna,
} from "./career-dna/store.js";
export { academicSkillsRoute, courseSectionSkillsRoute } from "./course-skills-route.js";
// Cover letters (NS-390): the body drafted from cited evidence, the frame in plain code.
export {
  type CoverLetterReason,
  type CoverLetterRequest,
  type CoverLetterResult,
  draftCoverLetter,
} from "./cover-letter/draft.js";
export {
  CLOSING,
  coverLetterParagraphs,
  coverLetterText,
  GREETING,
  isPlainFramePart,
  isSafeTitle,
  type LetterFrame,
  openingSentence,
  SIGN_OFF,
  signatureName,
} from "./cover-letter/frame.js";
export { coverLetterTitle, renderCoverLetterPdf } from "./cover-letter/pdf.js";
export {
  COVER_LETTER_VERSION,
  type CoverLetterInput,
  coverLetterRoute,
  MAX_REQUIREMENT_LENGTH,
  MAX_REQUIREMENT_LINES,
  requirementLines,
} from "./cover-letter/route.js";
export {
  COVER_LETTER_MAX_PARAGRAPH_SENTENCES,
  COVER_LETTER_MAX_PARAGRAPHS,
  COVER_LETTER_MAX_SENTENCES,
  CoverLetterDraft,
} from "./cover-letter/schema.js";
export {
  COVER_LETTER_MAX_CHARS,
  type CoverLetterFailure,
  type CoverLetterValidation,
  coverLetterBody,
  coverLetterSentences,
  validateCoverLetter,
} from "./cover-letter/validate.js";
export {
  type DocumentInspection,
  docxLayoutAvailable,
  inspectDocument,
} from "./document-readiness.js";
export {
  blocksAutoSubmit,
  type Claim,
  type ClaimSource,
  checkEmploymentFacts,
  employerKey,
  formatOfficialRecord,
  type Mismatch,
  type MismatchField,
  parseOfficialRecord,
  type RecordLineError,
  unwritablePosition,
} from "./facts.js";
// Factual answers from Paul's settings (NS-141), used by package assembly (NS-161).
// `profile settings set`'s own checks (NS-141), shared with "Answers for application forms" (NS-298).
export {
  answerFactual,
  type FactualAnswer,
  parseQualifier,
  parseSettingValue,
  QUALIFIED_FIELDS,
  type Setting,
  type SettingValueError,
} from "./factual.js";
// Growth tracks as the file the command reads (NS-324): the app writes its form in this format
// and reads it back with the command's parser.
export {
  formatGrowthTracks,
  parseGrowthTracks,
  type TrackLine,
  trackAtLine,
  unwritableTrack,
} from "./growth-file.js";
export { type ImportDeps, type ImportResult, importResume } from "./import.js";
// Gap-to-proof (NS-196, DX-010): Paul's independent work, its resume section and the 20-second
// answer, plain code over his own file.
export {
  type AnswerSource,
  formatIndependentWork,
  // The invisible and blank-looking characters, shared with the API's postingText (NS-130 slice 12).
  INVISIBLE_IN_WORK,
  independentWorkSection,
  MAX_ANSWER_WORDS,
  parseIndependentWork,
  type Since,
  sinceFromFacts,
  type TwentySecondAnswer,
  twentySecondAnswer,
  unwritableWork,
  type WorkEntry,
  type WorkProblem,
} from "./independent-work.js";
export {
  type Choice,
  type DraftRound,
  draftStoryOnce,
  type InterviewDeps,
  type InterviewOutcome,
  type InterviewStore,
  REQUIRED,
  runInterview,
  SCRIPT,
  type Terminal,
} from "./interview.js";
// The LinkedIn profile check (NS-530 slice 3, PRF-002): the export's Profile.csv and fixed codes.
export {
  type LinkedinProblem,
  type LinkedinProfileFacts,
  type LinkedinProfileFiles,
  parseLinkedinProfile,
} from "./linkedin.js";
// The people Paul knows, from his own LinkedIn or contacts export (NS-531, OUT-003).
export {
  connectedDate,
  keptDomain,
  MAX_NETWORK_ROWS,
  NETWORK_CODES,
  NETWORK_KINDS,
  type NetworkCode,
  type NetworkColumn,
  type NetworkKind,
  type NetworkParse,
  type NetworkPerson,
  type NetworkProblem,
  networkCompanyKey,
  parseNetwork,
  workDomain,
} from "./network.js";
// Notes to people at companies Paul applies to (NS-538, OUT-004): drafted, then checked by code.
export { draftOutreach, type OutreachRequest, type OutreachResult } from "./outreach/draft.js";
export {
  OUTREACH_DRAFT_VERSION,
  type OutreachDraftInput,
  outreachDraftRoute,
} from "./outreach/route.js";
export { OutreachDraft } from "./outreach/schema.js";
export {
  ASKS,
  checkOutreach,
  KNOWN_FROM,
  type KnownFrom,
  MAX_CLAIMS,
  MAX_WORDS,
  OUTREACH_ROLES,
  type OutreachFailure,
  type OutreachJob,
  type OutreachRole,
  type OutreachTarget,
  outreachFraming,
  outreachText,
  plainPart,
  validateOutreachDraft,
} from "./outreach/validate.js";
// Drafted replacements for the Profile grade's text fixes (NS-558, GRD-003): checked by code.
export {
  draftProfileCopy,
  PROFILE_COPY_EVIDENCE,
  type ProfileCopyRequest,
  type ProfileCopyResult,
} from "./profile-copy/draft.js";
export {
  PROFILE_COPY_DRAFT_VERSION,
  type ProfileCopyDraftInput,
  profileCopyDraftRoute,
} from "./profile-copy/route.js";
export {
  PROFILE_COPY_KINDS,
  ProfileCopyDraft,
  type ProfileCopyKind,
} from "./profile-copy/schema.js";
export {
  PROFILE_COPY_LIMITS,
  type ProfileCopyFailure,
  profileCopyText,
  validateProfileCopy,
} from "./profile-copy/validate.js";
// The profile kit to copy into each site (NS-559, VIS-003).
export {
  KIT_LIMITS,
  type KitSite,
  longBio,
  MAX_ROLE_PART,
  type ProfileKit,
  profileKit,
} from "./profile-kit.js";
// Consistency and keywords (NS-530 slice 4, PRF-004, PRF-005): mismatches and target keywords.
export {
  consistencyFindings,
  keywordFindings,
  MAX_TARGET_KEYWORDS,
  type ProfileText,
  targetKeywords,
} from "./profile-scan/compare.js";
export {
  auditLinkedin,
  LINKEDIN_MIN_SKILLS,
  type LinkedinCheckFacts,
} from "./profile-scan/linkedin.js";
export {
  CANONICAL_QUESTIONS,
  type CanonicalQuestion,
  type CanonicalQuestionId,
  FACTUAL_FIELDS,
  type FactualField,
  QUESTION_KINDS,
  type QuestionKind,
} from "./question-canon.js";
export {
  CONFIRM_FLOOR,
  type ConfirmedMatch,
  confirmCandidates,
  confirmQuestion,
  MAX_CONFIRM_CANDIDATES,
  QUESTION_CONFIRM_VERSION,
  QuestionChoice,
  type QuestionConfirmInput,
  questionConfirmRoute,
  renderQuestionCandidates,
} from "./question-confirm.js";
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
export { draftReply, type ReplyRequest, type ReplyResult } from "./reply/draft.js";
// A checked draft as the package the Gate files (NS-237).
export { displayName, NUDGE_SENTENCES, nudgeBody, nudgePackage } from "./reply/nudge.js";
export { replyPackage } from "./reply/package.js";
// Replies by recruiter grade (NS-238 slice 2, REC-002): fixed text, filed like a nudge.
export {
  type ArchiveSuggested,
  RECRUITER_REPLY_SENTENCES,
  type RecruiterGradeLetter,
  type RecruiterReplyKind,
  recruiterReplyBody,
  recruiterReplyKind,
  recruiterReplyPackage,
} from "./reply/recruiter.js";
export {
  EMAIL_LIMIT,
  REPLY_DRAFT_VERSION,
  type ReplyDraftInput,
  replyDraftRoute,
} from "./reply/route.js";
export { ReplyDraft } from "./reply/schema.js";
export {
  framingSentences,
  GREETINGS,
  greetingName,
  isCommitmentWord,
  MAX_FRAMING_SENTENCES,
  NEXT_STEPS,
  type ReplyFailure,
  type ReplyValidation,
  replyText,
  THANKS,
  validateReplyDraft,
} from "./reply/validate.js";
export { PROFILE_EXTRACT_VERSION, profileExtractRoute } from "./route.js";
export { scanResume } from "./scan.js";
export { ProfileExtract } from "./schema.js";
export {
  renderAnswers,
  STORY_DRAFT_VERSION,
  type StoryDraftInput,
  storyDraftRoute,
} from "./story-route.js";
export { COMPETENCIES, STAR_PARTS, type StarPart, StoryDraft } from "./story-schema.js";
export { type StoryEvidence, type StoryFailure, validateStoryDraft } from "./story-validate.js";
export {
  type AtomChange,
  applySkillToggles,
  diffResume,
  type ResumeDiff,
  type SkillChange,
} from "./tailor/diff.js";
export { renderResumeDocx } from "./tailor/docx.js";
export { type FittedResume, preSendScoreFromPdf, tailorToPages } from "./tailor/fit.js";
export { meaningChanges } from "./tailor/meaning.js";
export {
  checkModelResume,
  type ModelTailorResult,
  resumeTailorInput,
  tailorWithModel,
  unbackedWords,
} from "./tailor/model-tailor.js";
export { pdfPageCount, type RenderedPdf, renderResumePdf } from "./tailor/pdf.js";
export { HEADERS, renderResumeText } from "./tailor/render.js";
export {
  RESUME_TAILOR_VERSION,
  type ResumeTailorInput,
  renderJob,
  renderProfile,
  resumeTailorRoute,
} from "./tailor/route.js";
// Tailoring a stored job end to end (NS-146), for the worker's job pipeline (NS-280).
export {
  type ResumeChoices,
  type RewordOutcome,
  skillSha256,
  type TailorRun,
  type TailorRunDeps,
  tailorForJob,
} from "./tailor/run.js";
export {
  ATS_MIN_RECOVERED,
  type AtsCheck,
  atsParseCheck,
  type KeywordCoverage,
  type PreSendScore,
  preSendScore,
  type TitleMatch,
} from "./tailor/score.js";
export { DEFAULT_MAX_LINES, type TailorOptions, tailorResume } from "./tailor/tailor.js";
export {
  type Line,
  type MasterAtom,
  type MasterEducation,
  type MasterResume,
  type MasterRole,
  TailoredResume,
  type TailorJob,
} from "./tailor/types.js";
export {
  type TailorFailure,
  type TailorValidateOptions,
  type TailorValidation,
  validateTailoredResume,
} from "./tailor/validate.js";
export { fileToText, pdfToText, RESUME_EXTENSIONS, resumeBytesToText } from "./text.js";
export {
  checkThesis,
  THESIS_MAX_LENGTH,
  type ThesisEvidence,
  type ThesisFailure,
  type ThesisRole,
  yearsOfExperience,
} from "./thesis.js";
export {
  type DraftedThesis,
  draftTheses,
  MAX_CANDIDATES,
  POSITIONING_THESIS_VERSION,
  positioningThesisRoute,
  renderThesisProfile,
  ThesisCandidates,
  type ThesisDraftResult,
  thesisEvidence,
  thesisProblems,
} from "./thesis-draft.js";
export {
  HEADLINE_MAX_CHARS,
  type HeadlineResult,
  thesisHeadline,
} from "./thesis-headline.js";
export {
  type SectionSkillInput,
  SkillExtractionOutput,
  UDEMY_SECTION_SKILLS_VERSION,
  udemySectionSkillsRoute,
} from "./udemy-skills-route.js";
export { normalize, type ProvenanceFailure, validateProvenance } from "./validate.js";
export {
  AVOID_AFTER,
  avoidedFromDeleted,
  avoidedPhrases,
  deletedPhrases,
  type Edit,
  findAvoided,
} from "./voice/edits.js";
export {
  MAX_SAMPLE_WORDS,
  MAX_SAMPLES,
  type MeasureResult,
  MIN_SAMPLES,
  measureVoice,
  PHRASE_SAMPLES,
  renderVoiceGuide,
  type SampleProblem,
  sampleProblem,
  type VoiceProfile,
} from "./voice/measure.js";
export { loadVoice, recordEdit, type StoredVoice } from "./voice/store.js";
