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
import { dbVaultPorts } from "../ports.js";
import type { AccountPorts, AccountSite } from "./run.js";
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
    readTenant: () =>
      scrubbed(async () => {
        const view = await readAccountTenant(db, candidateId, run.tenantKey);
        if (!view) return null;
        return { ...view, hasPassword: await hasTenantSecret(db, candidateId, run.tenantKey) };
      }),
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
    accountCreateOn: () => scrubbed(() => isSubsystemOn(db, candidateId, ACCOUNT_CREATE_SUBSYSTEM)),
    newAccountsToday: () => scrubbed(() => countAccountsStartedToday(db, candidateId)),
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
