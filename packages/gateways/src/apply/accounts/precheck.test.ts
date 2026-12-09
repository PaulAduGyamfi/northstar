import { MAX_NEW_TENANTS_PER_DAY } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { accountPrecheck, nextUtcDay, type PrecheckReads } from "./precheck.js";
import type { TenantState } from "./run.js";

// NS-322 slice 3d-2a: what the account step answers before the submission is claimed. Synthetic
// data only.

const EMAIL = "test@example.com";
const account = (mode: "create" | "sign_in") => ({
  tenantKey: "workday:example",
  mode,
  email: EMAIL,
  noticeSha256: null,
});
const tenant = (over: Partial<TenantState> = {}): TenantState => ({
  status: "none",
  email: EMAIL,
  paulOwned: false,
  startedByClaim: null,
  startClaimLive: false,
  hasPassword: false,
  ...over,
});
const reads = (
  state: TenantState | null,
  on = true,
  today = 0,
): PrecheckReads & { asked: string[] } => {
  const asked: string[] = [];
  return {
    asked,
    readTenant: async () => state,
    accountCreateOn: async () => {
      asked.push("switch");
      return on;
    },
    newAccountsToday: async () => {
      asked.push("count");
      return today;
    },
  };
};

describe("accountPrecheck", () => {
  it("lets a sign-in go on without reading anything, since a sign-in never waits or creates", async () => {
    const r = reads(tenant({ status: "creating", startedByClaim: "c", startClaimLive: true }));
    expect([await accountPrecheck(r, account("sign_in")), r.asked]).toEqual(["go", []]);
  });

  it("waits when another run's claim is live on an account being made", async () => {
    for (const status of ["creating", "verifying"] as const) {
      const r = reads(tenant({ status, startedByClaim: "other", startClaimLive: true }));
      expect(await accountPrecheck(r, account("create"))).toBe("wait");
    }
  });

  it("goes on when the starting run's claim is no longer live, for the engine to sign in or stop", async () => {
    const r = reads(tenant({ status: "creating", startedByClaim: "other", startClaimLive: false }));
    expect(await accountPrecheck(r, account("create"))).toBe("go");
  });

  it("holds a new account back while account creation is paused", async () => {
    const r = reads(tenant(), false);
    expect([await accountPrecheck(r, account("create")), r.asked]).toEqual([
      { heldBack: "paused" },
      ["switch"],
    ]);
  });

  it("holds a new account back once today's new accounts are used up", async () => {
    const r = reads(tenant(), true, MAX_NEW_TENANTS_PER_DAY);
    expect(await accountPrecheck(r, account("create"))).toEqual({ heldBack: "daily_limit" });
  });

  it("lets a new account go on below the day's limit", async () => {
    const r = reads(tenant(), true, MAX_NEW_TENANTS_PER_DAY - 1);
    expect(await accountPrecheck(r, account("create"))).toBe("go");
  });

  it("goes on for a stop the engine hands to Paul after the claim: no tenant, his own, or another email", async () => {
    const answers = [];
    for (const state of [null, tenant({ paulOwned: true }), tenant({ email: "x@example.com" })]) {
      const r = reads(state, false);
      answers.push([await accountPrecheck(r, account("create")), r.asked.length]);
    }
    expect(answers).toEqual([
      ["go", 0],
      ["go", 0],
      ["go", 0],
    ]);
  });

  it("never asks the switch or the count for an account already made", async () => {
    const r = reads(tenant({ status: "active" }), false, MAX_NEW_TENANTS_PER_DAY);
    expect([await accountPrecheck(r, account("create")), r.asked]).toEqual(["go", []]);
  });
});

describe("nextUtcDay", () => {
  it("is the next UTC midnight, also at the end of a month", () => {
    expect(nextUtcDay(new Date("2026-12-31T23:59:00Z")).toISOString()).toBe(
      "2027-01-01T00:00:00.000Z",
    );
  });
});
