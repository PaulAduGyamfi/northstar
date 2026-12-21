import { randomUUID } from "node:crypto";
import type { ProofView, SubmissionView } from "@northstar/db";
import {
  type ApplicationPackage,
  type ApplicationStatus,
  type CallDecision,
  type CallOutcome,
  err,
  type GenericApplicationPackage,
  genericPackageSha256,
  type NeedsHumanReason,
  nextStatus,
  ok,
  packageSha256,
  packageSubject,
  type SiteAnswer,
  type SubmissionTrace,
} from "@northstar/domain";
import type { FormDriver, PageState } from "../driver.js";
import type {
  GenericFill,
  GenericFormDriver,
  GenericPageState,
  GenericUpload,
} from "../generic-driver.js";
import type { ApplyPorts } from "../ports.js";
import { COVER, RESUME, sha } from "./fixtures.js";

// In-memory stand-ins for the database write paths (their own tests run on PGlite in
// packages/db) and a scripted browser. They keep the behavior the gateway relies on: one claim
// per idempotency key, one per requisition, and the state machine's legal moves.

export type FakeWorld = {
  ports: ApplyPorts;
  status: () => ApplicationStatus;
  submissions: SubmissionView[];
  proofs: ProofView[];
  driverCalls: { open: number; submit: number; close: number };
  // What the gateway told the breakers: dependency, outcome and the probe's token.
  reports: { dependency: string; outcome: CallOutcome; probeToken: string | null }[];
  // The switches and breakers it asked about, in order.
  checks: string[];
  // Every withdrawal the gateway asked the Gate for (NS-211).
  withdrawals: { requestId: string; newContentSha256: string }[];
  // How each move to submitted said it went out (INB-007).
  submittedVia: string[];
  // A decision id for this package; with a refusal, the Gate refuses it that way.
  approve: (pkg: ApplicationPackage, refusal?: "Rejected" | "Undone" | "UndoWindowOpen") => string;
  // The same for a general filler package (NS-316 slice 6).
  approveGeneric: (pkg: GenericApplicationPackage) => string;
  // What the generic driver was given: the host it was bound to, its fills and uploads.
  generic: { hosts: string[]; fills: GenericFill[]; uploads: GenericUpload[] };
  // What the gateway kept of a stopped submission (NS-358), and the order of screenshot and close.
  diagnostics: { submissionId: string; trace: SubmissionTrace; screenshotPng: Uint8Array | null }[];
  // Each needs_human's stage, in order (NS-322 slice 3d-2c).
  stages: string[];
  browserOrder: ("screenshot" | "close")[];
  // Each press the gateway recorded (NS-389), with how many clicks the drivers had made by then.
  presses: { submissionId: string; submitsBefore: number }[];
  // The missing fields' names each needs_human was given, in order (NS-361, NS-162).
  missingFields: (readonly string[] | undefined)[];
  // The site's answer each needs_human was given, in order (NS-562).
  siteAnswers: (string | null | undefined)[];
};

