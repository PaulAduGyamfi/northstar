import {
  applySchema,
  CLAIM_STALE_AFTER_MS,
  claimSubmission,
  type Db,
  decideApprovals,
  listOpenHandoffs,
  readOrigin,
  recordPostingCheck,
  requestApproval,
  schema,
  setKillSwitch,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import {
  ApplicationId,
  type ApplicationStatus,
  CandidateId,
  packageSha256,
  packageSubject,
  UNDO_WINDOW_MS,
} from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { FormDriver, PageState } from "./driver.js";
import { dbPorts, dbSweepPorts } from "./ports.js";
import { sweepStaleClaims } from "./stale.js";
import { NotApprovedError, submitApplication } from "./submit.js";
import { APPLY_URLS, CONFIRMATIONS, FORMS, makePackage, RESUME, sha } from "./test/fixtures.js";

// The gateway on the real write paths (dbPorts on PGlite): the Gate's verifyApproval, the
// submission ledger and transitionApplication, sharing one event log. Only the browser is fake.

const NOW = new Date("2026-11-25T12:00:00Z");
const after = (ms: number) => new Date(NOW.getTime() + ms);
const PNG = new Uint8Array([137, 80, 78, 71]);

// Spans, so a test can read what the gateway recorded (NS-211).
const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => {
  trace.disable();
});

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let pkg: ReturnType<typeof makePackage>;

// Each test starts on a fresh in-process PGlite database. Creating one is quick alone, but under
// CI's parallel load this hook once passed vitest's 10 s hook default (NS-258), so it gets its own
// limit. The tests' own assertions keep vitest's defaults.
const PGLITE_SETUP_TIMEOUT_MS = 30_000;

beforeEach(async () => {
  exporter.reset();
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  pkg = makePackage("greenhouse", { applicationId: seeded.applicationId });
  await setGateClock(db, NOW);
}, PGLITE_SETUP_TIMEOUT_MS);

afterEach(async () => {
  await close();
});

// Paul approves this package (or `p`); the clock then moves past the undo window unless told not
// to.
async function approve(pastUndoWindow = true, p: typeof pkg = pkg): Promise<string> {
  const requested = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: packageSubject(p),
    contentSha256: packageSha256(p),
    facts: null,
    actor: "agent:apply",
    idempotencyKey: `test:${packageSha256(p)}`,
  });
  if (!requested.ok) throw new Error(requested.error.kind);
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  if (pastUndoWindow) await setGateClock(db, after(UNDO_WINDOW_MS));
  return outcome.value.decisionId;
}

function driver(submit: () => Promise<PageState>): () => FormDriver {
  return () => ({
    open: async () => ({ kind: "form", url: APPLY_URLS.greenhouse, fields: FORMS.greenhouse }),
    fillAndSubmit: async (_fills, _uploads, beforeClick) => {
      await beforeClick?.();
      return submit();
    },
    close: async () => {},
  });
}

const confirmed = async (): Promise<PageState> => ({
  kind: "page",
  ...CONFIRMATIONS.greenhouse,
  screenshotPng: PNG,
});

const ports = (submit: () => Promise<PageState> = confirmed) =>
  dbPorts(db, {
    readFile: async (hash) => (hash === sha(RESUME) ? RESUME : null),
    openDriver: driver(submit),
  });

async function applicationStatus(): Promise<ApplicationStatus> {
  const [row] = await db.select({ status: schema.application.status }).from(schema.application);
  return row?.status as ApplicationStatus;
}

async function ledger(): Promise<{ status: string; reason: string | null }[]> {
  return db
    .select({
      status: applySchema.applySubmission.status,
      reason: applySchema.applySubmission.reason,
    })
    .from(applySchema.applySubmission);
}

