import {
  applicationPackageSchema,
  applySchema,
  approvalSchema,
  type Db,
  listOpenDeadLetters,
  listOpenHandoffs,
  readBreakers,
  readPipelineState,
  readSystemHealth,
  recordPostingCheck,
  schema,
  setKillSwitch,
  withdrawClosedApplications,
} from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import type { CandidateId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { boardUrl, FORM_URL, fakeAts, loop, seedCandidate } from "./test/loop-harness.js";

// The fault-injection test of the whole application loop (NS-372, #791): synthetic jobs through
// the worker's own board poll, starter, pipeline activities, the Gate, the decision relay and the
// submit activity on PGlite, with one fault injected at a time. Each fault is checked three ways:
// it ends visibly (a dead letter, a handoff, a breaker or switch Status shows, a feed line), nothing
// goes out twice, and the loop finishes once the fault clears. Only the ATS and Temporal are fakes.

const RUN_1 = "11111111-1111-4111-8111-111111111111";
const RUN_2 = "22222222-2222-4222-8222-222222222222";

// Each test walks the whole loop on PGlite, several seconds on a busy CI runner (the beta test
// sets its own limit for the same reason); the default 5 s cut two of them off mid-run there.
vi.setConfig({ testTimeout: 60_000 });

let db: Db;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDb());
});
afterEach(() => close());

describe("the loop with no fault (the harness itself)", () => {
  it("takes a found job to an approved round that the relay signals once", async () => {
    const candidateId = await seedCandidate(db);
    const ats = fakeAts();
    const l = loop(db, candidateId, ats);
    await l.poll();
    await l.startPass();
    const applicationId = l.applicationOf();
    const piped = await l.runOnce(applicationId, RUN_1);
    const { decided } = await l.approve();
    const relayed = await l.relay();
    expect([piped.kind, decided.ok, relayed, ats.requests]).toEqual([
      "submission_started",
      true,
      { signalled: 1, skipped: 0, failed: 0 },
      [boardUrl("globex"), FORM_URL],
    ]);
  });
});

// Moves the wall clock (the breakers' and the watches' schedules read it) without faking timers.
// Only Date is faked, and it stands still between moves: two breaker changes of the same status at
// one instant would share an event key, so a test opening a breaker twice must move the clock.
function laterBy(minutes: number) {
  vi.setSystemTime(new Date(Date.now() + minutes * 60_000));
}

describe("the board read fails (5xx or no answer)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([503, "no_answer"] as const)(
    "%s opens Greenhouse's breaker after 5 reads, Status shows it, and the next pass finds the job once",
    async (fault) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const boards = ["b1", "b2", "b3", "b4", "b5"];
      const candidateId = await seedCandidate(db, boards);
      const ats = fakeAts();
      for (const b of boards) ats.faults.set(boardUrl(b), fault);
      const l = loop(db, candidateId, ats);

      const failed = await l.poll();
      const breaker = (await readBreakers(db, candidateId)).find(
        (b) => b.dependency === "source:greenhouse",
      );
      const status = (await readSystemHealth(db, candidateId)).subsystems.find(
        (s) => s.subsystem === "source:greenhouse",
      );
      const jobsWhileDown = await db.select().from(schema.job);

      // The fault clears; an hour later the breaker's pause and each board's backoff have passed.
      ats.faults.clear();
      laterBy(60);
      const recovered = await l.poll();
      const jobs = await db.select().from(schema.job);
      const after = (await readBreakers(db, candidateId)).find(
        (b) => b.dependency === "source:greenhouse",
      );

      expect({
        failed,
        breaker: [breaker?.status, breaker?.consecutiveFailures],
        status: status?.health,
        jobsWhileDown: jobsWhileDown.length,
        recovered: recovered.on && "failed" in recovered ? recovered.failed : null,
        jobs: jobs.map((j) => [j.title, j.status]),
        after: after?.status,
      }).toEqual({
        failed: expect.objectContaining({ on: true, boards: 5, added: 0, failed: 5 }),
        breaker: ["open", 5],
        status: "down",
        jobsWhileDown: 0,
        recovered: 0,
        // Five boards answer the same posting: one job, never five.
        jobs: [["Backend Engineer", "ready"]],
        after: "closed",
      });
    },
  );
});

