import {
  beginAccountCreation,
  countAccountsStartedToday,
  type Db,
  hasTenantSecret,
  isSubsystemOn,
  moveAccount,
  readAccountTenant,
  readConsentPolicy,
  recordConsent,
} from "@northstar/db";
import { type AccountStatus, CandidateId } from "@northstar/domain";
import type { MasterKey } from "../../vault/key.js";
import { useAccountPassword } from "../../vault/open.js";
import { generateTenantPassword, storeAccountPassword } from "../../vault/store.js";
import { type ApplyPorts, dbVaultPorts } from "../ports.js";
import { accountPrecheck, type PrecheckReads } from "./precheck.js";
import { type AccountPorts, type AccountSite, runAccountSteps } from "./run.js";
import type { VerificationPort } from "./verification.js";

// The account steps' ports on the real write paths (NS-322 slice 3d, ADR-0039 item 3), for one
// run: one candidate, one tenant, one submission claim. Every write goes through its own write
// path (the tenant registry, the vault, consent), so each check stays where it is. The site and the
// verification wait come from the caller, which binds them to the run's browser and mail reads.

// The kill switch that pauses new accounts and resets (ADR-0039 item 9).
export const ACCOUNT_CREATE_SUBSYSTEM = "account_create";
// Who the registry and the vault record for every move, seal and opening here.
const ACTOR = "agent:apply";

export type AccountRun = {
  candidateId: string;
  tenantKey: string;
  // The run's submission claim: the account's start records it, and the vault opens only under it.
  claimId: string;
};

// A port's failure leaves as its class name only: a database error can quote its parameters, here
// sealed bytes or a notice's text (security review of 3d-1).
export class AccountPortError extends Error {
  constructor(readonly causeClass: string) {
    super(`account port failed: ${causeClass}`);
    this.name = "AccountPortError";
  }
}

async function scrubbed<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    throw new AccountPortError(e instanceof Error ? e.constructor.name : "Unknown");
  }
}

// The reads the precheck and the engine share, on the tenant's stored rows.
export function dbPrecheckReads(
  db: Db,
  candidateId: CandidateId,
  tenantKey: string,
): PrecheckReads & Pick<AccountPorts, "readTenant"> {
  return {
    readTenant: () =>
      scrubbed(async () => {
        const view = await readAccountTenant(db, candidateId, tenantKey);
        if (!view) return null;
        return { ...view, hasPassword: await hasTenantSecret(db, candidateId, tenantKey) };
      }),
    accountCreateOn: () => scrubbed(() => isSubsystemOn(db, candidateId, ACCOUNT_CREATE_SUBSYSTEM)),
    newAccountsToday: () => scrubbed(() => countAccountsStartedToday(db, candidateId)),
  };
}

export function dbAccountPorts(
  db: Db,
  masterKey: MasterKey,
  run: AccountRun,
  bound: { site: AccountSite; verification: VerificationPort },
): AccountPorts {
  const candidateId = CandidateId.parse(run.candidateId);
  const tenant = { candidateId, tenantKey: run.tenantKey };
  const vault = dbVaultPorts(db);
  return {
    ...dbPrecheckReads(db, candidateId, run.tenantKey),
    beginCreation: () =>
      scrubbed(async () => {
        const begun = await beginAccountCreation(db, {
          ...tenant,
          actor: ACTOR,
          claimId: run.claimId,
        });
        if (begun.ok) return { won: true };
        // The locked count found today's limit used up: nothing was written.
        if (begun.error.kind === "DailyLimit") return { won: false, reason: "daily_limit" };
        // AlreadyStarted or NotFound: the engine reads the tenant again and never creates.
        return { won: false };
      }),
    // StaleStatus and every other refusal are false: nothing was written.
    move: (from: AccountStatus, to: AccountStatus, reason: string) =>
      scrubbed(
        async () => (await moveAccount(db, { ...tenant, from, to, reason, actor: ACTOR })).ok,
      ),
    newPassword: () => generateTenantPassword(),
    // Bound like the opening: only under the run's live claim whose package names this tenant.
    sealPassword: (password) =>
      scrubbed(
        async () =>
          (
            await storeAccountPassword(vault, masterKey, {
              ...tenant,
              actor: ACTOR,
              claimId: run.claimId,
              password,
            })
          ).ok,
      ),
    // Bound to the run's claim, its live approval and the package naming this tenant (3c).
    openPassword: () =>
      scrubbed(async () => {
        const opened = await useAccountPassword(vault, masterKey, {
          ...tenant,
          actor: ACTOR,
          claimId: run.claimId,
        });
        return opened.ok ? opened.value : null;
      }),
    consentPolicy: () => scrubbed(() => readConsentPolicy(db, candidateId)),
    // The write path reads Paul's policy again in its own transaction and refuses marketing.
    // Under "ask per site" it refuses every notice (AskPaul), the pinned one too, so the run stops
    // at `consent` until notices are checked against the package's pinned hash (ADR-0039 item 5).
    recordConsent: (notice) =>
      scrubbed(
        async () =>
          (
            await recordConsent(db, {
              ...tenant,
              kind: notice.kind,
              noticeUrl: notice.url,
              text: notice.text,
            })
          ).ok,
      ),
    verification: bound.verification,
    site: bound.site,
  };
}

export type AccountStepsDeps = {
  // The vault's master key, read for each run that runs the steps and never kept.
  masterKey: () => Promise<MasterKey>;
  verification: VerificationPort;
};

// The Apply Gateway's `accountSteps` port (NS-322 slice 3d-2b): the precheck over the tenant's
// stored rows, and the engine over dbAccountPorts under the run's claim, on the submission's own
// browser session through its account view. The tenant comes only from the loaded package, and
// the view loads the package's own apply URL, which must be that tenant's site.
export function dbAccountSteps(
  db: Db,
  deps: AccountStepsDeps,
): NonNullable<ApplyPorts["accountSteps"]> {
  return {
    precheck: (candidateId, account) =>
      accountPrecheck(dbPrecheckReads(db, candidateId, account.tenantKey), account),
    run: async ({ candidateId, claimId, account, applyUrl, driver }) => {
      // A browser with no account view can't run them: Paul's, before anything is opened.
      if (driver.accountSite === undefined) return { kind: "needs_human", reason: "page_changed" };
      // The registry first (ADR-0039 item 3): a tenant the engine would stop at once is stopped
      // here, before the site is loaded or the vault key read. The engine reads it again.
      const tenant = await dbPrecheckReads(db, candidateId, account.tenantKey).readTenant();
      if (!tenant) return { kind: "needs_human", reason: "not_registered" };
      if (tenant.paulOwned) return { kind: "needs_human", reason: "pauls_own_account" };
      if (tenant.email !== account.email) return { kind: "needs_human", reason: "account_changed" };
      if (tenant.status === "needs_human" || tenant.status === "locked") {
        return { kind: "needs_human", reason: "account_needs_you" };
      }
      // Then the view: its tenant and host checks (and a deferred browser's missing view) refuse
      // before the vault key's file is read.
      const site = await driver.accountSite({ applyUrl, tenantKey: account.tenantKey });
      const masterKey = await deps.masterKey();
      return runAccountSteps(
        dbAccountPorts(
          db,
          masterKey,
          { candidateId, tenantKey: account.tenantKey, claimId },
          { site, verification: deps.verification },
        ),
        { candidateId, claimId, account },
      );
    },
  };
}
