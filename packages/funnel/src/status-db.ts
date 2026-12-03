import type { Db } from "@northstar/db";
import { moveByMail, readMailStatusCandidates, recordMailStatusProposal } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import type { StatusDeps } from "./status.js";

// The status step's ports on the database (NS-321): the stored candidates, a move by `system`
// through `transitionApplication`, and a stored proposal. Shared by `funnel inbox` and its tests.
export function dbStatusDeps(db: Db, candidateId: CandidateId, now = () => new Date()): StatusDeps {
  return {
    now,
    candidates: (since, movable, limit) =>
      readMailStatusCandidates(db, candidateId, { since, movable, limit }),
    move: (c, to) =>
      moveByMail(db, {
        candidateId,
        applicationId: c.applicationId,
        gmailMessageId: c.gmailMessageId,
        kind: c.kind,
        from: c.status,
        to,
        by: "system",
        now: now(),
      }),
    propose: (c, to, reason) =>
      recordMailStatusProposal(db, {
        candidateId,
        applicationId: c.applicationId,
        gmailMessageId: c.gmailMessageId,
        kind: c.kind,
        from: c.status,
        to,
        reason,
        now: now(),
      }),
  };
}
