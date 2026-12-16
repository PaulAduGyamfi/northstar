import type { Db } from "@northstar/db";
import {
  clearHandoffByMail,
  isSubsystemOn,
  moveByMail,
  readMailStatusCandidates,
  readTaggedHandoffMail,
  recordMailStatusProposal,
  recordReceiptCheck,
} from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { type GmailClient, GmailError, matchesTaggedReceipt } from "@northstar/inbox";
import { findOlderReceipts, type ReceiptHistory } from "./receipt-search.js";
import { MAIL_STATUS_SWITCH, type StatusDeps } from "./status.js";

// The status step's ports on the database (NS-321): Paul's pause switch (NS-335), the stored
// candidates, a move by `system` through `transitionApplication`, and a stored proposal. Shared by
// `funnel inbox`, the worker's reads and their tests.
export function dbStatusDeps(
  db: Db,
  candidateId: CandidateId,
  now = () => new Date(),
  gmail?: Pick<GmailClient, "getFull">,
  history?: ReceiptHistory,
): StatusDeps {
  const isOn = () => isSubsystemOn(db, candidateId, MAIL_STATUS_SWITCH);
  return {
    now,
    isOn,
    async *receipts(limit) {
      if (!gmail) return;
      if (!(await isOn())) return yield "paused";
      const discovery = history ? await findOlderReceipts(db, candidateId, history, isOn) : "done";
      if (discovery === "paused") return yield "paused";
      const rows = await readTaggedHandoffMail(db, candidateId, limit + 1);
      for (const row of rows.slice(0, limit)) {
        if (!(await isOn())) return yield "paused";
        let matched = row.matched;
        if (matched === null) {
          try {
            matched = matchesTaggedReceipt(await gmail.getFull(row.gmailMessageId), row);
          } catch (e) {
            // Deleted mail cannot prove delivery. Transient errors keep the item for next run.
            if (!(e instanceof GmailError && e.status === 404)) throw e;
            matched = false;
          }
          if (!(await isOn())) return yield "paused";
          await recordReceiptCheck(db, candidateId, row.linkId, matched);
        }
        if (matched)
          yield {
            applicationId: row.applicationId,
            gmailMessageId: row.gmailMessageId,
            kind: "confirmation",
            status: "needs_human",
            source: "match",
            verifiedBy: row.verifiedBy,
            classifiedBy: "rules",
            taggedReceipt: true,
          };
      }
      if (rows.length > limit || discovery === "more") yield "more";
    },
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
