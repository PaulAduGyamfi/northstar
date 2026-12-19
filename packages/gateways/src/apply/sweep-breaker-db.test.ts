import { randomUUID } from "node:crypto";
import {
  applySchema,
  CLAIM_STALE_AFTER_MS,
  claimSubmission,
  type Db,
  decideApprovals,
  isSubsystemOn,
  requestApproval,
} from "@northstar/db";
import {
  admitProfileSites,
  asProfileRuleDecision,
  backdateKillSwitches,
  createTestDb,
  seedApplication,
  seedProfileRuleAttempt,
  setGateClock,
} from "@northstar/db/testing";
import {
  CandidateId,
  PROFILE_RULE_NAME,
  packageSha256,
  packageSubject,
  UNDO_WINDOW_MS,
} from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import { afterEach, beforeEach, expect, it } from "vitest";
import { admit } from "./guard.js";
import { dbSweepPorts } from "./ports.js";
import { sweepStaleClaims } from "./stale.js";
import { profileRuleSwitches } from "./steps.js";
import { makePackage } from "./test/fixtures.js";

// The per-site breaker (NS-572) through the stale-claim sweep and the gateway's own admission, on
// the real write paths (PGlite): an ambiguous run the sweep closes is the second unverified send by
// the built-in rule on Greenhouse, so Greenhouse goes off, and the next rule-approved send there is
// held back. Synthetic ids and the fixtures' example packages only.

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
// The run's times sit an hour before the database's real now(): Greenhouse was turned on before
// them, and a switch row is stamped by now() (the same clock as the Gate's outside tests).
let base = new Date();

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  base = new Date(Date.now() - 60 * 60_000);
  await admitProfileSites(db, candidateId, ["greenhouse"]);
  await backdateKillSwitches(db, candidateId, new Date(base.getTime() - 60 * 60_000));
  await setGateClock(db, base);
});

afterEach(() => close());

async function approved(p: ReturnType<typeof makePackage>): Promise<string> {
  const requested = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: packageSubject(p),
    contentSha256: packageSha256(p),
    facts: null,
    actor: "agent:apply",
    idempotencyKey: `test:${p.packageId}`,
  });
  if (!requested.ok) throw new Error(requested.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  return outcome.value.decisionId;
}

it("switches Greenhouse off when the sweep closes the second unverified send in a row, and the gateway then holds the next one back", async () => {
  // The first: a rule-approved Greenhouse send that pressed and saw no receipt.
  // On another application (any id: the seed writes with triggers off), so this run's own claim
  // isn't refused as a second submission of one application.
  await seedProfileRuleAttempt(db, {
    candidateId,
    applicationId: randomUUID(),
    site: "greenhouse",
    reason: "no_confirmation",
    at: new Date(base.getTime() - 30 * 60_000),
  });

  // The second: a rule-approved run claims, then dies; the sweep closes it as outcome_unknown.
  const pkg = makePackage("greenhouse", { applicationId });
  const decisionId = await approved(pkg);
  await asProfileRuleDecision(db, decisionId, "greenhouse");
  await setGateClock(db, new Date(base.getTime() + UNDO_WINDOW_MS));
  const claimed = await claimSubmission(db, {
    candidateId,
    applicationId,
    decisionId,
    ats: "greenhouse",
    postingId: pkg.postingId,
  });
  if (!claimed.ok || !claimed.value.claimed) throw new Error("not claimed");
  await setGateClock(db, new Date(base.getTime() + UNDO_WINDOW_MS + CLAIM_STALE_AFTER_MS + 1000));
  const closed = await sweepStaleClaims(dbSweepPorts(db), candidateId);

  // The gateway's own admission for the next rule-approved Greenhouse send, on the real switches.
  const ports = {
    isSubsystemOn: (c: CandidateId, s: string) => isSubsystemOn(db, c, s),
    acquireCall: async () => ({ allowed: true as const, probe: false as const }),
  };
  const held = await admit(
    ports,
    candidateId,
    "greenhouse",
    trace.getTracer("test").startSpan("test"),
    undefined,
    [],
    profileRuleSwitches(
      { decidedBy: "policy", ruleName: PROFILE_RULE_NAME },
      "greenhouse",
      pkg.applyUrl,
    ),
  );
  const reasons = (
    await db
      .select({ reason: applySchema.applySubmission.reason })
      .from(applySchema.applySubmission)
  )
    .map((r) => r.reason)
    .sort();
  expect([
    closed,
    reasons,
    await isSubsystemOn(db, candidateId, "agent:profile-send.greenhouse"),
    held.ok ? null : held.error,
  ]).toEqual([
    [claimed.value.submission.submissionId],
    ["no_confirmation", "outcome_unknown"],
    false,
    { kind: "HeldBack", by: "kill_switch", what: "agent:profile-send.greenhouse", retryAt: null },
  ]);
});