describe("submitApplication on the real write paths", () => {
  it("submits, stores proof and moves the application to submitted", async () => {
    const decisionId = await approve();
    const result = await submitApplication(ports(), { candidateId, decisionId, package: pkg });
    const proofs = await db.select().from(applySchema.submissionProof);
    expect([
      result.ok && result.value.outcome,
      await applicationStatus(),
      await ledger(),
      proofs.length,
    ]).toEqual(["submitted", "submitted", [{ status: "submitted", reason: null }], 1]);
  });

  it("records that Paul's approval sent it out (INB-007)", async () => {
    const decisionId = await approve();
    await submitApplication(ports(), { candidateId, decisionId, package: pkg });
    const origin = await readOrigin(db, candidateId, ApplicationId.parse(pkg.applicationId));
    expect(origin.submittedVia).toBe("approved");
  });

  it("submitting twice sends one application", async () => {
    const decisionId = await approve();
    let submits = 0;
    const counting = ports(async () => {
      submits++;
      return confirmed();
    });
    await submitApplication(counting, { candidateId, decisionId, package: pkg });
    const second = await submitApplication(counting, { candidateId, decisionId, package: pkg });
    expect([submits, second.ok && second.value.replayed]).toEqual([1, true]);
  });

  it("skips the application as withdrawn on a CAPTCHA without opening a handoff", async () => {
    const decisionId = await approve();
    const result = await submitApplication(
      ports(async () => ({ kind: "challenge", challenge: "captcha" })),
      { candidateId, decisionId, package: pkg },
    );
    const open = await listOpenHandoffs(db, candidateId);
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      await applicationStatus(),
      await ledger(),
      open,
    ]).toEqual(["captcha", "withdrawn", [{ status: "needs_human", reason: "captcha" }], []]);
  });

  it("opens a handoff with the package's apply URL when a sign-in challenge stops the form", async () => {
    const decisionId = await approve();
    await submitApplication(
      ports(async () => ({ kind: "challenge", challenge: "login" })),
      { candidateId, decisionId, package: pkg },
    );
    const open = await listOpenHandoffs(db, candidateId);
    expect(open.map((h) => [h.applicationId, h.reason, h.applyUrl])).toEqual([
      [pkg.applicationId, "login", pkg.applyUrl],
    ]);
  });

  it("hands a stale claim from a dead run to Paul and never opens the form", async () => {
    const decisionId = await approve();
    await claimSubmission(db, {
      candidateId,
      applicationId: pkg.applicationId,
      decisionId,
      ats: "greenhouse",
      postingId: pkg.postingId,
    });
    await setGateClock(db, after(UNDO_WINDOW_MS + CLAIM_STALE_AFTER_MS));
    let submits = 0;
    const result = await submitApplication(
      ports(async () => {
        submits++;
        return confirmed();
      }),
      { candidateId, decisionId, package: pkg },
    );
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      await applicationStatus(),
      await ledger(),
      submits,
    ]).toEqual([
      "outcome_unknown",
      "needs_human",
      [{ status: "needs_human", reason: "outcome_unknown" }],
      0,
    ]);
  });

  it("throws NotApproved inside the undo window and claims nothing", async () => {
    const decisionId = await approve(false);
    await expect(
      submitApplication(ports(), { candidateId, decisionId, package: pkg }),
    ).rejects.toEqual(new NotApprovedError("UndoWindowOpen"));
    expect(await ledger()).toEqual([]);
  });

  it("holds a submission back while Paul has auto_apply switched off, and claims nothing", async () => {
    const decisionId = await approve();
    const off = await setKillSwitch(db, {
      candidateId,
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "pausing applications",
    });
    if (!off.ok) throw new Error(off.error.kind);
    const result = await submitApplication(ports(), { candidateId, decisionId, package: pkg });
    expect([result, await applicationStatus(), await ledger()]).toEqual([
      {
        ok: false,
        error: { kind: "HeldBack", by: "kill_switch", what: "auto_apply", retryAt: null },
      },
      "awaiting_approval",
      [],
    ]);
  });
});

describe("a closed posting, on the real write paths (NS-218)", () => {
  it("refuses an approved package whose job's posting closed, and claims nothing", async () => {
    const decisionId = await approve();
    const [row] = await db.select().from(schema.application);
    for (let i = 0; i < 2; i++) {
      await recordPostingCheck(db, {
        candidateId,
        jobId: row?.jobId ?? "",
        ats: "greenhouse",
        outcome: "closed",
      });
    }
    const result = await submitApplication(ports(), { candidateId, decisionId, package: pkg });
    expect([result, await applicationStatus(), await ledger()]).toEqual([
      { ok: false, error: { kind: "PostingClosed" } },
      "awaiting_approval",
      [],
    ]);
  });
});

