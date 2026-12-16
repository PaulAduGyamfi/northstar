// Public entry of @northstar/pipeline (NS-161, ADR-0023): plain-code pipeline steps with no
// model or network. First step: assembling an application package and filing it with the Gate.

// Answer drafts for questions the bank can't answer yet, and banking the ones Paul approved
// (NS-281 slice 3c).
export {
  type AnswerDrafterPorts,
  answerIdFor,
  type BankPorts,
  type BankReport,
  bankApprovedDrafts,
  type DraftReport,
  draftMissingAnswers,
  MAX_DRAFTS_PER_RUN,
} from "./answers.js";
export {
  type AnswerSource,
  type Assembled,
  type AssemblyInput,
  assemblePackage,
  type BankEntry,
  type DraftableQuestion,
  draftableQuestions,
  type FormQuestion,
  type NeedsHuman,
  type Unanswered,
} from "./assemble.js";
export {
  type ConfirmPort,
  confirmedFor,
  MAX_CONFIRMS_PER_PREPARE,
  worthConfirming,
} from "./confirm.js";
// A cover letter drafted when Paul has none of his own (NS-390 slice 3).
export {
  type CoverLetterDrafterPorts,
  draftLetterForApplication,
  type LetterOutcome,
  letterWanted,
} from "./cover-letter.js";
export { filePackage } from "./file.js";
// A stored form as the questions a package answers (NS-227).
export { type FormQuestions, formQuestions } from "./form.js";
// The form-map route (NS-162 item 3, ADR-0034 item 3): the model's picks for a generic page, by
// menu index only, merged under code's own and still checked by checkFieldMap. Off by default.
export {
  FORM_MAP_VERSION,
  FormMapInput,
  FormMapOutput,
  formMapInput,
  formMapRoute,
  formMenu,
  MAX_MAPPED_FIELDS,
  type MenuEntry,
  mapPicks,
  modelPicks,
  picksFromOutput,
} from "./form-map.js";
// The general form filler's code-only map and package (NS-316 slice 8a, ADR-0034).
export {
  buildGenericPackage,
  type CheckedMap,
  checkFieldMap,
  codePicks,
  type FieldPick,
  GENERIC_NEEDS_CODES,
  type GenericBuildInput,
  type GenericBuilt,
  type GenericNeedsCode,
  type GenericNeedsHuman,
  type MapContext,
  needsCodes,
  type Unmapped,
  type UnmappedReason,
} from "./generic.js";
export { genericApplyUrl } from "./generic-source.js";
export {
  type LaterPageMap,
  laterPageValuesFor,
  mapLaterPage,
  mapStoredLaterPage,
  type TickableValue,
  tickableLaterAnswers,
  tickableLaterValues,
} from "./later-page.js";
export { buildOraclePackage, keyForOracleQuestion, oracleApplyUrlOf } from "./oracle.js";
// The caller that assembles and files a package (NS-227).
export {
  draftableForApplication,
  type MissingSettingReason,
  missingSettingsForApplication,
  type PrepareResult,
  packageIdFor,
  preparePackage,
  questionsForInputs,
  resumeFileName,
} from "./prepare.js";
export { prepareApplication } from "./prepare-application.js";
// The general filler's producer (NS-316 slice 8b): reads a job's apply page through the caller's
// port, maps it in code and files the package with the Gate, or says what needs Paul.
export {
  type GenericPageRead,
  NO_BROWSER_WHAT,
  offCode,
  prepareGenericPackage,
} from "./prepare-generic.js";
export { oracleQuestionRule, prepareOraclePackage } from "./prepare-oracle.js";
// The queueing rule: a ready job in the queue band becomes a queued application (NS-280).
export {
  MAX_QUEUE_AGE_DAYS,
  MAX_QUEUE_DAILY_CAP,
  oracleWaitsForReads,
  type QueueResult,
  queueKey,
  queueMayOpen,
  queueReadyJobs,
} from "./queue.js";
