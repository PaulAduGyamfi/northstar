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
  type ProofKind,
  packageSha256,
  packageSubject,
  parsePackage,
  type Result,
  type SubmissionTrace,
  tierOf,
  traceRecorder,
  verdictFor,
} from "@northstar/domain";
import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import type { VerificationPort } from "./accounts/verification.js";
import { type AtsAdapter, adapterFor, hostAllowed } from "./adapters/index.js";
import { type Diagnostic, keepDiagnostic, lastScreenshot } from "./diagnostic.js";
import type { EmailCode, FormDriver, PageState, Upload } from "./driver.js";
import { submitGeneric } from "./generic.js";
import { isGreenhouseConfirmation } from "./greenhouse-confirmation.js";
import { admit, atsDependency } from "./guard.js";
import { mapPackage } from "./map.js";
import type { ApplyPorts, ApplyStep } from "./ports.js";
import { keepProof } from "./proof.js";
import { ApplyInvariantError, applyMoveKey, closeStaleClaim } from "./stale.js";
import {
  causeOf,
  closeQuietly,
  FillOnlyStop,
  NotApprovedError,
  OK,
  OPEN_TIMEOUT_MS,
  pressRecorder,
  profileRuleSwitches,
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
  span.setAttribute("northstar.apply.ats", pkg.ats);
  // The tier (NS-547) beside the site, a code only: an exported span's duration is then the
  // per-tier latency.
  span.setAttribute("northstar.apply.tier", tierOf(pkg.ats) ?? "unknown");
  const targeted = deterministicTarget(pkg);
  if (!targeted.ok) return targeted;
  const { adapter, postingId } = targeted.value;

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
  // The built-in rule's decision, checked again now (NS-552, ADR-0093): its site from this package,
  // and the switches the guard below must find on.
  const ruleSwitches = profileRuleSwitches(verified.value, pkg.ats, pkg.applyUrl);

  // 2. The files Paul approved, by hash.
  const files = await approvedFiles(ports, input.candidateId, pkg);
  if (!files.ok) return files;
  const { resume, coverLetter, extraFiles } = files.value;

  // 3. The posting, now (NS-218): never submit to a job whose posting closed. Before the switches
  // and the claim, so a closed posting leaves no claim and no needs_human behind.
  if (await ports.isPostingClosed(input.candidateId, pkg.applicationId)) {
    return err({ kind: "PostingClosed" });
  }

  // 4. The kill switches and the ATS's breaker, now (RES-002, RES-008): held back, nothing is
  // claimed or moved and the browser never opens, so a later call simply tries again.
  const dependency = atsDependency(pkg.ats);
  const admitted = await admit(
    ports,
    input.candidateId,
    pkg.ats,
    span,
    dependency,
    [],
    ruleSwitches,
  );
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
  const move = (from: ApplicationStatus, to: ApplicationStatus, reasonCode?: "captcha_skipped") =>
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
      ...(reasonCode === undefined ? {} : { reasonCode }),
    });
  const mustMove = async (
    from: ApplicationStatus,
    to: ApplicationStatus,
    reasonCode?: "captcha_skipped",
  ) => {
    const moved = await move(from, to, reasonCode);
    if (!moved.ok) throw new ApplyInvariantError(`move ${from} to ${to}: ${moved.error.kind}`);
  };
  // The ledger first (it frees the ATS lane), then the application. A CAPTCHA skips the
  // application cleanly (withdrawn, no handoff card) rather than asking Paul to solve it; every
  // other stop opens a handoff Paul finishes by hand (NS-121).
  const handOff = async (
    reason: NeedsHumanReason,
    from: ApplicationStatus | null,
    diagnostic: Diagnostic | null = null,
    missing?: string[],
  ) => {
    const skipForCaptcha = reason === "captcha";
    const recorded = await ports.recordNeedsHuman(
      input.candidateId,
      id,
      reason,
      skipForCaptcha ? undefined : pkg.applyUrl,
      missing,
      undefined,
      skipForCaptcha ? false : undefined,
    );
    if (!recorded.ok) throw new ApplyInvariantError(`needs_human: ${recorded.error.kind}`);
    if (from !== null) {
      if (skipForCaptcha) await mustMove(from, "withdrawn", "captcha_skipped");
      else await mustMove(from, "needs_human");
    }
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
    formEmailCode(ports.verification, input.candidateId, adapter, pkg.applyUrl),
  );
  if (driven.ats !== "unknown") await report(driven.ats);
  if (driven.kind === "handoff") {
    return handOff(driven.reason, "submitting", driven.diagnostic, driven.missing);
  }
  // Only a fill-only run's press throws FillOnlyStop (NS-459); this press records and clicks.
  if (driven.kind === "filled") throw new ApplyInvariantError("a submission stopped as fill-only");

  // 8. Proof, then the status. Only this run holds a live claim (a replay leaves it alone until
  // it is stale), so the ledger refusing here means the invariant broke.
  span.setAttribute("northstar.apply.proof", driven.proof);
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

