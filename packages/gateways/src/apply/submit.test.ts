import { CandidateId, packageSha256 } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { adapterFor } from "./adapters/index.js";
import type { PageState } from "./driver.js";
import {
  CLOSE_TIMEOUT_MS,
  NotApprovedError,
  SUBMIT_TIMEOUT_MS,
  submitApplication,
} from "./submit.js";
import { type FakeWorld, fakeWorld } from "./test/fakes.js";
import { APPLY_URLS, CONFIRMATIONS, COVER, FORMS, makePackage, sha } from "./test/fixtures.js";

const candidateId = CandidateId.parse("33333333-3333-4333-8333-333333333333");
const PNG = new Uint8Array([137, 80, 78, 71]);
const form = async (): Promise<PageState> => ({
  kind: "form",
  url: APPLY_URLS.greenhouse,
  fields: FORMS.greenhouse,
});
const confirmed = async (): Promise<PageState> => ({
  kind: "page",
  ...CONFIRMATIONS.greenhouse,
  screenshotPng: PNG,
});

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => {
  trace.disable();
});
beforeEach(() => {
  exporter.reset();
});

const pkg = makePackage("greenhouse");

async function run(world: FakeWorld, decisionId = world.approve(pkg), p: unknown = pkg) {
  return submitApplication(world.ports, { candidateId, decisionId, package: p });
}

describe("approval", () => {
  it("throws NotApproved for an id the Gate doesn't know, and claims nothing", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    await expect(run(world, "44444444-4444-4444-8444-444444444444")).rejects.toEqual(
      new NotApprovedError("NotFound"),
    );
    expect([world.submissions.length, world.driverCalls.open]).toEqual([0, 0]);
  });

  it.each(["Rejected", "Undone", "UndoWindowOpen"] as const)(
    "throws NotApproved when the Gate says %s",
    async (refusal) => {
      const world = fakeWorld({ open: form, submit: confirmed });
      await expect(run(world, world.approve(pkg, refusal))).rejects.toEqual(
        new NotApprovedError(refusal),
      );
      expect([world.submissions.length, world.driverCalls.open]).toEqual([0, 0]);
    },
  );

  it("throws NotApproved when the package changed after approval", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const decisionId = world.approve(pkg);
    const edited = makePackage("greenhouse", {
      fields: { ...pkg.fields, question_1001: "No" },
    });
    await expect(run(world, decisionId, edited)).rejects.toEqual(
      new NotApprovedError("ContentChanged"),
    );
    expect([world.submissions.length, world.driverCalls.open]).toEqual([0, 0]);
  });

  it("throws NotApproved for an approval of another package", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const other = makePackage("greenhouse", { packageId: "55555555-5555-4555-8555-555555555555" });
    await expect(run(world, world.approve(other))).rejects.toEqual(
      new NotApprovedError("SubjectMismatch"),
    );
    expect([world.submissions.length, world.driverCalls.open]).toEqual([0, 0]);
  });
});

