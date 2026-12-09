import {
  type Db,
  listInterviews,
  proposeInterviewPrep,
  readPrepProposal,
  requestPrepPlanApproval,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import type { PrepPlanDeps } from "./prep.js";

// The stored steps planning reads and writes (NS-355 slice 2): the same for `funnel prep` and the
// worker's hourly loop, so both plan from the same records and file through the same Gate entry.
export function storedPrepPorts(
  db: Db,
  candidateId: CandidateId,
): Pick<PrepPlanDeps, "interviews" | "proposalOf" | "propose" | "file"> {
  return {
    interviews: () => listInterviews(db, candidateId),
    proposalOf: async (detectionId) => {
      const stored = await readPrepProposal(db, candidateId, detectionId);
      return stored === null ? null : { proposalId: stored.proposalId, blocks: stored.blocks };
    },
    propose: async (detectionId, request) => {
      const proposed = await proposeInterviewPrep(db, { candidateId, detectionId, request });
      return proposed.ok
        ? {
            ok: true,
            value: {
              proposalId: proposed.value.proposal.proposalId,
              blocks: proposed.value.proposal.blocks,
            },
          }
        : proposed;
    },
    file: (proposalId) => requestPrepPlanApproval(db, { candidateId, proposalId }),
  };
}
