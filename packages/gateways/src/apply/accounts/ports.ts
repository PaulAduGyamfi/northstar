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
import { generateTenantPassword, storeTenantPassword } from "../../vault/store.js";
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
    async readTenant() {
      const view = await readAccountTenant(db, candidateId, run.tenantKey);
      if (!view) return null;
      return { ...view, hasPassword: await hasTenantSecret(db, candidateId, run.tenantKey) };
    },
    async beginCreation() {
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
    },
    async move(from: AccountStatus, to: AccountStatus, reason: string) {
      const moved = await moveAccount(db, { ...tenant, from, to, reason, actor: ACTOR });
      return moved.ok;
    },
    accountCreateOn: () => isSubsystemOn(db, candidateId, ACCOUNT_CREATE_SUBSYSTEM),
    newAccountsToday: () => countAccountsStartedToday(db, candidateId),
    newPassword: () => generateTenantPassword(),
    async sealPassword(password) {
      const stored = await storeTenantPassword(vault, masterKey, {
        ...tenant,
        actor: ACTOR,
        password,
      });
      return stored.ok;
    },
    async openPassword() {
      // Bound to the run's claim, its live approval and the package naming this tenant (3c).
      const opened = await useAccountPassword(vault, masterKey, {
        ...tenant,
        actor: ACTOR,
        claimId: run.claimId,
      });
      return opened.ok ? opened.value : null;
    },
    consentPolicy: () => readConsentPolicy(db, candidateId),
    async recordConsent(notice) {
      // The write path reads Paul's policy again in its own transaction and refuses marketing.
      const kept = await recordConsent(db, {
        ...tenant,
        kind: notice.kind,
        noticeUrl: notice.url,
        text: notice.text,
      });
      return kept.ok;
    },
    verification: bound.verification,
    site: bound.site,
  };
}