describe("withdrawing an approval whose package changed (NS-211)", () => {
  const edited = makePackage("greenhouse", { fields: { ...pkg.fields, question_1001: "No" } });
  const withdrawSpan = () =>
    exporter.getFinishedSpans().find((s) => s.name === "apply.submit")?.attributes[
      "northstar.apply.withdraw"
    ];

  it("withdraws the approval with the edited package's hash, and still throws ContentChanged", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const decisionId = world.approve(pkg);
    await expect(run(world, decisionId, edited)).rejects.toEqual(
      new NotApprovedError("ContentChanged"),
    );
    expect([
      world.withdrawals.map((w) => w.newContentSha256),
      world.submissions.length,
      world.driverCalls.open,
      withdrawSpan(),
    ]).toEqual([[packageSha256(edited)], 0, 0, "withdrawn"]);
  });

  it("refuses the old decision id afterwards, even for the original package", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const decisionId = world.approve(pkg);
    await expect(run(world, decisionId, edited)).rejects.toThrow(NotApprovedError);
    await expect(run(world, decisionId, pkg)).rejects.toEqual(new NotApprovedError("Withdrawn"));
    expect(world.withdrawals.length).toBe(1);
  });

  it("withdraws nothing when the resume bytes changed under an unchanged package", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const other = makePackage("greenhouse", {
      resume: { fileName: "resume.pdf", sha256: "f".repeat(64) },
    });
    const result = await run(world, world.approve(other), other);
    expect([result, world.withdrawals]).toEqual([
      { ok: false, error: { kind: "FileChanged", file: "resume" } },
      [],
    ]);
  });

  it.each(["Rejected", "Undone", "UndoWindowOpen"] as const)(
    "withdraws nothing when the Gate says %s",
    async (refusal) => {
      const world = fakeWorld({ open: form, submit: confirmed });
      await expect(run(world, world.approve(pkg, refusal))).rejects.toThrow(NotApprovedError);
      expect(world.withdrawals).toEqual([]);
    },
  );

  it.each(["NotApproved", "UndoWindowOpen", "AlreadyClosed"] as const)(
    "records a %s withdrawal refusal on the span and still throws ContentChanged",
    async (withdrawRefusal) => {
      const world = fakeWorld({ open: form, submit: confirmed, withdrawRefusal });
      await expect(run(world, world.approve(pkg), edited)).rejects.toEqual(
        new NotApprovedError("ContentChanged"),
      );
      expect([world.withdrawals.length, withdrawSpan()]).toEqual([1, withdrawRefusal]);
    },
  );
});

describe("refusals before anything is claimed", () => {
  it("refuses an apply URL off the ATS's own hosts", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const elsewhere = makePackage("greenhouse", { applyUrl: "https://apply.example.com/4001" });
    expect(await run(world, world.approve(elsewhere), elsewhere)).toEqual({
      ok: false,
      error: { kind: "HostNotAllowed" },
    });
  });

  it("refuses a posting id that isn't the one in the apply URL", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const other = makePackage("greenhouse", { postingId: "4002" });
    expect(await run(world, world.approve(other), other)).toEqual({
      ok: false,
      error: { kind: "PostingMismatch" },
    });
  });

  it("refuses a SmartRecruiters posting id that isn't the one in the apply URL (NS-173)", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const other = makePackage("smartrecruiters", { postingId: "7440001234568" });
    expect(await run(world, world.approve(other), other)).toEqual({
      ok: false,
      error: { kind: "PostingMismatch" },
    });
  });

  it("refuses a SmartRecruiters apply URL on its careers host until it is rewritten", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const careers = makePackage("smartrecruiters", {
      applyUrl: "https://careers.smartrecruiters.com/ExampleCorp/7440001234567-backend-engineer",
    });
    expect(await run(world, world.approve(careers), careers)).toEqual({
      ok: false,
      error: { kind: "HostNotAllowed" },
    });
  });

  it("refuses when the resume bytes no longer match the approved hash", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const other = makePackage("greenhouse", {
      resume: { fileName: "resume.pdf", sha256: "f".repeat(64) },
    });
    expect(await run(world, world.approve(other), other)).toEqual({
      ok: false,
      error: { kind: "FileChanged", file: "resume" },
    });
  });
});