describe("the form read fails (5xx)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  // The run up to the pipeline: the board read, then the starter's queueing and pipeline start.
  async function queued(ats: ReturnType<typeof fakeAts>) {
    const candidateId = await seedCandidate(db);
    const l = loop(db, candidateId, ats);
    await l.poll();
    await l.startPass();
    return { candidateId, l, applicationId: l.applicationOf() };
  }

  it("retries a passing outage and files one package once Greenhouse answers", async () => {
    const ats = fakeAts();
    const { candidateId, l, applicationId } = await queued(ats);
    ats.faults.set(FORM_URL, 503);
    const piped = await l.runOnce(applicationId, RUN_1, (step, attempt) => {
      if (step === "form" && attempt === 3) ats.faults.clear();
    });
    const packages = await db.select().from(applicationPackageSchema.applicationPackage);
    expect({
      piped: piped.kind,
      formReads: ats.requests.filter((u) => u === FORM_URL).length,
      packages: packages.length,
      letters: await listOpenDeadLetters(db, candidateId),
    }).toEqual({ piped: "submission_started", formReads: 3, packages: 1, letters: [] });
  });

  it("turns an outage that outlasts every retry into one dead letter, and a later run files once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const ats = fakeAts();
    const { candidateId, l, applicationId } = await queued(ats);
    ats.faults.set(FORM_URL, 503);
    const failed = await l.runOnce(applicationId, RUN_1).then(
      () => "finished",
      () => "failed",
    );
    const letters = await listOpenDeadLetters(db, candidateId);
    const stateWhileDown = await readPipelineState(db, candidateId, applicationId);

    // Greenhouse answers again, and an hour later the next day's run goes through.
    ats.faults.clear();
    laterBy(60);
    const piped = await l.runOnce(applicationId, RUN_2);
    const packages = await db.select().from(applicationPackageSchema.applicationPackage);
    expect({
      failed,
      letters: letters.map((d) => [d.kind, d.reasonCode, d.attempts]),
      stateWhileDown: stateWhileDown?.status,
      piped: piped.kind,
      packages: packages.length,
    }).toEqual({
      failed: "failed",
      letters: [["pipeline.job", "form_failed", 10]],
      stateWhileDown: "queued",
      piped: "submission_started",
      packages: 1,
    });
  });
});

describe("Paul pauses source:greenhouse", () => {
  const pause = (candidateId: CandidateId, enabled: boolean) =>
    setKillSwitch(db, {
      candidateId,
      subsystem: "source:greenhouse",
      enabled,
      actor: "user",
      reason: enabled ? "Back on" : "Pause for a test",
    });

  it("reads no board and no form while it is off, Status shows it, and the loop finishes once on", async () => {
    const candidateId = await seedCandidate(db);
    const ats = fakeAts();
    const l = loop(db, candidateId, ats);
    await pause(candidateId, false);
    const pausedPoll = await l.poll();
    const readsWhilePaused = ats.requests.length;
    const status = (await readSystemHealth(db, candidateId)).subsystems.find(
      (s) => s.subsystem === "source:greenhouse",
    );

    // On again: the board is read and the job queued; then off again before the form read.
    await pause(candidateId, true);
    await l.poll();
    await l.startPass();
    const applicationId = l.applicationOf();
    await pause(candidateId, false);
    const formWhilePaused = await l.runOnce(applicationId, RUN_1).then(
      () => "finished",
      () => "failed",
    );
    const formReadsWhilePaused = ats.requests.filter((u) => u === FORM_URL).length;

    await pause(candidateId, true);
    const piped = await l.runOnce(applicationId, RUN_2);
    const packages = await db.select().from(applicationPackageSchema.applicationPackage);
    expect({
      pausedPoll,
      readsWhilePaused,
      status: status?.health,
      formWhilePaused,
      formReadsWhilePaused,
      letters: (await listOpenDeadLetters(db, candidateId)).map((d) => [d.kind, d.reasonCode]),
      piped: piped.kind,
      packages: packages.length,
    }).toEqual({
      // The due board is counted, held back by the switch, and never read.
      pausedPoll: expect.objectContaining({ on: true, boards: 1, paused: 1, failed: 0, added: 0 }),
      readsWhilePaused: 0,
      status: "down",
      formWhilePaused: "failed",
      formReadsWhilePaused: 0,
      // The run held back for all its attempts is one visible letter; the next run finishes.
      letters: [["pipeline.job", "form_failed"]],
      piped: "submission_started",
      packages: 1,
    });
  });
});

// The run up to an approved round whose decision the relay has signalled.
async function approvedRound() {
  const candidateId = await seedCandidate(db);
  const ats = fakeAts();
  const l = loop(db, candidateId, ats);
  await l.poll();
  await l.startPass();
  const applicationId = l.applicationOf();
  await l.runOnce(applicationId, RUN_1);
  await l.approve();
  await l.relay();
  return { candidateId, ats, l, applicationId };
}

const claims = async () => (await db.select().from(applySchema.applySubmission)).length;