// The adapter and the posting the apply URL opens (APPLY-009): the URL's host must be the ATS's
// own, and the requisition is the posting the URL opens, not whatever id the producer wrote.
// Shared by the submission and fill-only paths (NS-459), so both refuse the same packages.
export function deterministicTarget(
  pkg: ApplicationPackage,
): Result<{ adapter: AtsAdapter; postingId: string }, HostNotAllowed | PostingMismatch> {
  const adapter = adapterFor(pkg.ats);
  if (!hostAllowed(adapter, pkg.applyUrl)) return err({ kind: "HostNotAllowed" });
  const postingId = adapter.postingIdOf(new URL(pkg.applyUrl).pathname);
  if (postingId === null || postingId !== pkg.postingId.toLowerCase()) {
    return err({ kind: "PostingMismatch" });
  }
  return ok({ adapter, postingId });
}

export type ApprovedFiles = {
  resume: Uint8Array;
  coverLetter: Uint8Array | null;
  extraFiles: Uint8Array[];
};

// The files the package names, each by its hash: the resume (and its layout still current), the
// cover letter, and each file Paul added for another upload field (#794 item 11), in order.
export async function approvedFiles(
  ports: Pick<ApplyPorts, "readFile" | "resumeLayoutCurrent">,
  candidateId: CandidateId,
  pkg: ApplicationPackage,
): Promise<Result<ApprovedFiles, FileChanged>> {
  const resume = await ports.readFile(pkg.resume.sha256);
  if (
    resume === null ||
    sha256(resume) !== pkg.resume.sha256 ||
    (ports.resumeLayoutCurrent &&
      !(await ports.resumeLayoutCurrent(candidateId, pkg.applicationId, pkg.resume.sha256)))
  ) {
    return err({ kind: "FileChanged", file: "resume" });
  }
  let coverLetter: Uint8Array | null = null;
  if (pkg.coverLetter !== null) {
    coverLetter = await ports.readFile(pkg.coverLetter.sha256);
    if (coverLetter === null || sha256(coverLetter) !== pkg.coverLetter.sha256) {
      return err({ kind: "FileChanged", file: "coverLetter" });
    }
  }
  const extraFiles: Uint8Array[] = [];
  for (const extra of pkg.extraFiles ?? []) {
    const bytes = await ports.readFile(extra.file.sha256);
    if (bytes === null || sha256(bytes) !== extra.file.sha256) {
      return err({ kind: "FileChanged", file: "extraFile" });
    }
    extraFiles.push(bytes);
  }
  return ok({ resume, coverLetter, extraFiles });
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
      // A driver error's cause (`causeOf`), for a fill-only run's report only (NS-459).
      cause?: string;
    }
  // A fill-only run's ending (NS-459): every value typed and read back, nothing pressed.
  | { kind: "filled"; ats: AtsReport; filled: Filled }
  | {
      kind: "confirmed";
      page: Confirmed;
      fieldValues: Record<string, string | string[]>;
      ats: AtsReport;
      // The signal that proved it (NS-549, ADR-0088), for the submission's span.
      proof: ProofKind;
    };

