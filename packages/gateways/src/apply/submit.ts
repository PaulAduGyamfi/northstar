import { createHash } from "node:crypto";
import {
  ApplicationId,
  type ApplicationPackage,
  type ApplicationStatus,
  type CallOutcome,
  type CandidateId,
  type DiagnosticOutcome,
  err,
  type InvalidPackage,
  keptScreenshot,
  type NeedsHumanReason,
  ok,
  packageSha256,
  packageSubject,
  parsePackage,
  type Result,
  traceRecorder,
} from "@northstar/domain";
import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { type AtsAdapter, adapterFor, hostAllowed } from "./adapters/index.js";
import { type Diagnostic, keepDiagnostic, lastScreenshot } from "./diagnostic.js";
import type { FormDriver, PageState, Upload } from "./driver.js";
import { submitGeneric } from "./generic.js";
import { admit, atsDependency } from "./guard.js";
import { mapPackage } from "./map.js";
import type { ApplyPorts, ApplyStep } from "./ports.js";
import { ApplyInvariantError, applyMoveKey, closeStaleClaim } from "./stale.js";
import {
  closeQuietly,
  NotApprovedError,
  OK,
  OPEN_TIMEOUT_MS,
  pressRecorder,
  StepTimeout,
  SUBMIT_TIMEOUT_MS,
  stepReporter,
  withdrawChanged,
  within,
} from "./steps.js";

export { CLOSE_TIMEOUT_MS, NotApprovedError, OPEN_TIMEOUT_MS, SUBMIT_TIMEOUT_MS } from "./steps.js";

// The Apply Gateway (NS-120, ADR-0002): the only code that submits an application. It checks
// the approval with the Gate at the moment it acts, claims the submission once (idempotency,
// requisition dedupe, pacing), drives the form, and stores proof. Anything it can't finish ends
// as needs_human with a reason code, never a silent drop and never a blind retry.

export type SubmitInput = {
  candidateId: CandidateId;
  // The approvalId or policyDecisionId the caller was handed. Looked up, never trusted.
  decisionId: string;
  // Parsed here: the gateway checks it, whoever built it.
  package: unknown;
};

export type SubmitOutcome =
  | { outcome: "submitted"; submissionId: string; proofId: string; replayed: boolean }
  | { outcome: "needs_human"; submissionId: string; reason: NeedsHumanReason; replayed: boolean };

export type HostNotAllowed = { kind: "HostNotAllowed" };
export type FileChanged = { kind: "FileChanged"; file: "resume" | "coverLetter" | "extraFile" };
// The package's posting id isn't the one in its apply URL.
export type PostingMismatch = { kind: "PostingMismatch" };
// The job's posting has closed (NS-218, SRC-010): nothing is claimed or moved, and a later call
// refuses the same way. The liveness pass withdraws the application.
export type PostingClosed = { kind: "PostingClosed" };
// An earlier run holds the claim and may still be in the browser: try again later.
export type InProgress = { kind: "InProgress" };
// A kill switch or the ATS's breaker held the submission back before anything was claimed
// (NS-206; a refusal value, not @northstar/llm's HeldBack error for model calls): call again later (at `retryAt` when the breaker gave one). `what` names the switch
// (auto_apply, adapter:<ats>) or the breaker (ats:<ats>).
export type HeldBack = {
  kind: "HeldBack";
  by: "kill_switch" | "breaker" | "guard_error";
  what: string;
  retryAt: Date | null;
};
export type SubmitRefusal =
  | InvalidPackage
  | HostNotAllowed
  | PostingMismatch
  | FileChanged
  | InProgress
  | HeldBack
  | PostingClosed
  | { kind: "DuplicateRequisition" }
  | { kind: "AtsBusy" }
  | { kind: "Paced"; retryAt: Date }
  | { kind: "DailyCapReached"; retryAt: Date };

// Thrown when a status move or ledger write that should always succeed didn't (stale.ts).
export { ApplyInvariantError } from "./stale.js";

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");
const tracer = () => trace.getTracer("@northstar/gateways");

