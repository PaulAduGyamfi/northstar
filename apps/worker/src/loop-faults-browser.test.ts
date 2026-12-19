import { handoffSubmittedKey, markHandoffSubmitted } from "@northstar/api";
import {
  applySchema,
  type Db,
  listOpenHandoffs,
  readBreakers,
  resolveHandoff,
  schema,
  setKillSwitch,
} from "@northstar/db";
import { createTestDb, setGateClock } from "@northstar/db/testing";
import { ApplicationFailure } from "@temporalio/common";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CHROMIUM, GREENHOUSE_HOSTS, IN_CI, routedLaunch, stubAtsPages } from "./test/ats-pages.js";
import { fakeAts, loop, seedCandidate } from "./test/loop-harness.js";

let db: Db;
let close: () => Promise<void>;
let stub: ReturnType<typeof stubAtsPages>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
  stub = stubAtsPages();
  await stub.start();
});
afterEach(async () => {
  // The browser asked for nothing but the ATS's own pages (every other request is aborted, and
  // none may even be tried).
  const asked = new Set(stub.browserRequests);
  // Every test here opens the form, so an empty list would mean the recording broke.
  expect(asked.size).toBeGreaterThan(0);
  expect([...asked].filter((o) => !GREENHOUSE_HOSTS.some((h) => o === `https://${h}`))).toEqual([]);
  await stub.stop();
  await close();
});

const RUN_1 = "11111111-1111-4111-8111-111111111111";

// `stepTimeoutMs` is the driver's limit per browser step: short, so a hang ends quickly, unless a
// test needs the step to outlast what it does meanwhile.
async function approvedRound(stepTimeoutMs?: number) {
  if (CHROMIUM === null) throw new Error("no Chromium for the form driver: install it first");
  const candidateId = await seedCandidate(db);
  const ats = fakeAts();
  const l = loop(db, candidateId, ats, {
    chromiumPath: CHROMIUM,
    launch: routedLaunch(stub, stepTimeoutMs),
  });
  await l.poll();
  await l.startPass();
  const applicationId = l.applicationOf();
  await l.runOnce(applicationId, RUN_1);
  await l.approve();
  await l.relay();
  return { candidateId, l, applicationId };
}

// The submit faults (NS-372 slice 2, #791), in the real Chromium as the beta test runs it: the
// worker's own submit activity, the Apply Gateway and the Playwright form driver against the stub
// ATS's pages on 127.0.0.1. Each fault is checked three ways: it ends visibly (a handoff, a breaker,
// a letter), the stub receives at most one application, and it recovers. In CI a missing browser
// fails these tests instead of skipping them.
const withBrowser = it.runIf(CHROMIUM !== null || IN_CI);
const claims = async () => (await db.select().from(applySchema.applySubmission)).length;
const status = async () => (await db.select().from(schema.application))[0]?.status;

withBrowser(
  "a pause carried through: held back while off, then sent exactly once, and a retry sends nothing more",
  async () => {
    const { candidateId, l, applicationId } = await approvedRound();
    const pause = (enabled: boolean) =>
      setKillSwitch(db, {
        candidateId,
        subsystem: "auto_apply",
        enabled,
        actor: "user",
        reason: enabled ? "Back on" : "Pause for a test",
      });
    await pause(false);
    const held = await l.submit(applicationId);
    const receivedWhileHeld = stub.received.length;
    await pause(true);
    const sent = await l.submit(applicationId);
    const retry = await l.submit(applicationId);
    expect({
      held: held.kind === "refused" && held.refusal,
      receivedWhileHeld,
      sent: sent.kind === "done" && [sent.outcome, sent.replayed],
      retry: retry.kind === "done" && [retry.outcome, retry.replayed],
      received: stub.received.length,
      claims: await claims(),
      status: await status(),
    }).toEqual({
      held: "HeldBack",
      receivedWhileHeld: 0,
      sent: ["submitted", false],
      retry: ["submitted", true],
      received: 1,
      claims: 1,
      status: "submitted",
    });
  },
  90_000,
);

withBrowser(
  "a form that asks a new required question after approval: nothing typed or sent, a handoff, and Paul's own send closes it",
  async () => {
    const { candidateId, l, applicationId } = await approvedRound();
    stub.fault.form = "changed";
    const step = await l.submit(applicationId);
    const handoffs = await listOpenHandoffs(db, candidateId);
    const retry = await l.submit(applicationId);
    // Paul fills the new question himself and presses "I submitted it": the API's own two steps
    // (`apps/api/src/bin.ts` binds them to `POST /handoffs/resolve`): the handoff's outcome, then
    // the application's move once under the handoff's own key.
    const handoffId = handoffs[0]?.handoffId ?? "";
    const resolved = await resolveHandoff(db, { candidateId, handoffId, outcome: "submitted" });
    const moved = await markHandoffSubmitted(
      db,
      candidateId,
      applicationId,
      handoffSubmittedKey(applicationId, handoffId),
    );
    expect({
      step: step.kind === "done" && [step.outcome, step.reason],
      received: stub.received.length,
      handoffs: handoffs.map((h) => h.reason),
      retry: retry.kind === "done" && [retry.outcome, retry.replayed],
      resolved: [resolved.ok, moved.ok],
      status: await status(),
      claims: await claims(),
    }).toEqual({
      // The new required question is one the approved package never answered (NS-361).
      step: ["needs_human", "unmapped_required"],
      received: 0,
      handoffs: ["unmapped_required"],
      retry: ["needs_human", true],
      resolved: [true, true],
      status: "submitted",
      claims: 1,
    });
  },
  90_000,
);