// What a fill-only run saw when every value was in (NS-459): the steps reached and the filled
// page's screenshot (Paul's own values: kept on his computer only, never a log or span).
export type Filled = { steps: SubmissionTrace["steps"]; screenshotPng: Uint8Array | null };

// Opens the form, maps the package onto it, submits, and checks for the ATS's confirmation on
// the ATS's own host. Any browser error or timeout ends in a handoff: once submit was pressed it
// may or may not have gone out, so Paul checks and the gateway never retries.
// The mail window for a site's emailed code after the press. Only Greenhouse's board form asks
// for one (`browser/greenhouse-code.ts`; Paul's decision, 2026-12-20), and only its own mail
// domain may carry it, checked by Gmail's own authentication header in the catcher. A code only:
// no link is ever opened. Unbound port, another ATS or an unreadable board: nothing.
export type FormEmailCode = { open(): Promise<boolean>; wait: EmailCode };
export const GREENHOUSE_CODE_SENDERS = ["greenhouse-mail.io"] as const;

// How long the emailed code is waited for: inside SUBMIT_TIMEOUT_MS, with room for the fill, the
// first press and the page's answer after the second.
export const CODE_WAIT_MS = 3 * 60_000;

// One terminal line for a form's emailed code (the worker prints it in plain words): fixed codes
// only, never the code, a sender, an address or a window's id.
function codeLine(seen: Record<string, string>): void {
  console.log(JSON.stringify({ msg: "Greenhouse code wait", ...seen }));
}

export function formEmailCode(
  verification: VerificationPort | undefined,
  candidateId: string,
  adapter: AtsAdapter,
  applyUrl: string,
): FormEmailCode | undefined {
  if (verification === undefined || adapter.ats !== "greenhouse") return undefined;
  const board = /^\/([a-z0-9_-]{1,60})\/jobs\//i.exec(new URL(applyUrl).pathname)?.[1];
  if (board === undefined) return undefined;
  let windowId: string | null = null;
  return {
    async open() {
      const opened = await verification.open(candidateId, {
        tenant: board.toLowerCase(),
        ats: "greenhouse",
        purpose: "submit",
        senderDomains: GREENHOUSE_CODE_SENDERS,
        linkHosts: [],
        // Ends just before this wait gives up, so the port's own answer is the one read.
        ttlMs: CODE_WAIT_MS - 10_000,
      });
      windowId = opened.ok ? opened.windowId : null;
      // Why no code will be waited for: the port's own fixed reason, never a value.
      if (!opened.ok) codeLine({ window: opened.reason });
      return opened.ok;
    },
    async wait() {
      if (windowId === null) return null;
      // The mail window outlasts the submit step's own limit, so the wait is cut short here: a
      // code that comes later is never typed, and the page stays at its code step for Paul.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), CODE_WAIT_MS);
      });
      // No code will be typed after a wait that ends any other way, and Submit is never pressed a
      // third time, so nobody waits on this window again: end it, or the catcher's one restart
      // would overlap the next send's window. Best effort: a failed close changes nothing here.
      const end = async () => {
        if (windowId !== null) await verification.close?.(candidateId, windowId).catch(() => {});
      };
      const waited = await Promise.race([verification.wait(candidateId, windowId), late])
        .catch(async (error: unknown) => {
          // A wait that threw (Gmail or the database) leaves no window behind either.
          await end();
          throw error;
        })
        .finally(() => clearTimeout(timer));
      // How the wait ended, in the port's own fixed words: never the code or its email.
      codeLine({
        window: "opened",
        wait: waited === null ? "late" : waited.status,
        ...(waited !== null && "reason" in waited ? { reason: waited.reason } : {}),
        ...(waited !== null && waited.status === "verified" ? { kind: waited.kind } : {}),
      });
      // Only one clean code is typed. A link, a second email or a read that failed is Paul's.
      if (waited?.status === "verified" && waited.kind === "code") return waited.secret;
      await end();
      return null;
    },
  };
}