export function fakeWorld(script: {
  open?: () => Promise<PageState>;
  submit?: () => Promise<PageState>;
  close?: () => Promise<void>;
  initialStatus?: ApplicationStatus;
  // Whether a repeated in-progress claim is past CLAIM_STALE_AFTER_MS (the database decides).
  claimStale?: boolean;
  // Kill switches that are off (every other one is on).
  switchesOff?: string[];
  // The breaker's answer (allowed, no probe, by default); a throw stands for Postgres down.
  breaker?: (dependency: string) => Promise<CallDecision>;
  // How the Gate refuses a withdrawal (it accepts one by default).
  withdrawRefusal?: "NotApproved" | "UndoWindowOpen" | "AlreadyClosed";
  // Who the Gate says decided: Paul ("user", the default) or an auto-approve policy.
  decidedBy?: "user" | "policy";
  // The rule a policy decision names (ADR-0050); none by default.
  ruleName?: string;
  // Whether the application's job posting is closed (NS-218; open by default).
  postingClosed?: boolean;
  // A generic driver (NS-316 slice 6): bound only when a page is scripted for it.
  genericOpen?: () => Promise<GenericPageState>;
  genericSubmit?: () => Promise<GenericPageState>;
  // Why the generic driver's last open answered another page (NS-461); absent, it has no such method.
  genericPageProblem?: () => Promise<string | null>;
  // The generic driver's code for the site's answer (NS-562); absent, it has no such method.
  genericSiteAnswer?: () => Promise<SiteAnswer | null>;
  // The drivers' screenshot (NS-358); absent, the drivers have none.
  screenshot?: () => Promise<Uint8Array | null>;
  // How the diagnostic store behaves: keeps it (the default), throws, or isn't bound at all.
  diagnosticStore?: "keep" | "throw" | "refuse" | "unbound";
  // How the press store behaves (NS-389): records it (the default), throws, or refuses.
  pressStore?: "keep" | "throw" | "refuse";
}): FakeWorld {
  const presses: FakeWorld["presses"] = [];
  const missingFields: FakeWorld["missingFields"] = [];
  const siteAnswers: FakeWorld["siteAnswers"] = [];
  const diagnostics: FakeWorld["diagnostics"] = [];
  const stages: string[] = [];
  const browserOrder: FakeWorld["browserOrder"] = [];
  const screenshotPort = script.screenshot
    ? {
        screenshot: async () => {
          browserOrder.push("screenshot");
          return script.screenshot ? script.screenshot() : null;
        },
      }
    : {};
  const submittedVia: string[] = [];
  let status: ApplicationStatus = script.initialStatus ?? "awaiting_approval";
  type GateRefusal = "Rejected" | "Undone" | "UndoWindowOpen";
  type Approval = {
    requestId: string;
    subject: string;
    hash: string;
    refusal?: GateRefusal;
    withdrawn?: boolean;
  };
  const approvals = new Map<string, Approval>();
  const withdrawals: FakeWorld["withdrawals"] = [];
  const submissions: SubmissionView[] = [];
  const proofs: ProofView[] = [];
  const keys = new Map<string, SubmissionView>();
  const requisitions = new Set<string>();
  const driverCalls = { open: 0, submit: 0, close: 0 };
  const reports: FakeWorld["reports"] = [];
  const checks: string[] = [];
  const files = new Map([
    [sha(RESUME), RESUME],
    [sha(COVER), COVER],
  ]);

  const generic: FakeWorld["generic"] = { hosts: [], fills: [], uploads: [] };
  const genericDriver: GenericFormDriver = {
    open: async () => {
      driverCalls.open++;
      if (!script.genericOpen) throw new Error("no page scripted");
      return script.genericOpen();
    },
    fillAndSubmit: async (fills, uploads, beforeClick) => {
      await beforeClick?.();
      driverCalls.submit++;
      generic.fills.push(...fills);
      generic.uploads.push(...uploads);
      if (!script.genericSubmit) throw new Error("no submit scripted");
      return script.genericSubmit();
    },
    close: async () => {
      driverCalls.close++;
      browserOrder.push("close");
    },
    ...screenshotPort,
    ...(script.genericPageProblem ? { pageProblem: script.genericPageProblem } : {}),
    ...(script.genericSiteAnswer ? { siteAnswer: script.genericSiteAnswer } : {}),
  };

  const driver: FormDriver = {
    open: async () => {
      driverCalls.open++;
      if (!script.open) throw new Error("no page scripted");
      return script.open();
    },
    fillAndSubmit: async (_fills, _uploads, beforeClick) => {
      await beforeClick?.();
      driverCalls.submit++;
      if (!script.submit) throw new Error("no submit scripted");
      return script.submit();
    },
    close: async () => {
      driverCalls.close++;
      browserOrder.push("close");
      if (script.close) await script.close();
    },
    ...screenshotPort,
  };

  const finish = (id: string, to: "submitted" | "needs_human", reason: NeedsHumanReason | null) => {
    const s = submissions.find((x) => x.submissionId === id);
    if (s === undefined || s.status !== "in_progress") return null;
    s.status = to;
    s.reason = reason;
    s.finishedAt = new Date();
    return s;
  };

  const ports: ApplyPorts = {
    // The frozen sites' kept code stays covered (NS-477): the freeze has its own test.
    headlessAllowed: () => true,
    verifyApproval: async (input) => {
      const a = approvals.get(input.decisionId);
      if (!a) return err({ kind: "NotFound" as const });
      if (a.subject !== input.subject) return err({ kind: "SubjectMismatch" as const });
      if (a.withdrawn) return err({ kind: "Withdrawn" as const });
      if (a.hash !== input.contentSha256) return err({ kind: "ContentChanged" as const });
      if (a.refusal === "UndoWindowOpen") {
        return err({ kind: "UndoWindowOpen" as const, effectiveAt: new Date(0) });
      }
      if (a.refusal) return err({ kind: a.refusal });
      return ok({
        decisionId: input.decisionId,
        requestId: a.requestId,
        decidedBy: script.decidedBy ?? "user",
        ruleName: script.ruleName ?? null,
        effectiveAt: new Date(0),
      });
    },
    requestOfDecision: async (input) => {
      const a = approvals.get(input.decisionId);
      return a ? ok({ requestId: a.requestId }) : err({ kind: "NotFound" as const });
    },
    // Like the Gate: a gateway withdrawal needs an approval whose content really changed.
    withdrawApproval: async (input) => {
      if (input.by !== "gateway") throw new Error("the gateway only withdraws as a gateway");
      withdrawals.push({ requestId: input.requestId, newContentSha256: input.newContentSha256 });
      if (script.withdrawRefusal === "UndoWindowOpen") {
        return err({ kind: "UndoWindowOpen" as const, effectiveAt: new Date(0) });
      }
      if (script.withdrawRefusal) return err({ kind: script.withdrawRefusal });
      const entry = [...approvals.entries()].find(([, a]) => a.requestId === input.requestId);
      if (!entry) return err({ kind: "NotFound" as const });
      const [decisionId, a] = entry;
      if (a.hash === input.newContentSha256) return err({ kind: "ContentUnchanged" as const });
      a.withdrawn = true;
      return ok({ withdrawalId: randomUUID(), requestId: input.requestId, decisionId });
    },
    claimSubmission: async (input) => {
      const key = `application:${input.applicationId}:submit`;
      const existing = keys.get(key);
      if (existing) {
        const proof = proofs.find((p) => p.submissionId === existing.submissionId) ?? null;
        const stale = existing.status === "in_progress" && (script.claimStale ?? true);
        return ok({ claimed: false as const, submission: { ...existing }, proof, stale });
      }
      const requisition = `${input.ats}:${input.postingId}`;
      if (requisitions.has(requisition)) return err({ kind: "DuplicateRequisition" as const });
      const s: SubmissionView = {
        submissionId: randomUUID(),
        applicationId: input.applicationId,
        decisionId: input.decisionId,
        ats: input.ats,
        status: "in_progress",
        reason: null,
        startedAt: new Date(),
        finishedAt: null,
      };
      submissions.push(s);
      keys.set(key, s);
      requisitions.add(requisition);
      return ok({ claimed: true as const, submission: { ...s } });
    },
    recordSubmitted: async (_c, id, proof) => {
      const s = finish(id, "submitted", null);
      if (!s) return err({ kind: "NotInProgress" as const });
      const stored: ProofView = {
        proofId: randomUUID(),
        submissionId: id,
        confirmationHtml: proof.confirmationHtml,
        htmlSha256: sha(new TextEncoder().encode(proof.confirmationHtml)),
        screenshotPng: proof.screenshotPng,
        screenshotSha256: sha(proof.screenshotPng),
        fieldValues: proof.fieldValues,
        resumeSha256: proof.resumeSha256,
        capturedAt: new Date(),
      };
      proofs.push(stored);
      return ok({ submission: { ...s }, proof: stored });
    },
    recordNeedsHuman: async (_c, id, reason, _url, missing, stage, _card, siteAnswer) => {
      stages.push(stage ?? "form");
      missingFields.push(missing);
      siteAnswers.push(siteAnswer);
      const s = finish(id, "needs_human", reason);
      return s ? ok({ ...s }) : err({ kind: "NotInProgress" as const });
    },
    transitionApplication: async (input) => {
      if (input.to === "submitted") submittedVia.push(input.submittedVia ?? "missing");
      if (input.from !== status) {
        return err({
          kind: "StaleStatus" as const,
          applicationId: input.applicationId,
          expected: input.from,
          actual: status,
        });
      }
      const next = nextStatus(input.from, input.to);
      if (!next.ok) return next;
      status = next.value;
      // The gateway only reads ok/error from a transition.
      return ok({ replayed: false } as never);
    },
    recordSubmitPressed: async (_c, submissionId) => {
      if (script.pressStore === "throw") throw new TypeError("store down");
      if (script.pressStore === "refuse") {
        return { ok: false as const, error: { kind: "NotInProgress" as const } };
      }
      presses.push({ submissionId, submitsBefore: driverCalls.submit });
      return { ok: true as const, value: { replayed: false } };
    },
    isPostingClosed: async () => script.postingClosed ?? false,
    readFile: async (hash) => files.get(hash) ?? null,
    openDriver: () => driver,
    ...(script.genericOpen
      ? {
          openGenericDriver: (host: string) => {
            generic.hosts.push(host);
            return genericDriver;
          },
        }
      : {}),
    isSubsystemOn: async (_c, subsystem) => {
      checks.push(subsystem);
      return !(script.switchesOff ?? []).includes(subsystem);
    },
    acquireCall: async (_c, dependency) => {
      checks.push(dependency);
      return script.breaker ? script.breaker(dependency) : { allowed: true, probe: false };
    },
    recordCallOutcome: async (_c, dependency, outcome, probeToken) => {
      reports.push({ dependency, outcome, probeToken });
    },
    ...(script.diagnosticStore === "unbound"
      ? {}
      : {
          recordDiagnostic: async (_c, submissionId, diagnostic) => {
            if (script.diagnosticStore === "throw") throw new TypeError("store down");
            if (script.diagnosticStore === "refuse") {
              return { ok: false as const, error: { kind: "NotEnded" as const } };
            }
            diagnostics.push({ submissionId, ...diagnostic });
            return { ok: true as const, value: { diagnosticId: "d-1", replayed: false } };
          },
        }),
  };

  return {
    ports,
    status: () => status,
    submissions,
    proofs,
    driverCalls,
    reports,
    checks,
    withdrawals,
    submittedVia,
    generic,
    diagnostics,
    stages,
    browserOrder,
    presses,
    missingFields,
    siteAnswers,
    approveGeneric: (pkg) => {
      const id = randomUUID();
      approvals.set(id, {
        requestId: randomUUID(),
        subject: `application_package:${pkg.packageId}`,
        hash: genericPackageSha256(pkg),
      });
      return id;
    },
    approve: (pkg, refusal) => {
      const id = randomUUID();
      const record = {
        requestId: randomUUID(),
        subject: packageSubject(pkg),
        hash: packageSha256(pkg),
      };
      approvals.set(id, refusal ? { ...record, refusal } : record);
      return id;
    },
  };
}