withBrowser(
  "the submit answers 503: a handoff, the application received once, and a retry never sends it again",
  async () => {
    const { candidateId, l, applicationId } = await approvedRound();
    stub.fault.submit = 503;
    const step = await l.submit(applicationId);
    const retry = await l.submit(applicationId);
    const breaker = (await readBreakers(db, candidateId)).find(
      (b) => b.dependency === "ats:greenhouse",
    );
    expect({
      step: step.kind === "done" && [step.outcome, step.reason],
      retry: retry.kind === "done" && [retry.outcome, retry.replayed],
      received: stub.received.length,
      handoffs: (await listOpenHandoffs(db, candidateId)).map((h) => h.reason),
      status: await status(),
      // A page the ATS served is the ATS answering (NS-206): only a timeout counts against it.
      breaker: [breaker?.status, breaker?.consecutiveFailures],
    }).toEqual({
      step: ["needs_human", "no_confirmation"],
      retry: ["needs_human", true],
      received: 1,
      handoffs: ["no_confirmation"],
      status: "needs_human",
      breaker: ["closed", 0],
    });
  },
  90_000,
);

withBrowser(
  "the submit never answers: a timeout counts against the ATS's breaker, a handoff, and nothing is sent twice",
  async () => {
    const { candidateId, l, applicationId } = await approvedRound();
    stub.fault.submit = "hang";
    const step = await l.submit(applicationId);
    const retry = await l.submit(applicationId);
    const breaker = (await readBreakers(db, candidateId)).find(
      (b) => b.dependency === "ats:greenhouse",
    );
    expect({
      step: step.kind === "done" && [step.outcome, step.reason],
      retry: retry.kind === "done" && [retry.outcome, retry.replayed],
      // The post reached the ATS before it stopped answering: it may have gone out, so it is
      // Paul's to check, never sent again.
      received: stub.received.length,
      handoffs: (await listOpenHandoffs(db, candidateId)).map((h) => h.reason),
      breaker: [breaker?.status, breaker?.consecutiveFailures, breaker?.lastError],
    }).toEqual({
      step: ["needs_human", "driver_error"],
      retry: ["needs_human", true],
      received: 1,
      handoffs: ["driver_error"],
      breaker: ["closed", 1, "Timeout"],
    });
  },
  90_000,
);

withBrowser(
  "a worker that dies mid-submit: a retry meets the live claim, the sweep closes the dead one as a handoff, and nothing is sent",
  async () => {
    // A step limit longer than the test, so the first call is still under way when the sweep runs.
    const { candidateId, l, applicationId } = await approvedRound(120_000);
    // The page never answers while the first call is under way: the stand-in for a worker that
    // died with its claim taken.
    stub.fault.open = "hang";
    // How the failure reaches Temporal (NS-536): a StepError naming the error's class only.
    const first = l
      .submit(applicationId)
      .catch((e: Error) => (e instanceof ApplicationFailure ? `${e.type}:${e.message}` : e.name));
    await vi.waitFor(async () => expect(await claims()).toBe(1), { timeout: 20_000 });
    const retry = await l.submit(applicationId);
    // Fifteen minutes later by the Gate's clock the sweep finds the claim dead.
    await setGateClock(db, new Date(Date.now() + 20 * 60_000));
    const swept = await l.sweep();
    const handoffs = await listOpenHandoffs(db, candidateId);
    // The dead worker's browser goes with it.
    await stub.stop();
    const firstEnded = await first;
    const handoffsAfter = await listOpenHandoffs(db, candidateId);
    const after = await l.submit(applicationId);
    expect({
      retry: retry.kind === "refused" && retry.refusal,
      swept,
      handoffs: handoffs.map((h) => h.reason),
      // The dead call, cut off, finds its claim already closed and changes nothing.
      firstEnded,
      handoffsAfter: handoffsAfter.map((h) => h.reason),
      launches: l.launches.length,
      received: stub.received.length,
      after: after.kind === "done" && [after.outcome, after.replayed],
      claims: await claims(),
      status: await status(),
    }).toEqual({
      retry: "InProgress",
      swept: { closed: 1 },
      handoffs: ["outcome_unknown"],
      firstEnded: "StepError:ApplyInvariantError",
      handoffsAfter: ["outcome_unknown"],
      launches: 1,
      received: 0,
      after: ["needs_human", true],
      claims: 1,
      status: "needs_human",
    });
  },
  90_000,
);
