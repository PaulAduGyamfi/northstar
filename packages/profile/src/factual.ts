// Factual answers moved to packages/domain (NS-407) so the Gate can read a form label against
// Paul's settings too. Re-exported here so profile's own imports and its index stay as they were.
export {
  answerFactual,
  type FactualAnswer,
  parseQualifier,
  parseSettingValue,
  QUALIFIED_FIELDS,
  type Setting,
  type SettingValueError,
} from "@northstar/domain";