export async function submitApplication(
  ports: ApplyPorts,
  input: SubmitInput,
): Promise<Result<SubmitOutcome, SubmitRefusal>> {
  return tracer().startActiveSpan("apply.submit", async (span) => {
    try {
      const result = await submit(ports, input, span);
      const label = result.ok
        ? result.value.replayed
          ? "replayed"
          : result.value.outcome === "submitted"
            ? "submitted"
            : result.value.reason
        : result.error.kind;
      span.setAttribute("northstar.apply.outcome", label);
      if (!result.ok) span.setStatus({ code: SpanStatusCode.ERROR, message: result.error.kind });
      return result;
    } catch (error) {
      const kind = error instanceof NotApprovedError ? "NotApproved" : "GatewayError";
      span.setAttribute("northstar.apply.outcome", kind);
      span.setStatus({ code: SpanStatusCode.ERROR, message: kind });
      throw error;
    } finally {
      span.end();
    }
  });
}

async function submit(
  ports: ApplyPorts,
  input: SubmitInput,
  span: Span,
): Promise<Result<SubmitOutcome, SubmitRefusal>> {
  // A general filler package takes its own path (NS-316 slice 6); everything else is parsed as a
  // deterministic package, exactly as before.
  if (isGeneric(input.package)) return submitGeneric(ports, input, span);
  const parsed = parsePackage(input.package);
  if (!parsed.ok) return parsed;
  const pkg = parsed.value;
  const adapter = adapterFor(pkg.ats);
  span.setAttribute("northstar.apply.ats", pkg.ats);
  if (!hostAllowed(adapter, pkg.applyUrl)) return err({ kind: "HostNotAllowed" });
  // The requisition is the posting the URL opens, not whatever id the producer wrote (APPLY-009).
  const postingId = adapter.postingIdOf(new URL(pkg.applyUrl).pathname);
  if (postingId === null || postingId !== pkg.postingId.toLowerCase()) {
    return err({ kind: "PostingMismatch" });
  }

  // 1. The Gate, now: the id must approve exactly this package, past its undo window.
  const verified = await ports.verifyApproval({
    candidateId: input.candidateId,
    decisionId: input.decisionId,
    kind: "application_package",
    subject: packageSubject(pkg),
    contentSha256: packageSha256(pkg),
  });
  // No verified approval: throw, never a value a caller could ignore (.claude/rules/gateways.md).
  if (!verified.ok) {
    // The package changed for good after approval (NS-211): close the approval so the subject
    // can be requested again with the new package. Only the Gate's ContentChanged (the whole
    // package hash differs); every other refusal, and the transient FileChanged below, withdraws
    // nothing.
    if (verified.error.kind === "ContentChanged") {
      const retryAt = await withdrawChanged(ports, input, packageSha256(pkg), span);
      throw new NotApprovedError("ContentChanged", retryAt);
    }
    throw new NotApprovedError(verified.error.kind);
  }

  // 2. The files Paul approved, by hash.
  const resume = await ports.readFile(pkg.resume.sha256);
  if (resume === null || sha256(resume) !== pkg.resume.sha256) {
    return err({ kind: "FileChanged", file: "resume" });
  }
  let coverLetter: Uint8Array | null = null;
  if (pkg.coverLetter !== null) {
    coverLetter = await ports.readFile(pkg.coverLetter.sha256);
    if (coverLetter === null || sha256(coverLetter) !== pkg.coverLetter.sha256) {
      return err({ kind: "FileChanged", file: "coverLetter" });
    }
  }
  // Each file Paul added for another upload field (#794 item 11), by hash, in the package's order.
  const extraFiles: Uint8Array[] = [];
  for (const extra of pkg.extraFiles ?? []) {
    const bytes = await ports.readFile(extra.file.sha256);
    if (bytes === null || sha256(bytes) !== extra.file.sha256) {
      return err({ kind: "FileChanged", file: "extraFile" });
    }
    extraFiles.push(bytes);
  }

  // 3. The posting, now (NS-218): never submit to a job whose posting closed. Before the switches
  // and the claim, so a closed posting leaves no claim and no needs_human behind.
  if (await ports.isPostingClosed(input.candidateId, pkg.applicationId)) {
    return err({ kind: "PostingClosed" });
  }

  // 4. The kill switches and the ATS's breaker, now (RES-002, RES-008): held back, nothing is
  // claimed or moved and the browser never opens, so a later call simply tries again.
  const dependency = atsDependency(pkg.ats);
  const admitted = await admit(ports, input.candidateId, pkg.ats, span);
  if (!admitted.ok) return admitted;
  // Only the browser step below reports it: a path that returns before then (a refused claim, a
  // replay, a status conflict) leaves a probe unreported until its 2-minute window ends. That is
  // bounded and fails safe; asking after the claim would leave a claim behind when held back.
  const probeToken = admitted.value;
  // Tells the breaker how the ATS answered. A report that fails is noted, never thrown: the
  // submission's outcome is already decided.
  const report = async (outcome: CallOutcome) => {
    try {
      await ports.recordCallOutcome(input.candidateId, dependency, outcome, probeToken);
    } catch {
      span.setAttribute("northstar.apply.breaker_report_failed", true);
    }
  };

  // 5. Claim it once.
  const claim = await ports.claimSubmission({
    candidateId: input.candidateId,
    applicationId: pkg.applicationId,
    decisionId: verified.value.decisionId,
    ats: pkg.ats,
    postingId,
  });
  if (!claim.ok) return claim;
  const applicationId = ApplicationId.parse(pkg.applicationId);
  const { submission } = claim.value;
  const id = submission.submissionId;

  // Moves the application, one key per submission and target, so a repeat writes one event.
  const move = (from: ApplicationStatus, to: ApplicationStatus) =>
    ports.transitionApplication({
      candidateId: input.candidateId,
      applicationId,
      from,
      to,
      actor: "agent:apply",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: applyMoveKey(applicationId, id, to),
      // How it went out (INB-007): the policy's decision is "auto", Paul's is "approved".
      submittedVia: verified.value.decidedBy === "policy" ? "auto" : "approved",
    });
  const mustMove = async (from: ApplicationStatus, to: ApplicationStatus) => {
    const moved = await move(from, to);
    if (!moved.ok) throw new ApplyInvariantError(`move ${from} to ${to}: ${moved.error.kind}`);
  };
  // The ledger first (it frees the ATS lane), then the application. The apply URL (its host
  // already checked above) lets a challenge open a handoff Paul finishes by hand (NS-121).
  const handOff = async (
    reason: NeedsHumanReason,
    from: ApplicationStatus | null,
    diagnostic: Diagnostic | null = null,
    missing?: string[],
  ) => {
    const recorded = await ports.recordNeedsHuman(
      input.candidateId,
      id,
      reason,
      pkg.applyUrl,
      missing,
    );
    if (!recorded.ok) throw new ApplyInvariantError(`needs_human: ${recorded.error.kind}`);
    if (from !== null) await mustMove(from, "needs_human");
    // What the browser saw (NS-358), after the ending is recorded so it can never hold it up.
    if (diagnostic !== null) await keepDiagnostic(ports, input.candidateId, id, diagnostic, span);
    return ok({ outcome: "needs_human" as const, submissionId: id, reason, replayed: false });
  };

  if (!claim.value.claimed) {
    if (submission.status === "submitted" && claim.value.proof !== null) {
      return ok({
        outcome: "submitted",
        submissionId: id,
        proofId: claim.value.proof.proofId,
        replayed: true,
      });
    }
    if (submission.status === "needs_human" && submission.reason !== null) {
      return ok({
        outcome: "needs_human",
        submissionId: id,
        reason: submission.reason,
        replayed: true,
      });
    }
    // Another run holds the claim and may still be in the browser: leave it alone.
    if (!claim.value.stale) return err({ kind: "InProgress" });
    // A run that died after its claim: it may have gone out, so never retry (stale.ts).
    if (!(await closeStaleClaim(ports, input.candidateId, submission))) {
      return err({ kind: "InProgress" });
    }
    return ok({
      outcome: "needs_human",
      submissionId: id,
      reason: "outcome_unknown",
      replayed: false,
    });
  }

  // 6. Only an application awaiting approval may go out.
  const started = await move("awaiting_approval", "submitting");
  if (!started.ok) return handOff("status_conflict", null);

  // 7. The browser: one session, closed whatever happens. Only the ATS's own trouble (a step
  // timeout) counts against its breaker; a page it served is it working; a browser crash isn't
  // its fault and isn't reported.
  const driven = await drive(
    ports.openDriver(adapter.hosts),
    adapter,
    pkg,
    resume,
    coverLetter,
    extraFiles,
    stepReporter(ports.onStep),
    pressRecorder(ports, input.candidateId, id),
  );
  if (driven.ats !== "unknown") await report(driven.ats);
  if (driven.kind === "handoff") {
    return handOff(driven.reason, "submitting", driven.diagnostic, driven.missing);
  }

  // 8. Proof, then the status. Only this run holds a live claim (a replay leaves it alone until
  // it is stale), so the ledger refusing here means the invariant broke.
  const recorded = await keepProof(
    ports,
    input.candidateId,
    id,
    {
      confirmationHtml: driven.page.html,
      screenshotPng: driven.page.screenshotPng,
      fieldValues: driven.fieldValues,
      resumeSha256: pkg.resume.sha256,
    },
    span,
  );
  if (!recorded.ok) throw new ApplyInvariantError(`submitted: ${recorded.error.kind}`);
  await mustMove("submitting", "submitted");
  return ok({
    outcome: "submitted",
    submissionId: id,
    proofId: recorded.value.proof.proofId,
    replayed: false,
  });
}