describe("an approval whose package changed, on the real write paths (NS-211)", () => {
  const editedPackage = () =>
    makePackage("greenhouse", {
      applicationId: pkg.applicationId,
      fields: { ...pkg.fields, question_1001: "No" },
    });
  const withdrawnEvents = async () =>
    (await db.select().from(schema.domainEvent)).filter((e) => e.type === "approval.withdrawn");
  const withdrawSpan = () =>
    exporter.getFinishedSpans().find((s) => s.name === "apply.submit")?.attributes[
      "northstar.apply.withdraw"
    ];

  it("withdraws the approval and claims nothing when the package was edited", async () => {
    const decisionId = await approve();
    await expect(
      submitApplication(ports(), { candidateId, decisionId, package: editedPackage() }),
    ).rejects.toEqual(new NotApprovedError("ContentChanged"));
    expect([(await withdrawnEvents()).length, await ledger(), withdrawSpan()]).toEqual([
      1,
      [],
      "withdrawn",
    ]);
  });

  it("refuses the old decision id afterwards, even for the original package", async () => {
    const decisionId = await approve();
    await expect(
      submitApplication(ports(), { candidateId, decisionId, package: editedPackage() }),
    ).rejects.toThrow(NotApprovedError);
    await expect(
      submitApplication(ports(), { candidateId, decisionId, package: pkg }),
    ).rejects.toEqual(new NotApprovedError("Withdrawn"));
  });

  it("submits the edited package under a new approval for the same subject", async () => {
    const oldDecisionId = await approve();
    const edited = editedPackage();
    await expect(
      submitApplication(ports(), { candidateId, decisionId: oldDecisionId, package: edited }),
    ).rejects.toThrow(NotApprovedError);
    const newDecisionId = await approve(false, edited);
    await setGateClock(db, after(2 * UNDO_WINDOW_MS));
    const result = await submitApplication(ports(), {
      candidateId,
      decisionId: newDecisionId,
      package: edited,
    });
    expect([result.ok && result.value.outcome, await ledger()]).toEqual([
      "submitted",
      [{ status: "submitted", reason: null }],
    ]);
  });

  it("records UndoWindowOpen on the span and still throws when the edit comes inside the undo window", async () => {
    const decisionId = await approve(false);
    await expect(
      submitApplication(ports(), { candidateId, decisionId, package: editedPackage() }),
    ).rejects.toEqual(new NotApprovedError("ContentChanged"));
    expect([withdrawSpan(), (await withdrawnEvents()).length, await ledger()]).toEqual([
      "UndoWindowOpen",
      0,
      [],
    ]);
  });

  it("says when to come back when the edit lands inside the undo window, then withdraws after it (NS-234)", async () => {
    const decisionId = await approve(false);
    const first = await submitApplication(ports(), {
      candidateId,
      decisionId,
      package: editedPackage(),
    }).catch((e: unknown) => e);
    expect(first).toBeInstanceOf(NotApprovedError);
    const retryAt = (first as NotApprovedError).retryAt;
    expect(retryAt?.getTime()).toBe(after(UNDO_WINDOW_MS).getTime());
    // After the window, the same call withdraws the approval and has nothing left to wait for.
    await setGateClock(db, after(UNDO_WINDOW_MS + 1_000));
    const second = await submitApplication(ports(), {
      candidateId,
      decisionId,
      package: editedPackage(),
    }).catch((e: unknown) => e);
    expect(second).toEqual(new NotApprovedError("ContentChanged"));
    expect((second as NotApprovedError).retryAt).toBeNull();
    expect([(await withdrawnEvents()).length, await ledger()]).toEqual([1, []]);
  });

  it("gives no time to come back once the approval is withdrawn", async () => {
    const decisionId = await approve();
    const error = await submitApplication(ports(), {
      candidateId,
      decisionId,
      package: editedPackage(),
    }).catch((e: unknown) => e);
    expect((error as NotApprovedError).retryAt).toBeNull();
  });

  it("withdraws nothing when only the stored resume bytes changed", async () => {
    const decisionId = await approve();
    const result = await submitApplication(
      dbPorts(db, {
        readFile: async () => new Uint8Array([1, 2, 3]),
        openDriver: driver(confirmed),
      }),
      { candidateId, decisionId, package: pkg },
    );
    expect([result, (await withdrawnEvents()).length]).toEqual([
      { ok: false, error: { kind: "FileChanged", file: "resume" } },
      0,
    ]);
  });
});

// What submitApplication's span recorded for the proof write (NS-376).
function proofKept(): unknown {
  return exporter.getFinishedSpans().find((s) => s.name === "apply.submit")?.attributes[
    "northstar.apply.proof_kept"
  ];
}

async function applicationEvents(): Promise<string[]> {
  const rows = await db
    .select({ type: schema.domainEvent.type, position: schema.domainEvent.position })
    .from(schema.domainEvent);
  return rows
    .filter((r) => r.type.startsWith("application."))
    .sort((a, b) => Number(a.position) - Number(b.position))
    .map((r) => r.type);
}

