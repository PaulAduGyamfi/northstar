import {
  type ApplyLimits,
  acquireCall,
  claimSubmission,
  type Db,
  DEFAULT_APPLY_LIMITS,
  isPostingClosed,
  isSubsystemOn,
  listHalfClosedClaims,
  listHalfFinishedClaims,
  listStaleClaims,
  openAccountSecret,
  openSealedSecret,
  recordCallOutcome,
  recordDiagnostic,
  recordNeedsHuman,
  recordSubmitPressed,
  recordSubmitted,
  requestOfDecision,
  resumeLayoutCurrent,
  storeAccountSecret,
  storeSealedSecret,
  transitionApplication,
  verifyApproval,
  withdrawApproval,
} from "@northstar/db";
import type {
  CallDecision,
  CallOutcome,
  CandidateId,
  ContactDetails,
  GenericFormPage,
  LaterPageValue,
  MappedField,
  PackageAccount,
  PackageFile,
  SubmissionTrace,
} from "@northstar/domain";
import type { AccountOpenPorts, OpenPorts } from "../vault/open.js";
import type { AccountStorePorts, StorePorts } from "../vault/store.js";
import type { OracleSignInPorts } from "./accounts/oracle-run.js";
import type { AccountPrecheck } from "./accounts/precheck.js";
import type { AccountOutcome } from "./accounts/run.js";
import type { VerificationPort } from "./accounts/verification.js";
import type { KeyForQuestion } from "./browser/oracle-plan.js";
import type { FormDriver } from "./driver.js";
import type { GenericFormDriver } from "./generic-driver.js";
import type { SweepPorts } from "./stale.js";

// The browser steps the gateway reports to `onStep`.
export type ApplyStep = "open" | "submit" | "close";

