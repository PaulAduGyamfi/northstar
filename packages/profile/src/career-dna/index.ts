// Career DNA (NS-130): the report's core, plain code with no model or network (history.ts reads
// only @northstar/db's snapshot type).
export { type Archetype, archetypeOf } from "./archetype.js";
export {
  type EvidenceGap,
  evidenceGaps,
  GAP_MIN_JOBS,
  GAP_MIN_SHARE,
  type GapDirection,
} from "./gaps.js";
export {
  type CareerDnaDiff,
  careerDnaSnapshot,
  changeLines,
  type DimensionChange,
  diffCareerDna,
} from "./history.js";
export {
  type OverlookedInput,
  type OverlookedStrength,
  overlookedStrengths,
} from "./overlooked.js";
export {
  buildCareerDna,
  type CareerDnaFailure,
  type CareerDnaReport,
  checkCareerDna,
  type ReportLine,
} from "./report.js";
export {
  CAREER_DNA_RUBRIC,
  type DimensionKey,
  type Rubric,
  type RubricDimension,
} from "./rubric.js";
export {
  type Band,
  type CareerDnaAtom,
  type CareerDnaEvidence,
  type CareerDnaStory,
  type Cite,
  type DimensionScore,
  scoreDimensions,
} from "./score.js";
