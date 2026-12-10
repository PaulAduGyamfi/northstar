import { type Db, listConsentRecords, readAccountTenant, setCompanyDomain } from "@northstar/db";
import { createTestDb, seedApplication } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { capped } from "../oracle-drive.js";
import { dbOracleSteps } from "./oracle-ports.js";
import type { VerificationPort, WaitResult } from "./verification.js";

// An Oracle package's steps on the real write paths (NS-391 slice 3d-2): the registry, the
// company's own domains, consent, on PGlite; and the verification wait kept to the run's time.
// A made-up tenant and example.com addresses only.

const TENANT = "oracle:acme";
const SITE = "https://acme.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/";
const EMAIL = "ada+ns-abc123@example.com";
const NEVER: VerificationPort = {
  open: async () => ({ ok: true, windowId: "w1" }),
  wait: () => new Promise<WaitResult>(() => {}),
};

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let companyId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "submitting");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  companyId = seeded.companyId;
});
afterEach(async () => {
  await close();
});

const steps = () =>
  dbOracleSteps(db, { verification: NEVER, keyForQuestion: async () => () => null });
const signIn = (email = EMAIL) =>
  steps().signIn({ candidateId, applicationId, tenantKey: TENANT, siteUrl: SITE, email });

describe("dbOracleSteps", () => {
  it("registers the site under the package's email the first time, and reads it back", async () => {
    const ports = await signIn();
    expect([
      await ports.readTenant(),
      (await readAccountTenant(db, candidateId, TENANT))?.email,
    ]).toEqual([{ status: "none", email: EMAIL, paulOwned: false }, EMAIL]);
  });

  it("keeps a site's first address, so a later package with another one stops on it", async () => {
    await signIn();
    const later = await signIn("other@example.com");
    expect((await later.readTenant())?.email).toBe(EMAIL);
  });

  it("gives the application's own company's domains as the code's senders, none before Paul enters one", async () => {
    const before = await (await signIn()).senderDomains();
    await setCompanyDomain(db, {
      candidateId,
      companyId,
      domain: "acme.example.com",
      action: "add",
    });
    const after = await (await signIn()).senderDomains();
    expect([before, after]).toEqual([[], ["acme.example.com"]]);
  });

  it("keeps the terms notice against the registered site under the default policy", async () => {
    const ports = await signIn();
    const kept = await ports.recordConsent({ kind: "terms", url: SITE, text: "Made-up terms." });
    expect([kept, (await listConsentRecords(db, candidateId)).map((r) => r.tenantKey)]).toEqual([
      true,
      [TENANT],
    ]);
  });
});

describe("capped", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers a wait that would outlast the run as reads unavailable", async () => {
    vi.useFakeTimers();
    const port = capped(NEVER, Date.now() + 1_000);
    const waiting = port.wait("c", "w1");
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await waiting).toEqual({ status: "unavailable", windowId: "w1", reason: "held_back" });
  });

  it("passes a wait that ends in time through as it is", async () => {
    const verified: WaitResult = { status: "resend", windowId: "w1" };
    const port = capped({ ...NEVER, wait: async () => verified }, Date.now() + 60_000);
    expect(await port.wait("c", "w1")).toEqual(verified);
  });

  it("never waits once the run's time is spent", async () => {
    const port = capped(NEVER, Date.now() - 1);
    expect(await port.wait("c", "w1")).toEqual({
      status: "unavailable",
      windowId: "w1",
      reason: "held_back",
    });
  });
});
