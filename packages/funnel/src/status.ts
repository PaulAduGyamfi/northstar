import type {
  ApplicationStatus,
  MailKind,
  MailProposalReason,
  MailVerifiedBy,
} from "@northstar/domain";
import {
  MAIL_HANDOFF_FROM,
  MAIL_MOVABLE_FROM,
  mailClearsHandoff,
  mailStatusDecision,
} from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import { errorName } from "./inbox.js";

// Emails that move an application's status (NS-321, INB-004, INB-011), after `funnel inbox`
// sorts mail. The model only said what kind of email it is; `mailStatusChange` (plain code)
// decides. A move happens by itself only for an email matchMail linked from a verified sender;
// anything else that would move a status waits for Paul as a proposal. Ids and codes only.

// Paul's pause switch for this step (NS-335, RES-008): off, it reads and writes nothing. The
// kill-switch pattern already takes `agent:<name>`; the Status page always offers it.
export const MAIL_STATUS_SWITCH = "agent:mail-status";

// Ordinary moves use a recent window. Receipts for open handoffs use the last press instead.
export const STATUS_WINDOW_DAYS = 14;
// Moves and proposals a run writes at most, and emails it reads at most (most are no-ops).
export const MAX_STATUS_ACTIONS = 25;
export const MAX_STATUS_EXAMINE = 200;

export type StatusCandidate = {
  gmailMessageId: string;
  applicationId: string;
  kind: MailKind;
  source: "match" | "other";
  // Which domain vouched for the sender (NS-335); only `company` moves a status by itself.
  verifiedBy: MailVerifiedBy;
  classifiedBy: "rules" | "model";
  taggedReceipt?: boolean;
  status: ApplicationStatus;
};

type Outcome = { ok: true } | { ok: false };

// What clearing a handoff did (NS-427): `cleared` (or already, by an earlier run), `not_eligible`
// when there is no pressed may-have-gone stop for this email to clear (nothing to do), and
// `changed` when the application moved on meanwhile.
export type ClearOutcome = "cleared" | "not_eligible" | "changed";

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
  // Authenticated application tags on still-open handoffs only. Pull lazily after the
  // ordinary step so a Gmail outage cannot block moves from stored classifications.
  receipts?: (limit: number) => AsyncIterable<StatusCandidate | "more" | "paused">;
  // moveByMail by `system`: the move and its event in one transaction, keyed per email.
  move: (c: StatusCandidate, to: ApplicationStatus) => Promise<Outcome>;
  // recordMailStatusProposal: one `mail.status_proposed` event, keyed per email.
  propose: (
    c: StatusCandidate,
    to: ApplicationStatus,
    reason: MailProposalReason,
  ) => Promise<Outcome>;
  // clearHandoffByMail (NS-427): closes the stop and moves the application to submitted, then
  // confirmed, by `system`, each keyed per email. It checks the stop again from storage.
  clearHandoff: (c: StatusCandidate) => Promise<ClearOutcome>;
};

export type StatusReport = {
  // Paul paused the step (`agent:mail-status` off): nothing was read or written.
  paused: boolean;
  moved: number;
  proposed: number;
  // Handoffs a confirmation email cleared (NS-427): each also moved its application to confirmed.
  cleared: number;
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
    cleared: 0,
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
      // A confirmation about an application waiting on Paul is read too (NS-427): it may clear
      // the handoff, never move the status the ordinary way.
      const rows = await deps.candidates(
        since,
        [...MAIL_MOVABLE_FROM, MAIL_HANDOFF_FROM],
        MAX_STATUS_EXAMINE,
      );
      // Each application's status as this run leaves it: a second email about the same one
      // decides from the first one's move, not the status read before it.
      const status = new Map<string, ApplicationStatus>();
      async function* candidates() {
        yield* rows;
        if (deps.receipts && rows.length < MAX_STATUS_EXAMINE) {
          yield* deps.receipts(Math.min(10, MAX_STATUS_EXAMINE - rows.length));
        }
      }
      for await (const c of candidates()) {
        if (c === "paused") {
          r.paused = true;
          break;
        }
        if (c === "more") {
          r.moreWaiting = true;
          break;
        }
        if (r.moved + r.proposed + r.cleared >= MAX_STATUS_ACTIONS) {
          r.moreWaiting = true;
          break;
        }
        const current = status.get(c.applicationId) ?? c.status;
        const link = { source: c.source, verifiedBy: c.verifiedBy };
        if (current === "needs_human") {
          // Only the strictest email may say a stopped application went out; any other does
          // nothing here, and Paul's card keeps "I submitted it".
          if (
            !mailClearsHandoff({
              kind: c.kind,
              current,
              link,
              classifiedBy: c.classifiedBy,
              taggedReceipt: c.taggedReceipt === true,
            })
          ) {
            continue;
          }
          if (!(await deps.isOn())) {
            r.paused = true;
            break;
          }
          const done = await deps.clearHandoff({ ...c, status: current });
          if (done === "cleared") {
            r.cleared++;
            status.set(c.applicationId, "confirmed");
          } else if (done === "changed") r.refused++;
          continue;
        }
        const change = mailStatusDecision({
          kind: c.kind,
          current,
          link,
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
        "northstar.mail_status.cleared": r.cleared,
        "northstar.mail_status.refused": r.refused,
        ...(r.stoppedBy ? { "northstar.mail_status.stopped_by": r.stoppedBy } : {}),
      });
      span.end();
    }
    return r;
  });
}