// The relay asks the run's `waiting` query before it signals (the fake answers it as the real
// query does: false once a decision arrived). The workflow's first-decision-wins rule and the
// gateway's claim are the guards behind it; slice 2 shows the claim in a real submission.
describe("the same approval relayed twice", () => {
  it("signals the waiting run once, and a later starter pass starts no second run", async () => {
    const { candidateId, l } = await approvedRound();
    const again = await l.relay();
    const pass = await l.startPass();
    expect({
      again,
      approvals: l.temporal.signals.filter((s) => s.name === "approval").length,
      submissionRuns: l.temporal.started.filter((id) => id.startsWith("submission:")).length,
      pass: pass.on && pass.pipelines.started,
      letters: await listOpenDeadLetters(db, candidateId),
    }).toEqual({
      again: { signalled: 0, skipped: 1, failed: 0 },
      approvals: 1,
      submissionRuns: 1,
      pass: 0,
      letters: [],
    });
  });
});

describe("the posting closes before the submission", () => {
  it("refuses it before anything is claimed or opened, letters it, and withdraws the application and its request", async () => {
    const { candidateId, l, applicationId } = await approvedRound();
    const [job] = await db.select().from(schema.job);
    // The liveness check's two closed answers in a row, through its own write path.
    for (let i = 0; i < 2; i++) {
      await recordPostingCheck(db, {
        candidateId,
        jobId: job?.id ?? "",
        ats: "greenhouse",
        outcome: "closed",
      });
    }
    const step = await l.submit(applicationId);
    const ended = await l.settle(applicationId, RUN_1, step, 1);
    const withdrawn = await withdrawClosedApplications(db, candidateId);
    const [application] = await db.select().from(schema.application);
    // A later call, as a retry would make, now meets the Gate's withdrawal: a non-retryable
    // failure that ends the run as not approved, still sending nothing.
    const retry = await l.submit(applicationId).then(
      (r) => (r.kind === "refused" ? r.refusal : r.kind),
      (e: Error) => `${e.name}:${e.message}`,
    );
    expect({
      step,
      ended: ended.kind,
      claims: await claims(),
      launches: l.launches,
      letters: (await listOpenDeadLetters(db, candidateId)).map((d) => [d.kind, d.reasonCode]),
      withdrawn,
      status: application?.status,
      requestsClosed: (await db.select().from(approvalSchema.approvalWithdrawal)).length,
      retry,
      claimsAfterRetry: await claims(),
    }).toEqual({
      step: { kind: "refused", refusal: "PostingClosed", waitMs: null },
      ended: "finish",
      claims: 0,
      launches: [],
      letters: [["apply.submission", "refused_posting_closed"]],
      withdrawn: { withdrawn: 1, failed: 0 },
      status: "withdrawn",
      requestsClosed: 1,
      retry: "ApplicationFailure:Withdrawn",
      claimsAfterRetry: 0,
    });
  });
});

describe.each(["auto_apply", "adapter:greenhouse"])("Paul pauses %s", (subsystem) => {
  it("holds the approved submission back with nothing claimed or opened, Status shows it, and it goes on once on", async () => {
    const { candidateId, l, applicationId } = await approvedRound();
    const pause = (enabled: boolean) =>
      setKillSwitch(db, {
        candidateId,
        subsystem,
        enabled,
        actor: "user",
        reason: enabled ? "Back on" : "Pause for a test",
      });
    await pause(false);
    const held = await l.submit(applicationId);
    const decision = await l.settle(applicationId, RUN_1, held, 1);
    const claimsWhileHeld = await claims();
    const status = (await readSystemHealth(db, candidateId)).subsystems.find(
      (s) => s.subsystem === subsystem,
    );
    const lettersWhileHeld = await listOpenDeadLetters(db, candidateId);

    // On again: the same call claims the submission and asks for the browser. This test's
    // launcher refuses, which the gateway reads as a driver error: the application goes to Paul
    // as a handoff (NS-383), claimed once. That it then goes out once in a real browser is slice 2's.
    await pause(true);
    const resumed = await l.submit(applicationId);
    const [application] = await db.select().from(schema.application);
    expect({
      held,
      decision: decision.kind,
      claimsWhileHeld,
      status: status?.health,
      lettersWhileHeld,
      resumed,
      application: application?.status,
      handoffs: (await listOpenHandoffs(db, candidateId)).length,
      claimsAfter: await claims(),
      launches: l.launches.length,
    }).toEqual({
      held: { kind: "refused", refusal: "HeldBack", waitMs: null },
      // A pause is a wait, never an ending: the run asks again later.
      decision: "wait",
      claimsWhileHeld: 0,
      status: "down",
      lettersWhileHeld: [],
      resumed: expect.objectContaining({
        kind: "done",
        outcome: "needs_human",
        reason: "driver_error",
        replayed: false,
      }),
      application: "needs_human",
      handoffs: 1,
      claimsAfter: 1,
      launches: 1,
    });
  });
});
