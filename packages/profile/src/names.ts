// The name rule (NS-202) and units (NS-216), one copy in packages/domain since NS-365, so the
// Gate's answer check in packages/db and the story, answer and reply checks here can't drift apart.
export {
  type NameCandidate,
  nameCandidates,
  nameParts,
  unbackedUnits,
  unitBacked,
  unitOf,
} from "@northstar/domain";
