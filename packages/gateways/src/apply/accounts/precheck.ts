import { MAX_NEW_TENANTS_PER_DAY, type PackageAccount } from "@northstar/domain";
import type { TenantState } from "./run.js";

// The account step's look before the submission is claimed (NS-322 slice 3d-2a). A claim spends
// the approval's one run, so what would only make the run wait (another run creating this account)
// or hold back (account creation paused, today's new accounts used up) is answered here, with
// nothing claimed, and the worker comes back later. Everything else goes on to the claim, where
// `runAccountSteps` decides again under the run's own claim and the write paths' locks.

export type AccountPrecheck = "go" | "wait" | { heldBack: "paused" | "daily_limit" };

export type PrecheckReads = {
  readTenant(): Promise<TenantState | null>;
  accountCreateOn(): Promise<boolean>;
  newAccountsToday(): Promise<number>;
};

export async function accountPrecheck(
  reads: PrecheckReads,
  account: PackageAccount,
): Promise<AccountPrecheck> {
  // A sign-in never creates: the engine stops or signs in, neither of which waits.
  if (account.mode !== "create") return "go";
  const tenant = await reads.readTenant();
  // No tenant, Paul's own, another email, or one only Paul can move: the engine stops it for
  // Paul after the claim, which is where that handoff belongs.
  if (!tenant || tenant.paulOwned || tenant.email !== account.email) return "go";
  // Another run's claim is live on this account (no claim of ours exists yet, so any live
  // starting claim is another run's): never step on it (ACC-006).
  if (
    (tenant.status === "creating" || tenant.status === "verifying") &&
    tenant.startedByClaim !== null &&
    tenant.startClaimLive
  ) {
    return "wait";
  }
  // A new account would start: the same two holds the engine applies (ADR-0039 item 9).
  if (tenant.status === "none") {
    if (!(await reads.accountCreateOn())) return { heldBack: "paused" };
    if ((await reads.newAccountsToday()) >= MAX_NEW_TENANTS_PER_DAY) {
      return { heldBack: "daily_limit" };
    }
  }
  return "go";
}

// The next UTC midnight: today's new-account count starts again then.
export function nextUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}
