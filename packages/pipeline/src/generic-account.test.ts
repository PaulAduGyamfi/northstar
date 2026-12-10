import { type Db, moveAccount, registerTenant } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountPartFor } from "./generic-account.js";

// The general filler package's account part (NS-322, ADR-0039 item 1) against a tenant the
// registry already holds, on PGlite. Synthetic tenant, host and address only. Only the run's own
// moves are made here (by `agent:apply`): Paul's moves live in packages/db and the API.

const HOST = "acme.wd5.myworkdayjobs.com";
const POSTING = `https://${HOST}/careers/job/Remote/Engineer_R1`;
const CONTACT = { firstName: "Test", lastName: "Person", email: "test@example.com", phone: null };
const EARLIER = "test+ns-abcdef@example.com";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
});
afterEach(() => close());

const part = () => accountPartFor(db, { candidateId, applyUrl: POSTING, contact: CONTACT });

async function register(url = `https://${HOST}/`): Promise<void> {
  const registered = await registerTenant(db, {
    candidateId,
    tenantKey: "workday:acme",
    tenantUrl: url,
    accountEmail: EARLIER,
    actor: "agent:apply",
  });
  if (!registered.ok) throw new Error(registered.error.kind);
}

// The account moved on by a run (none → creating → `to`), as the account steps move it.
async function accountAt(to: "needs_human" | "active"): Promise<void> {
  const steps = [
    ["none", "creating"],
    ["creating", to],
  ] as const;
  for (const [from, next] of steps) {
    const moved = await moveAccount(db, {
      candidateId,
      tenantKey: "workday:acme",
      from,
      to: next,
      reason: "test_step",
      actor: "agent:apply",
    });
    if (!moved.ok) throw new Error(moved.error.kind);
  }
}

describe("accountPartFor on a tenant already registered (NS-322)", () => {
  it("keeps the address it was registered with", async () => {
    await register();
    const found = await part();
    expect(found.kind === "account" && [found.account.email, found.account.mode]).toEqual([
      EARLIER,
      "create",
    ]);
  });

  it("signs in, never creating again, once the account is active", async () => {
    await register();
    await accountAt("active");
    const found = await part();
    expect(found.kind === "account" && found.account.mode).toBe("sign_in");
  });

  it("waits for Paul while the account waits on him", async () => {
    await register();
    await accountAt("needs_human");
    expect(await part()).toEqual({ kind: "needs_you" });
  });

  it("waits for Paul when the site was registered on another of Workday's hosts", async () => {
    await register("https://acme.wd1.myworkdayjobs.com/");
    expect(await part()).toEqual({ kind: "needs_you" });
  });

  it("gives no account part for a page on a site with no account wall", async () => {
    expect(
      await accountPartFor(db, {
        candidateId,
        applyUrl: "https://careers.example.com/jobs/42",
        contact: CONTACT,
      }),
    ).toEqual({ kind: "none" });
  });
});