export async function drive(
  driver: FormDriver,
  adapter: AtsAdapter,
  pkg: ApplicationPackage,
  resume: Uint8Array,
  coverLetter: Uint8Array | null,
  extraFiles: readonly Uint8Array[],
  step: (s: ApplyStep) => void,
  press: () => Promise<void>,
  // The site's emailed code after the press (`formEmailCode`): `open` before the click, since
  // only mail received after it counts, then `wait` if the page asks for the code.
  emailCode?: FormEmailCode,
): Promise<Driven> {
  // The steps reached and how each ended (NS-358): fixed codes only, never a value or page text.
  const trace = traceRecorder();
  // The after-submit page's own screenshot, when it took one: the page Paul would see.
  let pagePng: Uint8Array | null = null;
  // Whether the press was recorded: from then on Submit may have been pressed, so a stop is
  // never said to be "before sending".
  let pressed = false;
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
    // Whether the mail window opened: without it no code is ever waited for or typed.
    let watching = false;
    const after = await within(
      SUBMIT_TIMEOUT_MS,
      driver.fillAndSubmit(
        plan.value.fills,
        uploads,
        async () => {
          trace.end("done");
          step("submit");
          trace.start("submit");
          await press();
          pressed = true;
          // After the press is recorded, right before the click. A window that can't open
          // (reads paused, no grant) never holds the send up.
          watching = (await emailCode?.open().catch(() => false)) ?? false;
        },
        emailCode && (async () => (watching ? emailCode.wait().catch(() => null) : null)),
      ),
    );
    if (after.kind === "challenge") return await handoff(after.challenge, "challenge");
    if (after.kind === "page") pagePng = keptScreenshot(after.screenshotPng);
    // The one verdict (NS-549, ADR-0088): only the site's own confirmation, on its own host, proves
    // the send. The network never does; this path observes none, so it says `unknown`.
    // Greenhouse's is the strict check (NS-596): its posting's own confirmation, the form gone,
    // the words shown only after the click. The other adapters keep their own markers.
    const confirmed =
      adapter.ats === "greenhouse"
        ? isGreenhouseConfirmation(pkg.applyUrl, after)
        : after.kind === "page" && adapter.isConfirmation(after);
    const dom =
      after.kind === "page" && hostAllowed(adapter, after.url) && confirmed ? "confirmed" : "none";
    const proof = verdictFor({ dom, mail: false, network: "unknown" });
    if (proof.verdict !== "submitted" || after.kind !== "page") {
      return await handoff("no_confirmation", "done");
    }
    const fieldValues: Record<string, string | string[]> = {};
    for (const fill of plan.value.fills) {
      fieldValues[fill.field] = typeof fill.value === "string" ? fill.value : [...fill.value];
    }
    for (const upload of uploads) fieldValues[upload.field] = upload.fileName;
    return { kind: "confirmed", page: after, fieldValues, ats: OK, proof: proof.by };
  } catch (error) {
    // A fill-only run's press (NS-459): every value is in and nothing was pressed. The page the
    // ATS served is it answering.
    if (error instanceof FillOnlyStop) {
      trace.end("done");
      return {
        kind: "filled",
        ats: OK,
        filled: { steps: trace.steps(), screenshotPng: await lastScreenshot(driver) },
      };
    }
    // Our step limit, or the browser's own timeout (Playwright's TimeoutError): the ATS didn't
    // answer in time. Anything else (a crashed tab) isn't the ATS's fault.
    const timedOut =
      error instanceof StepTimeout || (error instanceof Error && error.name === "TimeoutError");
    trace.end(timedOut ? "timed_out" : "failed");
    // The driver's own words for the stop, for the terminal: its messages name a form field at
    // most, never a value. Plain characters only, since a field's name is the page's text.
    console.log(
      JSON.stringify({
        msg: "Form stop",
        pressed,
        cause: causeOf(error)
          .replace(/[^A-Za-z0-9 _.,:'-]/g, "?")
          .slice(0, 120),
      }),
    );
    return {
      kind: "handoff",
      reason: "driver_error",
      cause: causeOf(error),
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