describe("submitApplication keeping its proof and its move after a failure (NS-376)", () => {
  it("keeps the proof of a confirmation page holding a NUL, marked where it was", async () => {
    const decisionId = await approve();
    const withNul = async (): Promise<PageState> => ({
      kind: "page",
      ...CONFIRMATIONS.greenhouse,
      html: `${CONFIRMATIONS.greenhouse.html}\u0000`,
      screenshotPng: PNG,
    });
    const result = await submitApplication(ports(withNul), {
      candidateId,
      decisionId,
      package: pkg,
    });
    const [proof] = await db.select().from(applySchema.submissionProof);
    expect([
      result.ok && result.value.outcome,
      await applicationStatus(),
      proof?.confirmationHtml,
      proofKept(),
    ]).toEqual(["submitted", "submitted", `${CONFIRMATIONS.greenhouse.html}\uFFFD`, "cleaned"]);
  });

  it("keeps the page and typed values without the screenshot when its write keeps failing", async () => {
    const decisionId = await approve();
    const real = ports();
    const failingScreenshot = {
      ...real,
      recordSubmitted: (...args: Parameters<typeof real.recordSubmitted>) =>
        args[2].screenshotPng.length > 0
          ? Promise.reject(new Error("statement timeout"))
          : real.recordSubmitted(...args),
    };
    const result = await submitApplication(failingScreenshot, {
      candidateId,
      decisionId,
      package: pkg,
    });
    const [proof] = await db.select().from(applySchema.submissionProof);
    expect([
      result.ok && result.value.outcome,
      await applicationStatus(),
      proof?.confirmationHtml,
      proof?.screenshotPng.length,
      proofKept(),
    ]).toEqual(["submitted", "submitted", CONFIRMATIONS.greenhouse.html, 0, "no_screenshot"]);
  });

  // A run that crashes after recording its ending, before moving the application: the sweep
  // finishes the move, with one event for it.
  function crashingOn(to: ApplicationStatus) {
    return (submit?: () => Promise<PageState>) => {
      const real = ports(submit);
      return {
        ...real,
        transitionApplication: (input: Parameters<typeof real.transitionApplication>[0]) =>
          input.to === to
            ? Promise.reject(new Error("worker died"))
            : real.transitionApplication(input),
      };
    };
  }

  it("leaves the sweep to move a submission that crashed after its proof to submitted, once", async () => {
    const decisionId = await approve();
    await expect(
      submitApplication(crashingOn("submitted")(), { candidateId, decisionId, package: pkg }),
    ).rejects.toThrow("worker died");
    const stuck = await applicationStatus();
    await sweepStaleClaims(dbSweepPorts(db), candidateId);
    await sweepStaleClaims(dbSweepPorts(db), candidateId);
    expect([stuck, await applicationStatus(), await applicationEvents()]).toEqual([
      "submitting",
      "submitted",
      ["application.submitting", "application.submitted"],
    ]);
  });

  it("leaves the sweep to move a stop that crashed after its ledger write to needs_human, once", async () => {
    const decisionId = await approve();
    await expect(
      submitApplication(
        crashingOn("needs_human")(async () => ({ kind: "challenge", challenge: "login" })),
        { candidateId, decisionId, package: pkg },
      ),
    ).rejects.toThrow("worker died");
    const stuck = await applicationStatus();
    await sweepStaleClaims(dbSweepPorts(db), candidateId);
    await sweepStaleClaims(dbSweepPorts(db), candidateId);
    expect([stuck, await applicationStatus(), await applicationEvents()]).toEqual([
      "submitting",
      "needs_human",
      ["application.submitting", "application.needs_human"],
    ]);
  });

  it("answers a refused proof write after one try, without writing again", async () => {
    const decisionId = await approve();
    const real = ports();
    let calls = 0;
    const refusing = {
      ...real,
      recordSubmitted: async () => {
        calls++;
        return { ok: false as const, error: { kind: "NotInProgress" as const } };
      },
    };
    await expect(
      submitApplication(refusing, { candidateId, decisionId, package: pkg }),
    ).rejects.toThrow("submitted: NotInProgress");
    expect(calls).toBe(1);
  });

  it("leaves the claim in progress for the sweep when every proof write fails", async () => {
    const decisionId = await approve();
    const failing = { ...ports(), recordSubmitted: () => Promise.reject(new Error("db down")) };
    await expect(
      submitApplication(failing, { candidateId, decisionId, package: pkg }),
    ).rejects.toThrow("db down");
    expect([proofKept(), await ledger()]).toEqual([
      "none",
      [{ status: "in_progress", reason: null }],
    ]);
  });
});