type Confirmed = Extract<PageState, { kind: "page" }>;
// `ats` is what the ATS's breaker is told: it answered (ok), it didn't in time (a failure), or
// the browser failed in a way that says nothing about the ATS (unknown, not reported).
type AtsReport = CallOutcome | "unknown";
type Driven =
  // `missing`: the required fields' names the package didn't fill (NS-361), on that stop only.
  | {
      kind: "handoff";
      reason: NeedsHumanReason;
      ats: AtsReport;
      diagnostic: Diagnostic;
      missing?: string[];
    }
  | {
      kind: "confirmed";
      page: Confirmed;
      fieldValues: Record<string, string | string[]>;
      ats: AtsReport;
    };

// Opens the form, maps the package onto it, submits, and checks for the ATS's confirmation on
// the ATS's own host. Any browser error or timeout ends in a handoff: once submit was pressed it
// may or may not have gone out, so Paul checks and the gateway never retries.
async function drive(
  driver: FormDriver,
  adapter: AtsAdapter,
  pkg: ApplicationPackage,
  resume: Uint8Array,
  coverLetter: Uint8Array | null,
  extraFiles: readonly Uint8Array[],
  step: (s: ApplyStep) => void,
  press: () => Promise<void>,
): Promise<Driven> {
  // The steps reached and how each ended (NS-358): fixed codes only, never a value or page text.
  const trace = traceRecorder();
  // The after-submit page's own screenshot, when it took one: the page Paul would see.
  let pagePng: Uint8Array | null = null;
  // Every handoff below follows a page the ATS served, so it answered. Its screenshot is taken
  // before the browser closes (finally, below).
  const handoff = async (
    reason: NeedsHumanReason,
    outcome: DiagnosticOutcome,
    missing?: string[],
  ): Promise<Driven> => {
    trace.end(outcome);
    const screenshotPng = pagePng ?? (await lastScreenshot(driver));
    return {
      kind: "handoff",
      reason,
      ats: OK,
      diagnostic: { trace: trace.read(reason), screenshotPng },
      ...(missing === undefined ? {} : { missing }),
    };
  };
  try {
    step("open");
    trace.start("open");
    const page = await within(OPEN_TIMEOUT_MS, driver.open(pkg.applyUrl));
    if (page.kind === "challenge") return await handoff(page.challenge, "challenge");
    // A form after a redirect off the ATS's hosts is not the form Paul approved sending to.
    if (page.kind !== "form" || !hostAllowed(adapter, page.url)) {
      return await handoff("form_changed", "changed");
    }
    trace.end("done");
    trace.start("fill");
    const plan = mapPackage(adapter, page.fields, pkg);
    if (!plan.ok) {
      const missing = plan.error.kind === "unmapped_required" ? plan.error.fields : undefined;
      return await handoff(plan.error.kind, "changed", missing);
    }
    const uploads: Upload[] = [];
    for (const f of plan.value.files) {
      const [file, bytes] =
        f.kind === "extra"
          ? [pkg.extraFiles?.[f.index]?.file ?? null, extraFiles[f.index] ?? null]
          : f.kind === "resume"
            ? [pkg.resume, resume]
            : [pkg.coverLetter, coverLetter];
      if (file === null || bytes === null) return await handoff("form_changed", "changed");
      uploads.push({ field: f.field, fileName: file.fileName, bytes });
    }
    trace.end("done");
    step("submit");
    trace.start("submit");
    // Recorded before the click and never cleared (NS-389): a crash mid-press still counts.
    await press();
    const after = await within(SUBMIT_TIMEOUT_MS, driver.fillAndSubmit(plan.value.fills, uploads));
    if (after.kind === "challenge") return await handoff(after.challenge, "challenge");
    if (after.kind === "page") pagePng = keptScreenshot(after.screenshotPng);
    if (
      after.kind !== "page" ||
      !hostAllowed(adapter, after.url) ||
      !adapter.isConfirmation(after)
    ) {
      return await handoff("no_confirmation", "done");
    }
    const fieldValues: Record<string, string | string[]> = {};
    for (const fill of plan.value.fills) {
      fieldValues[fill.field] = typeof fill.value === "string" ? fill.value : [...fill.value];
    }
    for (const upload of uploads) fieldValues[upload.field] = upload.fileName;
    return { kind: "confirmed", page: after, fieldValues, ats: OK };
  } catch (error) {
    // Our step limit, or the browser's own timeout (Playwright's TimeoutError): the ATS didn't
    // answer in time. Anything else (a crashed tab) isn't the ATS's fault.
    const timedOut =
      error instanceof StepTimeout || (error instanceof Error && error.name === "TimeoutError");
    trace.end(timedOut ? "timed_out" : "failed");
    return {
      kind: "handoff",
      reason: "driver_error",
      ats: timedOut ? { ok: false, error: "Timeout" } : "unknown",
      diagnostic: {
        trace: trace.read("driver_error"),
        // No picture after a timeout: the step may still be running in the browser, and only
        // closing it at once (finally, below) cuts that off before it can press send.
        screenshotPng: timedOut ? null : await lastScreenshot(driver),
      },
    };
  } finally {
    step("close");
    await closeQuietly(driver);
  }
}