describe("files Paul added (#794 item 11)", () => {
  const withTranscript = async (): Promise<PageState> => ({
    kind: "form",
    url: APPLY_URLS.greenhouse,
    fields: [...FORMS.greenhouse, { name: "question_7", type: "file", required: true }],
  });
  const extra = (sha256: string) =>
    makePackage("greenhouse", {
      extraFiles: [{ field: "question_7", file: { fileName: "Ada-Example-file-1.pdf", sha256 } }],
    });

  it("uploads the added file into its field, checked by its hash", async () => {
    const world = fakeWorld({ open: withTranscript, submit: confirmed });
    const p = extra(sha(COVER));
    const result = await run(world, world.approve(p), p);
    expect([result.ok && result.value.outcome, world.proofs[0]?.fieldValues.question_7]).toEqual([
      "submitted",
      "Ada-Example-file-1.pdf",
    ]);
  });

  it("refuses, opening nothing, when the added file's bytes no longer match its hash", async () => {
    const world = fakeWorld({ open: withTranscript, submit: confirmed });
    const p = extra("f".repeat(64));
    expect([await run(world, world.approve(p), p), world.driverCalls.open]).toEqual([
      { ok: false, error: { kind: "FileChanged", file: "extraFile" } },
      0,
    ]);
  });
});

describe("submitting", () => {
  it("says an application an auto-approve policy cleared went out as auto (INB-007)", async () => {
    const auto = fakeWorld({ open: form, submit: confirmed, decidedBy: "policy" });
    const paul = fakeWorld({ open: form, submit: confirmed });
    await run(auto);
    await run(paul);
    expect([auto.submittedVia, paul.submittedVia]).toEqual([["auto"], ["approved"]]);
  });

  it("submits, stores proof and moves the application to submitted", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const result = await run(world);
    expect([
      result.ok && result.value.outcome,
      world.status(),
      world.proofs[0]?.fieldValues,
      [...(world.proofs[0]?.screenshotPng ?? [])],
      world.driverCalls.close,
    ]).toEqual([
      "submitted",
      "submitted",
      {
        first_name: "Ada",
        last_name: "Example",
        email: "ada@example.com",
        question_1001: "Yes",
        question_1002: "Synthetic answer for a test.",
        resume: "resume.pdf",
      },
      [137, 80, 78, 71],
      1,
    ]);
  });

  it("opens the browser bound to the adapter's own hosts (NS-225)", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const asked: (readonly string[])[] = [];
    const openDriver = world.ports.openDriver;
    world.ports.openDriver = (hosts) => {
      asked.push(hosts);
      return openDriver(hosts);
    };
    await run(world);
    expect(asked).toEqual([adapterFor("greenhouse").hosts]);
  });

  it("reports each browser step to the onStep hook, in order (NS-225 slice 4)", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const steps: string[] = [];
    world.ports.onStep = (step) => steps.push(step);
    await run(world);
    expect(steps).toEqual(["open", "submit", "close"]);
  });

  it("reports open and close only when the form shows a challenge", async () => {
    const world = fakeWorld({ open: async () => ({ kind: "challenge", challenge: "captcha" }) });
    const steps: string[] = [];
    world.ports.onStep = (step) => steps.push(step);
    await run(world);
    expect(steps).toEqual(["open", "close"]);
  });

  it("submits the same way when the onStep hook throws", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    world.ports.onStep = () => {
      throw new Error("heartbeat failed");
    };
    const result = await run(world);
    expect([result.ok && result.value.outcome, world.status()]).toEqual(["submitted", "submitted"]);
  });

  it("submitting twice sends one application and returns the first proof", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const decisionId = world.approve(pkg);
    const first = await run(world, decisionId);
    const second = await run(world, decisionId);
    expect([
      world.driverCalls.submit,
      second.ok && second.value.replayed,
      second.ok && second.value.outcome === "submitted" && second.value.proofId,
    ]).toEqual([1, true, first.ok && first.value.outcome === "submitted" && first.value.proofId]);
  });

  it("never retries a claim a crashed run left in progress", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const decisionId = world.approve(pkg);
    // A run that crashed after its claim and its move to submitting.
    await world.ports.claimSubmission({
      candidateId,
      applicationId: pkg.applicationId,
      decisionId,
      ats: "greenhouse",
      postingId: pkg.postingId,
    });
    await world.ports.transitionApplication({
      candidateId,
      applicationId: pkg.applicationId as never,
      from: "awaiting_approval",
      to: "submitting",
      actor: "agent:apply",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: "crashed-run",
    });
    const result = await run(world, decisionId);
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      world.driverCalls.open,
      world.status(),
    ]).toEqual(["outcome_unknown", 0, "needs_human"]);
  });

  it("leaves a claim another run may still be driving alone", async () => {
    const world = fakeWorld({ open: form, submit: confirmed, claimStale: false });
    const decisionId = world.approve(pkg);
    await world.ports.claimSubmission({
      candidateId,
      applicationId: pkg.applicationId,
      decisionId,
      ats: "greenhouse",
      postingId: pkg.postingId,
    });
    const result = await run(world, decisionId);
    expect([result, world.submissions[0]?.status, world.driverCalls.open]).toEqual([
      { ok: false, error: { kind: "InProgress" } },
      "in_progress",
      0,
    ]);
  });

  it("hands a claim left before the move to submitting to Paul", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    const decisionId = world.approve(pkg);
    await world.ports.claimSubmission({
      candidateId,
      applicationId: pkg.applicationId,
      decisionId,
      ats: "greenhouse",
      postingId: pkg.postingId,
    });
    const result = await run(world, decisionId);
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      world.driverCalls.open,
      world.status(),
    ]).toEqual(["outcome_unknown", 0, "needs_human"]);
  });

  it("refuses a second application to the same requisition", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    await run(world);
    const repost = makePackage("greenhouse", {
      packageId: "66666666-6666-4666-8666-666666666666",
      applicationId: "77777777-7777-4777-8777-777777777777",
    });
    expect(await run(world, world.approve(repost), repost)).toEqual({
      ok: false,
      error: { kind: "DuplicateRequisition" },
    });
  });

  it("hands off without opening the form when the application isn't awaiting approval", async () => {
    const world = fakeWorld({ open: form, submit: confirmed, initialStatus: "withdrawn" });
    const result = await run(world);
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      world.driverCalls.open,
      world.status(),
    ]).toEqual(["status_conflict", 0, "withdrawn"]);
  });
});

