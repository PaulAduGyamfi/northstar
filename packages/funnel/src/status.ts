import type { ApplicationStatus, MailKind, MailProposalReason } from "@northstar/domain";
import { MAIL_MOVABLE_FROM, mailStatusDecision } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import { errorName } from "./inbox.js";

// Emails that move an application's status (NS-321, INB-004, INB-011), after `funnel inbox`
// sorts mail. The model only said what kind of email it is; `mailStatusChange` (plain code)
// decides. A move happens by itself only for an email matchMail linked from a verified sender;
// anything else that would move a status waits for Paul as a proposal. Ids and codes only.

// Paul's pause switch for this step (NS-335, RES-008): off, it reads and writes nothing. The
// kill-switch pattern already takes `agent:<name>`; the Status page always offers it.
export const MAIL_STATUS_SWITCH = "agent:mail-status";

// Emails received longer ago than this never move anything: old news isn't a new status.
export const STATUS_WINDOW_DAYS = 14;
// Moves and proposals a run writes at most, and emails it reads at most (most are no-ops).
export const MAX_STATUS_ACTIONS = 25;
export const MAX_STATUS_EXAMINE = 200;

export type StatusCandidate = {
  gmailMessageId: string;
  applicationId: string;
  kind: MailKind;
  source: "match" | "other";
  senderVerified: boolean;
  classifiedBy: "rules" | "model";
  status: ApplicationStatus;
};

type Outcome = { ok: true } | { ok: false };

export type StatusDeps = {
  now: () => Date;
  // isSubsystemOn(MAIL_STATUS_SWITCH): asked before anything is read.
  isOn: () => Promise<boolean>;
  // readMailStatusCandidates: sorted emails about an application, not handled yet, oldest first.
  candidates: (
    since: Date,
    movable: ReadonlyArray<{ kind: MailKind; from: readonly ApplicationStatus[] }>,
    limit: number,
  ) => Promise<readonly StatusCandidate[]>;
  // moveByMail by `system`: the move and its event in one transaction, keyed per email.
  move: (c: StatusCandidate, to: ApplicationStatus) => Promise<Outcome>;
  // recordMailStatusProposal: one `mail.status_proposed` event, keyed per email.
  propose: (
    c: StatusCandidate,
    to: ApplicationStatus,
    reason: MailProposalReason,
  ) => Promise<Outcome>;
};

export type StatusReport = {
  // Paul paused the step (`agent:mail-status` off): nothing was read or written.
  paused: boolean;
  moved: number;
  proposed: number;
  // A move or proposal refused (the status changed meanwhile): left for a later run.
  refused: number;
  // Why the step stopped early (the database failing); null when it got through.
  stoppedBy: string | null;
  moreWaiting: boolean;
};

export async function runStatusMoves(deps: StatusDeps): Promise<StatusReport> {
  const r: StatusReport = {
    paused: false,
    moved: 0,
    proposed: 0,
    refused: 0,
    stoppedBy: null,
    moreWaiting: false,
  };
  return trace.getTracer("@northstar/funnel").startActiveSpan("mail.status_moves", async (span) => {
    try {
      // A switch that can't be read throws below and stops the step: never counts as on.
      if (!(await deps.isOn())) {
        r.paused = true;
        return r;
      }
      const since = new Date(deps.now().getTime() - STATUS_WINDOW_DAYS * 86_400_000);
      const rows = await deps.candidates(since, MAIL_MOVABLE_FROM, MAX_STATUS_EXAMINE);
      // Each application's status as this run leaves it: a second email about the same one
      // decides from the first one's move, not the status read before it.
      const status = new Map<string, ApplicationStatus>();
      for (const c of rows) {
        if (r.moved + r.proposed >= MAX_STATUS_ACTIONS) {
          r.moreWaiting = true;
          break;
        }
        const current = status.get(c.applicationId) ?? c.status;
        const change = mailStatusDecision({
          kind: c.kind,
          current,
          // Until slice 2 stores which domain vouched (a migration), a verified sender counts as
          // the company's, as in NS-321. Slice 2 reads `verifiedBy` from the stored link.
          link: { source: c.source, verifiedBy: c.senderVerified ? "company" : null },
          classifiedBy: c.classifiedBy,
        });
        if (change.action === "none") continue;
        // Asked again before each write, so Paul's pause holds at once, even mid-run.
        if (!(await deps.isOn())) {
          r.paused = true;
          break;
        }
        const at = { ...c, status: current };
        if (change.action === "apply") {
          const done = await deps.move(at, change.to);
          if (done.ok) {
            r.moved++;
            status.set(c.applicationId, change.to);
          } else r.refused++;
        } else {
          const done = await deps.propose(at, change.to, change.reason);
          if (done.ok) r.proposed++;
          else r.refused++;
        }
      }
      if (rows.length >= MAX_STATUS_EXAMINE) r.moreWaiting = true;
    } catch (e) {
      // The database failing stops the step; keys make the next run safe to repeat.
      r.stoppedBy = errorName(e);
    } finally {
      span.setAttributes({
        "northstar.mail_status.paused": r.paused,
        "northstar.mail_status.moved": r.moved,
        "northstar.mail_status.proposed": r.proposed,
        "northstar.mail_status.refused": r.refused,
        ...(r.stoppedBy ? { "northstar.mail_status.stopped_by": r.stoppedBy } : {}),
      });
      span.end();
    }
    return r;
  });
}