// Everything the Apply Gateway touches, so tests can pass fakes and production passes the
// database (dbPorts). The database functions are the real write paths: the Gate's
// verifyApproval, requestOfDecision and withdrawApproval, the submission ledger and
// transitionApplication.
export type ApplyPorts = {
  // Whether the general filler may send on this apply URL with no one at the screen (NS-477,
  // ADR-0078). Unbound, it is the freeze itself (`headlessSendSite`): Ashby and hosted Lever only.
  // Only tests of the frozen sites' kept code bind it, to keep that code covered.
  headlessAllowed?: (applyUrl: string) => boolean;
  verifyApproval: (
    input: Parameters<typeof verifyApproval>[1],
  ) => ReturnType<typeof verifyApproval>;
  // The request a decision id belongs to, and the gateway's withdrawal of an approval whose
  // package changed for good (NS-211): used only after verifyApproval said ContentChanged.
  requestOfDecision: (
    input: Parameters<typeof requestOfDecision>[1],
  ) => ReturnType<typeof requestOfDecision>;
  withdrawApproval: (
    input: Parameters<typeof withdrawApproval>[1],
  ) => ReturnType<typeof withdrawApproval>;
  claimSubmission: (
    input: Parameters<typeof claimSubmission>[1],
  ) => ReturnType<typeof claimSubmission>;
  recordSubmitted: (
    candidateId: CandidateId,
    submissionId: string,
    proof: Parameters<typeof recordSubmitted>[3],
  ) => ReturnType<typeof recordSubmitted>;
  recordNeedsHuman: (
    candidateId: CandidateId,
    submissionId: string,
    reason: Parameters<typeof recordNeedsHuman>[3],
    // The package's apply URL: a challenge opens a handoff to it for Paul (NS-121).
    applyUrl?: string,
    // The required fields the package didn't fill, on `unmapped_required` (NS-361).
    missingFields?: readonly string[],
    // `account` for an account step's stop, before the form opened (NS-322 slice 3d-2c).
    stage?: Parameters<typeof recordNeedsHuman>[6],
    // False when Northstar skips the application (e.g. CAPTCHA) instead of opening a handoff card.
    openHandoffCard?: Parameters<typeof recordNeedsHuman>[7],
    // What the job site answered, one fixed code, for the application's page (NS-562).
    siteAnswer?: Parameters<typeof recordNeedsHuman>[8],
  ) => ReturnType<typeof recordNeedsHuman>;
  transitionApplication: (
    input: Parameters<typeof transitionApplication>[1],
  ) => ReturnType<typeof transitionApplication>;
  // Records, right before the driver presses submit, that this claim pressed (NS-389): from then on
  // it counts toward the daily cap and the gap. Required, so no binding can undercount; a failed
  // write presses nothing.
  recordSubmitPressed: (
    candidateId: CandidateId,
    submissionId: string,
    phase?: "account" | "submit",
  ) => ReturnType<typeof recordSubmitPressed>;
  // Whether the application's job posting has closed (NS-218, SRC-010), asked right before the
  // claim so nothing goes to a dead posting.
  isPostingClosed: (candidateId: CandidateId, applicationId: string) => Promise<boolean>;
  // The bytes of an approved file by its SHA-256, or null if it is gone.
  resumeLayoutCurrent?: (
    candidateId: CandidateId,
    applicationId: string,
    sha: string,
  ) => Promise<boolean>;
  readFile: (sha256: string) => Promise<Uint8Array | null>;
  // A fresh browser session for one submission, bound to the adapter's own hosts (NS-225): the
  // ones the apply URL was already checked against.
  openDriver: (hosts: readonly string[]) => FormDriver;
  // A browser session for a general filler package (NS-316 slice 6), bound to the apply URL's
  // host alone. Optional until the real driver lands: unbound, a generic package is held back with
  // nothing claimed.
  openGenericDriver?: (host: string, applicationId?: string) => GenericFormDriver;
  // The account steps of a general filler package with an account part (NS-322 slice 3d-2a,
  // ADR-0039). Optional: unbound, such a package is refused right after the Gate
  // (`AccountStepNotBuilt`). `precheck` looks before the claim, so a wait or a hold claims
  // nothing; `run` is `runAccountSteps` under the run's claim, on the submission's own browser
  // session, its ports bound through `dbAccountPorts` by the worker (slice 3d-2b).
  accountSteps?: {
    precheck: (candidateId: CandidateId, account: PackageAccount) => Promise<AccountPrecheck>;
    run: (input: {
      candidateId: CandidateId;
      claimId: string;
      account: PackageAccount;
      // The loaded package's apply URL: the account view loads it (its tenant must be the
      // account's), so the steps start on the very site the form is on.
      applyUrl: string;
      driver: GenericFormDriver;
    }) => Promise<AccountOutcome>;
  };
  // An Oracle Recruiting Cloud package's steps (NS-391 slice 3d), bound by the worker. Optional:
  // unbound, an Oracle package is refused right after the Gate (`OracleNotBuilt`). `signIn` registers
  // the site's tenant under the package's own email (the first time) and answers the sign-in run's
  // stored reads and the verification port, never the site: the gateway hands that over itself.
  // `keyForQuestion` reads an employer question by the pipeline's own factual rule.
  oracleSteps?: {
    signIn: (input: {
      candidateId: CandidateId;
      applicationId: string;
      tenantKey: string;
      siteUrl: string;
      email: string;
    }) => Promise<Omit<OracleSignInPorts, "site">>;
    keyForQuestion: (input: {
      candidateId: CandidateId;
      applicationId: string;
    }) => Promise<KeyForQuestion>;
  };
  // Maps a general filler form's later page (ADR-0034 item 6, NS-162) from the values Paul approved
  // for later pages, by code's own reading of each label over the stored context (the worker binds
  // `mapLaterPage` from packages/pipeline). `used` counts each key's fields filled on earlier pages
  // (by `valueKeyId`). It answers the fields to fill, each exactly an approved value, and the
  // required fields it couldn't fill. Optional: unbound, every later page stops for Paul.
  mapLaterPage?: (input: {
    candidateId: CandidateId;
    applicationId: string;
    page: GenericFormPage;
    values: readonly LaterPageValue[];
    used: ReadonlyMap<string, number>;
    // The approved package's own contact and resume, which the values were resolved against.
    contact: ContactDetails;
    resume: PackageFile;
  }) => Promise<{ fields: MappedField[]; missing: string[] }>;
  // Told which browser step starts (NS-225 slice 4), so the worker can heartbeat while a long
  // step runs. Optional and side-effect free: it may only report, never decide, and a hook that
  // throws is ignored. Never passed a field value, URL or page.
  // The wait for a site's emailed code after the press (`formEmailCode`): the worker's
  // verification port, read-only over Paul's stored grant. Optional: unbound (fill-only, tests),
  // no window opens and no code is typed.
  verification?: VerificationPort;
  onStep?: (step: ApplyStep) => void;
  // Keeps what the browser saw when a submission stopped (NS-358): the step trace and the last
  // page's screenshot, in the local database only. Optional: unbound, nothing is kept, and the
  // ending is recorded as before. Its failure never fails the ending.
  recordDiagnostic?: (
    candidateId: CandidateId,
    submissionId: string,
    diagnostic: { trace: SubmissionTrace; screenshotPng: Uint8Array | null },
  ) => ReturnType<typeof recordDiagnostic>;
  // The stored kill switches and breakers (NS-206, RES-002/008), asked at the moment it acts.
  isSubsystemOn: (candidateId: CandidateId, subsystem: string) => Promise<boolean>;
  acquireCall: (candidateId: CandidateId, dependency: string) => Promise<CallDecision>;
  recordCallOutcome: (
    candidateId: CandidateId,
    dependency: string,
    outcome: CallOutcome,
    // The token acquireCall gave the probe; null for any other call.
    probeToken: string | null,
  ) => Promise<void>;
};