describe("needs_human", () => {
  const cases: [string, Partial<Parameters<typeof fakeWorld>[0]>, string][] = [
    [
      "a CAPTCHA on the form",
      { open: async () => ({ kind: "challenge", challenge: "captcha" }) },
      "captcha",
    ],
    [
      "a login wall after submit",
      { submit: async () => ({ kind: "challenge", challenge: "login" }) },
      "login",
    ],
    [
      "a required field the package can't fill",
      {
        open: async () => ({
          kind: "form",
          url: APPLY_URLS.greenhouse,
          fields: [...FORMS.greenhouse, { name: "question_7", type: "text", required: true }],
        }),
      },
      "unmapped_required",
    ],
    [
      "a form that lost a field",
      {
        open: async () => ({
          kind: "form",
          url: APPLY_URLS.greenhouse,
          fields: FORMS.greenhouse.filter((f) => f.name !== "question_1002"),
        }),
      },
      "form_changed",
    ],
    [
      "a page after submit that isn't a confirmation",
      {
        submit: async () => ({
          kind: "page",
          url: pkg.applyUrl,
          html: "<p>Please fix the errors</p>",
          visibleText: "Please fix the errors",
          screenshotPng: PNG,
        }),
      },
      "no_confirmation",
    ],
    [
      "a form reached by a redirect off the ATS's hosts",
      {
        open: async () => ({
          kind: "form",
          url: "https://apply.example.com/4001",
          fields: FORMS.greenhouse,
        }),
      },
      "form_changed",
    ],
    [
      "a confirmation page on another host",
      {
        submit: async () => ({
          kind: "page",
          url: "https://apply.example.com/jobs/4001/confirmation",
          html: CONFIRMATIONS.greenhouse.html,
          visibleText: CONFIRMATIONS.greenhouse.visibleText,
          screenshotPng: PNG,
        }),
      },
      "no_confirmation",
    ],
    [
      "Greenhouse's confirmation words with its form still there (NS-596)",
      {
        submit: async () => ({
          kind: "page",
          ...CONFIRMATIONS.greenhouse,
          shown: { wordsBefore: "Apply for this job.", formGone: false },
          screenshotPng: PNG,
        }),
      },
      "no_confirmation",
    ],
    [
      "Greenhouse's confirmation words already shown before the click (NS-596)",
      {
        submit: async () => ({
          kind: "page",
          ...CONFIRMATIONS.greenhouse,
          shown: { wordsBefore: "Thank you for applying to Example Corp!", formGone: true },
          screenshotPng: PNG,
        }),
      },
      "no_confirmation",
    ],
    [
      "a Greenhouse confirmation with no reading around the press (NS-596)",
      {
        submit: async () => ({
          kind: "page",
          url: CONFIRMATIONS.greenhouse.url,
          html: CONFIRMATIONS.greenhouse.html,
          visibleText: CONFIRMATIONS.greenhouse.visibleText,
          screenshotPng: PNG,
        }),
      },
      "no_confirmation",
    ],
    [
      "another Greenhouse posting's confirmation (NS-596)",
      {
        submit: async () => ({
          kind: "page",
          ...CONFIRMATIONS.greenhouse,
          url: "https://boards.greenhouse.io/examplecorp/jobs/4002/confirmation",
          screenshotPng: PNG,
        }),
      },
      "no_confirmation",
    ],
    [
      "a browser crash during submit",
      {
        submit: async () => {
          throw new Error("Target closed");
        },
      },
      "driver_error",
    ],
    [
      "a timeout opening the page",
      {
        open: async () => {
          throw new Error("Timeout 15000ms exceeded");
        },
      },
      "driver_error",
    ],
  ];

  it.each(cases)("%s ends needs_human with its reason", async (_name, script, reason) => {
    const world = fakeWorld({ open: form, submit: confirmed, ...script });
    const result = await run(world);
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      world.status(),
      world.submissions[0]?.status,
      world.proofs.length,
      world.driverCalls.close,
    ]).toEqual([reason, reason === "captcha" ? "withdrawn" : "needs_human", "needs_human", 0, 1]);
  });

  it("passes the missing required fields' names to the handoff record (NS-361)", async () => {
    const world = fakeWorld({
      open: async () => ({
        kind: "form",
        url: APPLY_URLS.greenhouse,
        fields: [
          ...FORMS.greenhouse,
          { name: "question_8", type: "text", required: true },
          { name: "question_7", type: "text", required: true },
        ],
      }),
      submit: confirmed,
    });
    const seen: unknown[] = [];
    const record = world.ports.recordNeedsHuman;
    world.ports.recordNeedsHuman = (c, id, reason, url, missing) => {
      seen.push([reason, url, missing]);
      return record(c, id, reason, url, missing);
    };
    await run(world);
    expect(seen).toEqual([["unmapped_required", pkg.applyUrl, ["question_7", "question_8"]]]);
  });

  it("passes no field names for a challenge", async () => {
    const world = fakeWorld({ open: async () => ({ kind: "challenge", challenge: "captcha" }) });
    const seen: unknown[] = [];
    const record = world.ports.recordNeedsHuman;
    world.ports.recordNeedsHuman = (c, id, reason, url, missing) => {
      seen.push(missing);
      return record(c, id, reason, url, missing);
    };
    await run(world);
    expect(seen).toEqual([undefined]);
  });

  it("ends a submit that never returns as driver_error after its time limit", async () => {
    vi.useFakeTimers();
    try {
      const world = fakeWorld({ open: form, submit: () => new Promise<PageState>(() => {}) });
      const pending = run(world);
      await vi.advanceTimersByTimeAsync(SUBMIT_TIMEOUT_MS);
      const result = await pending;
      expect([
        result.ok && result.value.outcome === "needs_human" && result.value.reason,
        world.status(),
        world.driverCalls.close,
      ]).toEqual(["driver_error", "needs_human", 1]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("still records the submission when the browser never finishes closing", async () => {
    vi.useFakeTimers();
    try {
      const world = fakeWorld({
        open: form,
        submit: confirmed,
        close: () => new Promise(() => {}),
      });
      const pending = run(world);
      await vi.advanceTimersByTimeAsync(CLOSE_TIMEOUT_MS);
      const result = await pending;
      expect([result.ok && result.value.outcome, world.status()]).toEqual([
        "submitted",
        "submitted",
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("types nothing when the form needs a field the package can't fill", async () => {
    const world = fakeWorld({
      open: async () => ({
        kind: "form",
        url: APPLY_URLS.greenhouse,
        fields: [...FORMS.greenhouse, { name: "question_7", type: "text", required: true }],
      }),
      submit: confirmed,
    });
    await run(world);
    expect(world.driverCalls.submit).toBe(0);
  });
});

describe("observability", () => {
  it("records the ATS, its tier, the outcome, what proved it and which proof it kept on the apply.submit span, and nothing else", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    await run(world);
    const span = exporter.getFinishedSpans().find((s) => s.name === "apply.submit");
    expect(span?.attributes).toEqual({
      "northstar.apply.ats": "greenhouse",
      "northstar.apply.tier": "compiled",
      "northstar.apply.outcome": "submitted",
      "northstar.apply.proof": "dom",
      "northstar.apply.proof_kept": "full",
    });
  });
});

describe("what the browser saw when a submission stopped (NS-358)", () => {
  // A real PNG signature with a few bytes after it: synthetic, no page in it.
  const SHOT = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7]);
  const shot = async () => SHOT;
  const diagnosticAttrs = () => {
    const span = exporter.getFinishedSpans().find((s) => s.name === "apply.submit");
    return [
      span?.attributes["northstar.apply.diagnostic"],
      span?.attributes["northstar.apply.diagnostic_error"],
    ];
  };

  it("keeps the steps and the page's screenshot, taken before the browser closes", async () => {
    const world = fakeWorld({
      open: async () => ({ kind: "challenge", challenge: "captcha" }),
      screenshot: shot,
    });
    const result = await run(world);
    expect([
      result.ok && result.value.outcome,
      world.diagnostics.map((d) => [d.trace, d.screenshotPng]),
      world.browserOrder,
      diagnosticAttrs(),
    ]).toEqual([
      "needs_human",
      [[{ reason: "captcha", steps: [{ step: "open", outcome: "challenge" }] }, SHOT]],
      ["screenshot", "close"],
      ["stored", undefined],
    ]);
  });

  it("reads a submit the driver threw in as failed, after the steps that finished", async () => {
    const world = fakeWorld({
      open: form,
      submit: async () => {
        throw new Error("tab crashed");
      },
      screenshot: shot,
    });
    await run(world);
    expect(world.diagnostics.map((d) => d.trace)).toEqual([
      {
        reason: "driver_error",
        steps: [
          { step: "open", outcome: "done" },
          { step: "fill", outcome: "done" },
          { step: "submit", outcome: "failed" },
        ],
      },
    ]);
  });

  it("takes no picture after a step timed out, closing the browser at once", async () => {
    const world = fakeWorld({
      open: form,
      submit: async () => {
        const timeout = new Error("waiting for the page");
        timeout.name = "TimeoutError";
        throw timeout;
      },
      screenshot: shot,
    });
    await run(world);
    expect([
      world.diagnostics.map((d) => [d.trace.steps.at(-1), d.screenshotPng]),
      world.browserOrder,
      diagnosticAttrs(),
    ]).toEqual([
      [[{ step: "submit", outcome: "timed_out" }, null]],
      ["close"],
      ["trace_only", undefined],
    ]);
  });

  it("keeps the page after submit's own screenshot when no confirmation was recognized", async () => {
    const world = fakeWorld({
      open: form,
      submit: async () => ({
        kind: "page",
        url: pkg.applyUrl,
        html: "<p>Please fix the errors</p>",
        visibleText: "Please fix the errors",
        screenshotPng: SHOT,
      }),
      screenshot: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9]),
    });
    await run(world);
    expect([
      world.diagnostics.map((d) => [d.trace.reason, d.screenshotPng]),
      world.browserOrder,
    ]).toEqual([[["no_confirmation", SHOT]], ["close"]]);
  });

  it("keeps the steps alone when the screenshot fails, saying so on the span", async () => {
    const world = fakeWorld({
      open: async () => ({ kind: "challenge", challenge: "login" }),
      screenshot: async () => {
        throw new Error("target closed");
      },
    });
    await run(world);
    expect([world.diagnostics.map((d) => d.screenshotPng), diagnosticAttrs()]).toEqual([
      [null],
      ["trace_only", undefined],
    ]);
  });

  it("records the ending even when the diagnostic can't be stored, naming only the error's class", async () => {
    const world = fakeWorld({
      open: async () => ({ kind: "challenge", challenge: "captcha" }),
      screenshot: shot,
      diagnosticStore: "throw",
    });
    const result = await run(world);
    expect([
      result.ok && result.value.outcome,
      world.status(),
      world.submissions.map((s) => s.reason),
      diagnosticAttrs(),
    ]).toEqual(["needs_human", "withdrawn", ["captcha"], ["failed", "TypeError"]]);
  });

  it("says the store refused it, by its code, and still records the ending", async () => {
    const world = fakeWorld({
      open: async () => ({ kind: "challenge", challenge: "captcha" }),
      screenshot: shot,
      diagnosticStore: "refuse",
    });
    const result = await run(world);
    expect([result.ok && result.value.outcome, world.status(), diagnosticAttrs()]).toEqual([
      "needs_human",
      "withdrawn",
      ["failed", "NotEnded"],
    ]);
  });

  it("keeps nothing for a submission that went out: its proof covers it", async () => {
    const world = fakeWorld({ open: form, submit: confirmed, screenshot: shot });
    await run(world);
    expect([world.diagnostics, world.browserOrder]).toEqual([[], ["close"]]);
  });

  it("keeps nothing, and says so, while no store is bound", async () => {
    const world = fakeWorld({
      open: async () => ({ kind: "challenge", challenge: "captcha" }),
      screenshot: shot,
      diagnosticStore: "unbound",
    });
    await run(world);
    expect([world.status(), diagnosticAttrs()]).toEqual(["withdrawn", ["skipped", undefined]]);
  });
});

describe("recording the press before the click (NS-389)", () => {
  it("records the press once, before the driver clicks submit", async () => {
    const world = fakeWorld({ open: form, submit: confirmed });
    await run(world);
    expect([world.presses, world.driverCalls.submit]).toEqual([
      [{ submissionId: world.submissions[0]?.submissionId, submitsBefore: 0 }],
      1,
    ]);
  });

  it("records no press when the form shows a challenge at open", async () => {
    const world = fakeWorld({ open: async () => ({ kind: "challenge", challenge: "captcha" }) });
    await run(world);
    expect(world.presses).toEqual([]);
  });

  it("presses nothing, and hands off as a driver error, when the press can't be recorded", async () => {
    const world = fakeWorld({ open: form, submit: confirmed, pressStore: "refuse" });
    const result = await run(world);
    expect([
      result.ok && result.value.outcome,
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      world.driverCalls.submit,
    ]).toEqual(["needs_human", "driver_error", 0]);
  });

  it("presses nothing when the press store throws", async () => {
    const world = fakeWorld({ open: form, submit: confirmed, pressStore: "throw" });
    const result = await run(world);
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      world.driverCalls.submit,
    ]).toEqual(["driver_error", 0]);
  });
});
