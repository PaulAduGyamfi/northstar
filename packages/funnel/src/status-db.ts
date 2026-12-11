import type { Db } from "@northstar/db";
import {
  clearHandoffByMail,
  isSubsystemOn,
  moveByMail,
  readMailStatusCandidates,
  recordMailStatusProposal,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { MAIL_STATUS_SWITCH, type StatusDeps } from "./status.js";

// The status step's ports on the database (NS-321): Paul's pause switch (NS-335), the stored
// candidates, a move by `system` through `transitionApplication`, and a stored proposal. Shared by
// `funnel inbox`, the worker's reads and their tests.
export function dbStatusDeps(db: Db, candidateId: CandidateId, now = () => new Date()): StatusDeps {
  return {
    now,
    isOn: () => isSubsystemOn(db, candidateId, MAIL_STATUS_SWITCH),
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
    clearHandoff: async (c) => {
      const done = await clearHandoffByMail(db, {
        candidateId,
        applicationId: c.applicationId,
        gmailMessageId: c.gmailMessageId,
      });
      if (done.ok) return "cleared";
      return done.error.kind === "Changed" ? "changed" : "not_eligible";
    },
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