// `limits` come from loadApplyLimits at the entry point (NS-143), never from a caller per call.
export function dbPorts(
  db: Db,
  deps: Pick<
    ApplyPorts,
    | "readFile"
    | "openDriver"
    | "onStep"
    | "openGenericDriver"
    | "accountSteps"
    | "mapLaterPage"
    | "oracleSteps"
    | "verification"
  >,
  limits: ApplyLimits = DEFAULT_APPLY_LIMITS,
): ApplyPorts {
  return {
    verifyApproval: (input) => verifyApproval(db, input),
    resumeLayoutCurrent: (c, id, sha) => resumeLayoutCurrent(db, c, id, sha),
    requestOfDecision: (input) => requestOfDecision(db, input),
    withdrawApproval: (input) => withdrawApproval(db, input),
    claimSubmission: (input) => claimSubmission(db, input, limits),
    recordSubmitted: (c, s, p) => recordSubmitted(db, c, s, p),
    recordNeedsHuman: (c, s, r, url, missing, stage, openHandoffCard, siteAnswer) =>
      recordNeedsHuman(db, c, s, r, url, missing, stage, openHandoffCard, siteAnswer),
    recordDiagnostic: (c, s, d) => recordDiagnostic(db, c, s, d),
    transitionApplication: (input) => transitionApplication(db, input),
    recordSubmitPressed: (c, s, phase) => recordSubmitPressed(db, c, s, phase),
    isPostingClosed: (c, applicationId) => isPostingClosed(db, c, applicationId),
    isSubsystemOn: (c, subsystem) => isSubsystemOn(db, c, subsystem),
    acquireCall: (c, dependency) => acquireCall(db, { candidateId: c, dependency }),
    recordCallOutcome: async (c, dependency, outcome, probeToken) => {
      await recordCallOutcome(db, { candidateId: c, dependency, outcome, probeToken });
    },
    ...deps,
  };
}

// The sweep's ports on the real write paths: the ledger's stale, half-closed and half-finished
// claim reads, its needs_human write and transitionApplication.
export function dbSweepPorts(db: Db): SweepPorts {
  return {
    listStaleClaims: (candidateId) => listStaleClaims(db, candidateId),
    listHalfClosedClaims: (candidateId) => listHalfClosedClaims(db, candidateId),
    listHalfFinishedClaims: (candidateId) => listHalfFinishedClaims(db, candidateId),
    recordNeedsHuman: (c, s, r) => recordNeedsHuman(db, c, s, r),
    transitionApplication: (input) => transitionApplication(db, input),
  };
}

// The vault's ports on the real write paths (NS-122): storing sealed rows, and handing one out
// with its access recorded. Decryption itself stays in src/vault/open.ts.
export function dbVaultPorts(
  db: Db,
): StorePorts & OpenPorts & AccountOpenPorts & AccountStorePorts {
  return {
    storeAccountSecret: (input) => storeAccountSecret(db, input),
    storeSealedSecret: (input) => storeSealedSecret(db, input),
    openSealedSecret: (input) => openSealedSecret(db, input),
    openAccountSecret: (input) => openAccountSecret(db, input),
  };
}