// Told apart by the package's own `ats` field only: the generic shape's parser then checks all of
// it, so a package that merely claims to be generic is refused there.
function isGeneric(input: unknown): boolean {
  return typeof input === "object" && input !== null && "ats" in input && input.ats === "generic";
}

type Proof = Parameters<ApplyPorts["recordSubmitted"]>[2];

// Postgres refuses a NUL character in text and jsonb for good, so a confirmation page or a typed
// value holding one would fail the proof write on every try. U+FFFD marks where it was.
const withoutNul = (text: string): string => text.replaceAll("\u0000", "\uFFFD");

// The proof with every NUL replaced: the page's HTML and each typed value.
export function cleanedProof(proof: Proof): Proof {
  const fieldValues: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(proof.fieldValues)) {
    fieldValues[withoutNul(name)] = Array.isArray(value)
      ? value.map(withoutNul)
      : withoutNul(value);
  }
  return { ...proof, confirmationHtml: withoutNul(proof.confirmationHtml), fieldValues };
}

// The form already went out, so a proof write that throws must not turn a real submission into
// outcome_unknown (NS-376). It keeps what it can, in this order: the proof as captured; then with
// NULs replaced; then also without the screenshot (an empty one, so the page and typed values
// still stand). The span says which was kept and the class of each error, never a value. A
// refusal (the claim is no longer in progress) is answered at once: it isn't the write failing.
// If all three throw, the last error stands and the claim ends through the stale sweep.
async function keepProof(
  ports: ApplyPorts,
  candidateId: CandidateId,
  submissionId: string,
  proof: Proof,
  span: Span,
): ReturnType<ApplyPorts["recordSubmitted"]> {
  const cleaned = cleanedProof(proof);
  const tries: [string, Proof][] = [
    ["full", proof],
    ["cleaned", cleaned],
    ["no_screenshot", { ...cleaned, screenshotPng: new Uint8Array() }],
  ];
  const errors: string[] = [];
  let last: unknown;
  for (const [kept, attempt] of tries) {
    try {
      const recorded = await ports.recordSubmitted(candidateId, submissionId, attempt);
      span.setAttribute("northstar.apply.proof_kept", kept);
      if (errors.length > 0) span.setAttribute("northstar.apply.proof_errors", errors);
      return recorded;
    } catch (error) {
      last = error;
      errors.push(error instanceof Error ? error.constructor.name : "unknown");
    }
  }
  span.setAttribute("northstar.apply.proof_kept", "none");
  span.setAttribute("northstar.apply.proof_errors", errors);
  throw last;
}
