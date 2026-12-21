import { createHash } from "node:crypto";
import {
  ApplicationId,
  type ApplicationStatus,
  byHandHost,
  type CallOutcome,
  type CandidateId,
  coverLetterFileName,
  type DiagnosticOutcome,
  err,
  fieldListSha256,
  type GenericApplicationPackage,
  type GenericFormPage,
  genericHost,
  genericPackageSha256,
  genericRequisitionTarget,
  headlessSendSite,
  hostedFormHost,
  hostedFormMatches,
  isBrandedGreenhouseSource,
  isOracleCareersHost,
  MAX_GENERIC_PAGES,
  mapProblems,
  type NeedsHumanReason,
  ok,
  oraclePostingUrl,
  oracleTenantOf,
  PROFILE_RULE_NAME,
  type ProofKind,
  parseGenericPackage,
  type Result,
  resumeFileName,
  type SiteAnswer,
  sameWorkdayJob,
  tierOf,
  traceRecorder,
  valueKeyId,
  verdictFor,
} from "@northstar/domain";
import type { Span } from "@opentelemetry/api";
import { ACCOUNT_CREATE_SUBSYSTEM } from "./accounts/ports.js";
import { nextUtcDay } from "./accounts/precheck.js";
import { greenhouse } from "./adapters/greenhouse.js";
import { isAshbyConfirmation } from "./ashby-confirmation.js";
import { type Diagnostic, keepDiagnostic, lastScreenshot } from "./diagnostic.js";
import { isGenericConfirmation } from "./generic-confirmation.js";
import type { GenericFill, GenericFormDriver, GenericUpload } from "./generic-driver.js";
import { ASHBY_APPLY_HOST, admit, genericDependency, genericExtraSwitches } from "./guard.js";
import { driveOracle } from "./oracle-drive.js";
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
  openTimeoutFor,
  pressRecorder,
  profileRuleSwitches,
  StepTimeout,
  SUBMIT_TIMEOUT_MS,
  stepReporter,
  withdrawChanged,
  within,
} from "./steps.js";
import type { Filled, SubmitInput, SubmitOutcome, SubmitRefusal } from "./submit.js";

// The Apply Gateway's path for a general filler package (NS-316 slice 6, ADR-0034 items 5, 7 and
// 9). The same order as the deterministic path: the host, the Gate at the moment it acts, the
// resume by its hash, the posting, the switches and the apply host's breaker, one claim, then one
// browser session. A receipt with strong visible evidence may finish the run; an uncertain
// after-submit page remains `no_confirmation`, so it cannot be pressed again blindly.

const sha256 = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export async function submitGeneric(
  ports: ApplyPorts,
  input: SubmitInput,
  span: Span,
): Promise<Result<SubmitOutcome, SubmitRefusal>> {
  const parsed = parseGenericPackage(input.package);
  if (!parsed.ok) return err({ kind: "InvalidPackage", fields: parsed.error.fields });
  const pkg = parsed.value;
  span.setAttribute("northstar.apply.ats", "generic");
  span.setAttribute("northstar.apply.tier", tierOf("generic") ?? "unknown");
  const targeted = genericTarget(pkg);
  if (!targeted.ok) return targeted;
  const { host, target, tenant } = targeted.value;
  // Headless sending is frozen to the job sites with a provable receipt (NS-477, ADR-0078): a
  // package approved for any other site before the freeze is refused here, before the Gate is asked
  // or anything is claimed, so nothing is sent with no one at the screen. Only the sender asks:
  // `genericTarget` stays shared with the fill-only path (NS-459), which Paul runs himself.
  if (!(ports.headlessAllowed ?? headlessSendSite)(pkg.applyUrl)) {
    span.setAttribute("northstar.apply.headless_frozen", true);
    return err({ kind: "HostNotAllowed" });
  }

  // 1. The Gate, now: the id must approve exactly this package, past its undo window.
  const contentSha256 = genericPackageSha256(pkg);
  const verified = await ports.verifyApproval({
    candidateId: input.candidateId,
    decisionId: input.decisionId,
    kind: "application_package",
    subject: `application_package:${pkg.packageId}`,
    contentSha256,
  });
  if (!verified.ok) {
    if (verified.error.kind === "ContentChanged") {
      const retryAt = await withdrawChanged(ports, input, contentSha256, span);
      throw new NotApprovedError("ContentChanged", retryAt);
    }
    throw new NotApprovedError(verified.error.kind);
  }
  // Only Paul approves a generic package (item 9), but for ADR-0050's built-in "Your profile only"
  // rule (NS-407): the Gate re-read every first-page label itself, and the database re-checks that
  // decision at commit. Never with an account step or an Oracle part, which accept a site's terms.
  // Checked again here, at the moment of acting, so a mistake there can't send one unseen.
  if (
    verified.value.decidedBy === "policy" &&
    (verified.value.ruleName !== PROFILE_RULE_NAME ||
      pkg.account !== undefined ||
      pkg.oracle !== undefined)
  ) {
    throw new NotApprovedError("PolicyNotAllowed");
  }
  // The built-in rule sends only on a site Paul switched on (NS-552, ADR-0093): its site from this
  // package, and the switches the guard below must find on.
  const ruleSwitches = profileRuleSwitches(verified.value, pkg.ats, pkg.applyUrl);
  // A package with an account step (ADR-0039) is driven only where the account steps are bound
  // (NS-322 slice 3d-2a); unbound, it is refused here, as before (NS-316 slice 8c). Since NS-322's
  // wording slice the Queue approves one on its own card, so this check is a real guard.
  const account = pkg.account ?? null;
  const accountSteps = account === null ? null : (ports.accountSteps ?? null);
  if (account !== null && accountSteps === null) {
    throw new NotApprovedError("AccountStepNotBuilt");
  }
  // An Oracle site's package (NS-391 slice 4) is driven only through its own steps (slice 3d),
  // never the general driver, which would type Paul's email into the email step and press Next.
  // Unbound, it is refused here, before any file is read or claim taken.
  // An Oracle site with no `oracle` part (a package filed some other way) is never driven either:
  // the general driver must never open its email step (slice 4a's review).
  const oracle = pkg.oracle ?? null;
  const oracleSteps = oracle === null ? null : (ports.oracleSteps ?? null);
  if (oracle === null && tenant !== null) {
    throw new NotApprovedError("OracleNotBuilt");
  }
  if (oracle !== null && oracleSteps === null) throw new NotApprovedError("OracleNotBuilt");

  // 2. The resume Paul approved, by hash, and the cover letter when the package names one.
  const files = await approvedGenericFiles(ports, input.candidateId, pkg);
  if (!files.ok) return files;
  const { resume, coverLetter } = files.value;

  // 3. The posting, now (NS-218).
  if (await ports.isPostingClosed(input.candidateId, pkg.applicationId)) {
    return err({ kind: "PostingClosed" });
  }

  // 4. No generic browser bound (the real driver is a later slice): held back, nothing claimed, so
  // the worker waits rather than claiming a submission it can't drive.
  if (ports.openGenericDriver === undefined) {
    span.setAttribute("northstar.apply.held_by", "kill_switch");
    return err({ kind: "HeldBack", by: "kill_switch", what: "adapter:generic", retryAt: null });
  }
  const openDriver = ports.openGenericDriver;

  // 4b. The account step's look before the claim (slice 3d-2a): a claim spends the approval's one
  // run, so another run's live start is `InProgress` and a paused switch or a used-up day is
  // `HeldBack`, with nothing claimed. Anything else is decided again after the claim.
  if (account !== null && accountSteps !== null) {
    const pre = await accountSteps.precheck(input.candidateId, account);
    span.setAttribute(
      "northstar.apply.account_precheck",
      typeof pre === "string" ? pre : pre.heldBack,
    );
    if (pre === "wait") return err({ kind: "InProgress" });
    if (pre !== "go") {
      return err({
        kind: "HeldBack",
        by: "kill_switch",
        what: ACCOUNT_CREATE_SUBSYSTEM,
        // A used-up day frees at the next UTC midnight; a pause waits for Paul.
        retryAt: pre.heldBack === "daily_limit" ? nextUtcDay(new Date()) : null,
      });
    }
  }

  // 5. The switches (auto_apply, adapter:generic) and this apply host's breaker.
  const dependency = genericDependency(host);
  const admitted = await admit(
    ports,
    input.candidateId,
    "generic",
    span,
    dependency,
    genericExtraSwitches(host),
    ruleSwitches,
  );
  if (!admitted.ok) return admitted;
  const probeToken = admitted.value;
  const report = async (outcome: CallOutcome) => {
    try {
      await ports.recordCallOutcome(input.candidateId, dependency, outcome, probeToken);
    } catch {
      span.setAttribute("northstar.apply.breaker_report_failed", true);
    }
  };

  // 6. Claim it once: the requisition is the job plus the apply URL's host and path.
  const claim = await ports.claimSubmission({
    candidateId: input.candidateId,
    applicationId: pkg.applicationId,
    decisionId: verified.value.decisionId,
    ats: "generic",
    postingId: target,
  });
  if (!claim.ok) return claim;
  const applicationId = ApplicationId.parse(pkg.applicationId);
  const { submission } = claim.value;
  const id = submission.submissionId;
  // The run's clock starts at the claim (item 6): the account steps and every page share one
  // budget, so the whole run stays below the activity's 10 minutes and the claim's lease.
  const deadline = Date.now() + GENERIC_RUN_BUDGET_MS;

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
      // Whose OK sent it (INB-007): a policy decision gets here only under the built-in
      // "Your profile only" rule (above), and is recorded as sent by a rule, as submit.ts does.
      submittedVia: verified.value.decidedBy === "policy" ? "auto" : "approved",
      ...(reasonCode === undefined ? {} : { reasonCode }),
    });
  const handOff = async (
    reason: NeedsHumanReason,
    from: ApplicationStatus | null,
    diagnostic: Diagnostic | null = null,
    // `account`: an account step stopped before the form opened, so nothing was sent and Paul's
    // "I'm done" may send the application back to be prepared (ADR-0039 item 7).
    stage: "form" | "account" = "form",
    // A later page's required fields with no approved value (NS-162), on `unmapped_required` only.
    missing?: readonly string[],
    // What the job site answered the press (NS-562): kept on the stop event for the page only.
    siteAnswer: SiteAnswer | null = null,
  ) => {
    const skipForCaptcha =
      reason === "captcha" &&
      !(stage === "form" && (host === ASHBY_APPLY_HOST || hostedFormHost(host)));
    const recorded = await ports.recordNeedsHuman(
      input.candidateId,
      id,
      reason,
      skipForCaptcha ? undefined : pkg.applyUrl,
      missing,
      stage,
      skipForCaptcha ? false : undefined,
      siteAnswer,
    );
    if (!recorded.ok) throw new ApplyInvariantError(`needs_human: ${recorded.error.kind}`);
    if (from !== null) {
      const target = skipForCaptcha ? "withdrawn" : "needs_human";
      const moved = await move(from, target, skipForCaptcha ? "captcha_skipped" : undefined);
      if (!moved.ok)
        throw new ApplyInvariantError(`move ${from} to ${target}: ${moved.error.kind}`);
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
    if (!claim.value.stale) return err({ kind: "InProgress" });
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

  // 7. Only an application awaiting approval may go out.
  const started = await move("awaiting_approval", "submitting");
  if (!started.ok) return handOff("status_conflict", null);

  const recordConfirmation = async (driven: {
    html: string;
    screenshotPng: Uint8Array;
    fieldValues: Record<string, string>;
  }) => {
    // Proof, then the status, as the deterministic path keeps them. Only this run holds a live
    // claim, so the ledger refusing here means the invariant broke.
    const recorded = await keepProof(
      ports,
      input.candidateId,
      id,
      {
        confirmationHtml: driven.html,
        screenshotPng: driven.screenshotPng,
        fieldValues: driven.fieldValues,
        resumeSha256: pkg.resume.sha256,
      },
      span,
    );
    if (!recorded.ok) throw new ApplyInvariantError(`submitted: ${recorded.error.kind}`);
    const moved = await move("submitting", "submitted");
    if (!moved.ok)
      throw new ApplyInvariantError(`move submitting to submitted: ${moved.error.kind}`);
    return ok({
      outcome: "submitted" as const,
      submissionId: id,
      proofId: recorded.value.proof.proofId,
      replayed: false,
    });
  };

  // 8. The browser: one session on the apply host alone, closed whatever happens.
  const driver = openDriver(host, applicationId);

  // 8a'. An Oracle package's own run (NS-391 slice 3d): the emailed-code sign-in, the sections from
  // the approved values only, then Submit once. Its email step's Next acts on the employer's site,
  // so the run counts toward the daily cap and the gap from here (NS-389); a record that fails
  // presses nothing. Only the posting's confirmed receipt can finish the submission.
  if (oracle !== null && oracleSteps !== null) {
    try {
      await pressRecorder(ports, input.candidateId, id, "account")();
    } catch (error) {
      span.setAttribute(
        "northstar.apply.press_error",
        error instanceof Error ? error.name : "UnknownError",
      );
      await closeQuietly(driver);
      return handOff("driver_error", "submitting");
    }
    const driven = await driveOracle({
      ports: oracleSteps,
      beforeSubmit: pressRecorder(ports, input.candidateId, id),
      driver,
      pkg,
      oracle,
      candidateId: input.candidateId,
      deadline,
      span,
    });
    span.setAttribute("northstar.apply.oracle_pressed", driven.pressed);
    await closeQuietly(driver);
    if (driven.ats !== "unknown") await report(driven.ats);
    if ("receipt" in driven)
      return recordConfirmation({
        html: `<h1>${driven.receipt}</h1>`,
        screenshotPng: driven.screenshotPng,
        fieldValues: { "primary-email": pkg.contact.email },
      });
    return handOff(driven.reason, "submitting", driven.diagnostic, "form", driven.missing);
  }

  // 8a. The account steps first (ADR-0039 item 3), under this run's claim, on the same session so
  // the form is reached signed in. Anything but `ready` hands off before the form is opened, so
  // nothing was sent.
  if (account !== null && accountSteps !== null) {
    // The account pages press on the employer's site too (sign up, sign in), so the run counts
    // toward the daily cap and the gap from here (NS-389): recorded before the first press, and a
    // record that fails presses nothing.
    try {
      await pressRecorder(ports, input.candidateId, id)();
    } catch (error) {
      span.setAttribute(
        "northstar.apply.press_error",
        error instanceof Error ? error.name : "UnknownError",
      );
      await closeQuietly(driver);
      return handOff("account", "submitting", null, "account");
    }
    const stopped = await accountStop(
      accountSteps.run,
      {
        candidateId: input.candidateId,
        claimId: id,
        account,
        applyUrl: pkg.applyUrl,
        driver,
      },
      span,
    );
    if (stopped !== null) {
      await closeQuietly(driver);
      return handOff(stopped, "submitting", null, "account");
    }
  }

  const mapLaterPage = ports.mapLaterPage;
  const driven = await driveGeneric(
    driver,
    host,
    deadline,
    pkg,
    { resume, coverLetter },
    stepReporter(ports.onStep),
    pressRecorder(ports, input.candidateId, id),
    mapLaterPage === undefined
      ? null
      : (page, used) =>
          mapLaterPage({
            candidateId: input.candidateId,
            applicationId: pkg.applicationId,
            page,
            values: pkg.laterPageValues,
            used,
            contact: pkg.contact,
            resume: {
              fileName: resumeFileName(
                pkg.contact,
                pkg.resume.fileName.endsWith(".docx") ? "docx" : "pdf",
              ),
              sha256: pkg.resume.sha256,
            },
          }),
  );
  span.setAttribute("northstar.apply.pages", driven.pages);
  if (driven.ats !== "unknown") await report(driven.ats);
  if (driven.kind === "handoff") {
    return handOff(
      driven.reason,
      "submitting",
      driven.diagnostic,
      "form",
      driven.missing,
      driven.siteAnswer ?? null,
    );
  }
  // Only a fill-only run's press throws FillOnlyStop (NS-459); this press records and clicks.
  if (driven.kind === "filled") throw new ApplyInvariantError("a submission stopped as fill-only");
  span.setAttribute("northstar.apply.proof", driven.proof);
  return recordConfirmation(driven);
}

// The exact apply host (item 7), its requisition target and Oracle tenant, and a form that posts to
// that host: Paul approved values for that site and no other. Old approvals can predate the
// routing rules, so the general filler never opens a by-hand site, a Greenhouse board or an Oracle
// vanity domain, and only the canonical posting may start Oracle's email and signature flow.
// Shared by the submission and fill-only paths (NS-459), so both refuse the same packages.
export function genericTarget(
  pkg: GenericApplicationPackage,
): Result<
  { host: string; target: string; tenant: ReturnType<typeof oracleTenantOf> },
  { kind: "HostNotAllowed" } | { kind: "PostingMismatch" }
> {
  const host = genericHost(pkg.applyUrl);
  const target = genericRequisitionTarget(pkg.applyUrl);
  if (host === null || target === null || pkg.firstPage.page.actionHost !== host) {
    return err({ kind: "HostNotAllowed" });
  }
  const tenant = oracleTenantOf(pkg.applyUrl);
  if (
    byHandHost(host) ||
    isBrandedGreenhouseSource(pkg.applyUrl) ||
    greenhouse.hosts.includes(host.replace(/\.+$/, "")) ||
    (isOracleCareersHost(host) && !tenant)
  )
    return err({ kind: "HostNotAllowed" });
  if (
    pkg.oracle &&
    (tenant?.tenantKey !== pkg.oracle.tenantKey || oraclePostingUrl(pkg.applyUrl) !== pkg.applyUrl)
  )
    return err({ kind: "PostingMismatch" });
  return ok({ host, target, tenant });
}

// The resume Paul approved, by hash, and the cover letter (NS-390) when the package names one.
// Their names on the form are made from his name, never the package's string.
export async function approvedGenericFiles(
  ports: Pick<ApplyPorts, "readFile" | "resumeLayoutCurrent">,
  candidateId: CandidateId,
  pkg: GenericApplicationPackage,
): Promise<
  Result<
    { resume: Uint8Array; coverLetter: Uint8Array | null },
    { kind: "FileChanged"; file: "resume" | "coverLetter" }
  >
> {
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
  if (pkg.coverLetter !== undefined) {
    coverLetter = await ports.readFile(pkg.coverLetter.sha256);
    if (coverLetter === null || sha256(coverLetter) !== pkg.coverLetter.sha256) {
      return err({ kind: "FileChanged", file: "coverLetter" });
    }
  }
  return ok({ resume, coverLetter });
}

type DrivenGeneric =
  | ({ kind: "handoff" } & HandedOff)
  // A fill-only run's ending (NS-459): page 1's values typed and read back, nothing pressed.
  | { kind: "filled"; ats: CallOutcome; pages: 0; filled: Filled }
  // The site's own confirmation page (NS-401 slice 3): its HTML and picture, and what was typed
  // and uploaded by locator, for the proof.
  | {
      kind: "confirmed";
      ats: CallOutcome;
      pages: number;
      html: string;
      screenshotPng: Uint8Array;
      fieldValues: Record<string, string>;
      // The signal that proved it (NS-549, ADR-0088), for the submission's span.
      proof: ProofKind;
    };

type HandedOff = {
  reason: NeedsHumanReason;
  ats: CallOutcome | "unknown";
  diagnostic: Diagnostic;
  // Pages whose button was pressed.
  pages: number;
  // A later page's required fields with no approved value (their locators), on that stop only.
  missing?: string[];
  // A driver error's cause (`causeOf`), for a fill-only run's report only (NS-459).
  cause?: string;
  // What the job site answered the last press (NS-562, ADR-0094): beside the trace, never read
  // by the verdict, the handoff's reason or anything that decides.
  siteAnswer?: SiteAnswer;
};

// A later page mapped from the approved list (ADR-0034 item 6): the fields to fill, each exactly an
// approved value, and the required fields left without one.
type MapLaterFields = GenericApplicationPackage["firstPage"]["fields"];
type MapLater = (
  page: GenericFormPage,
  used: ReadonlyMap<string, number>,
) => Promise<{ fields: MapLaterFields; missing: string[] }>;

// The whole run's time (item 6): below the activity's 10 minutes and the 15-minute claim lease, so
// the stale sweep never closes a claim whose browser is still pressing. Each step gets what is left.
export const GENERIC_RUN_BUDGET_MS = 8 * 60_000;
// Thrown when the run's time is spent: nothing more is pressed. Not the ATS's fault, so it never
// counts against the host's breaker.
class RunBudgetSpent extends Error {}
// Thrown when the mapper's answer breaks the list's rules: nothing is pressed.
class LaterMapRefused extends Error {}
// Thrown when the later-page mapper (our own storage) is too slow: never the ATS's fault either.
class MapperTimedOut extends Error {}

// The mapper's answer checked again here, where the press happens (ADR-0002, item 6): every field
// a key on the approved list with exactly its approved value, no key twice on a page, no key past
// its maxUses, and the map itself sound for the page (`mapProblems`). A mapper bug, or a later
// binding, can never type a value Paul didn't approve.
function laterMapProblem(
  page: GenericFormPage,
  fields: MapLaterFields,
  values: GenericApplicationPackage["laterPageValues"],
  used: ReadonlyMap<string, number>,
): string | null {
  if (mapProblems(page, fields).length > 0) return "map";
  const approved = new Map(values.map((v) => [valueKeyId(v.key), v]));
  const onPage = new Set<string>();
  for (const f of fields) {
    const id = valueKeyId(f.key);
    const listed = approved.get(id);
    if (listed === undefined) return "unlisted";
    if (f.value !== listed.value) return "value";
    if (onPage.has(id)) return "twice";
    onPage.add(id);
    if ((used.get(id) ?? 0) >= listed.maxUses) return "max_uses";
  }
  return null;
}

// The name a mapped file field was given, for the proof: made from Paul's name, as uploaded
// (ADR-0049 item 4).
function fileNameOf(
  key: { file: "resume" | "cover_letter" },
  pkg: GenericApplicationPackage,
): string {
  return key.file === "cover_letter"
    ? coverLetterFileName(pkg.contact)
    : resumeFileName(pkg.contact, pkg.resume.fileName.endsWith(".docx") ? "docx" : "pdf");
}

// Opens the apply URL, checks the form is the one Paul approved (its field list's hash, item 5),
// fills exactly the approved map and presses submit once. Then each later page (item 6, NS-162) is
// filled only from the approved later-page list, by `mapLater`, and pressed once, up to
// MAX_GENERIC_PAGES pages in all. Every ending is a handoff: a challenge is its own; a later page
// with a required field the list can't fill is `unmapped_required`; anything else after a press is
// `no_confirmation`, except Ashby's own confirmation or a strict generic receipt.
// The driver's code for the site's answer (NS-562), or nothing: a driver that can't say gives none.
async function answerOf(driver: GenericFormDriver): Promise<{ siteAnswer?: SiteAnswer }> {
  const answer = await (driver.siteAnswer?.() ?? Promise.resolve(null)).catch(() => null);
  return answer === null ? {} : { siteAnswer: answer };
}

export async function driveGeneric(
  driver: GenericFormDriver,
  host: string,
  deadline: number,
  pkg: GenericApplicationPackage,
  // The approved files' bytes, checked by hash before the claim.
  files: { resume: Uint8Array; coverLetter: Uint8Array | null },
  step: (s: ApplyStep) => void,
  press: () => Promise<void>,
  mapLater: MapLater | null,
): Promise<DrivenGeneric> {
  // The steps reached and how each ended (NS-358): fixed codes only, never a value or page text.
  const trace = traceRecorder();
  let pages = 0;
  // Each handoff's screenshot is taken before the browser closes (finally, below).
  const handoff = async (
    reason: NeedsHumanReason,
    outcome: DiagnosticOutcome,
    missing?: string[],
  ): Promise<DrivenGeneric> => {
    trace.end(outcome);
    return {
      kind: "handoff",
      reason,
      ats: OK,
      diagnostic: {
        trace: trace.read(reason),
        screenshotPng: reason === "captcha" ? null : await lastScreenshot(driver),
      },
      pages,
      ...(missing === undefined ? {} : { missing }),
      ...(await answerOf(driver)),
    };
  };
  // One clock for the whole run (from the claim): each step gets what is left, never more than its
  // own limit. `cut` says the last step's limit was the budget's, not its own: a timeout there is
  // the run's time spent, never the ATS's.
  let cut = false;
  const budget = (limit: number): number => {
    const left = deadline - Date.now();
    if (left <= 0) throw new RunBudgetSpent();
    cut = left < limit;
    return Math.min(limit, left);
  };
  // Field-list hashes of every page pressed so far (page 1's included): a page shown again after
  // its press is never pressed twice.
  const pressed = new Set<string>([pageHash(pkg.firstPage.page)]);
  const firstLocators = new Set(pkg.firstPage.page.fields.map((f) => f.locator));
  const toFills = (page: GenericFormPage, fields: MapLaterFields) => {
    const fills: GenericFill[] = [];
    const uploads: GenericUpload[] = [];
    const kinds = new Map(page.fields.map((f) => [f.locator, f.kind]));
    for (const mapped of fields) {
      const kind = kinds.get(mapped.locator);
      if (kind === undefined) return null;
      if (mapped.key.source === "file") {
        // Only page 1 names the cover letter (the package's own rule); a later page never does.
        if (mapped.key.file === "cover_letter") {
          if (files.coverLetter === null) return null;
          uploads.push({
            locator: mapped.locator,
            fileName: coverLetterFileName(pkg.contact),
            bytes: files.coverLetter,
          });
        } else {
          uploads.push({
            locator: mapped.locator,
            fileName: resumeFileName(
              pkg.contact,
              pkg.resume.fileName.endsWith(".docx") ? "docx" : "pdf",
            ),
            bytes: files.resume,
          });
        }
      } else {
        fills.push({
          locator: mapped.locator,
          kind,
          value: mapped.value,
          optionIndex: mapped.optionIndex,
          ...(mapped.optionIndexes === undefined ? {} : { optionIndexes: mapped.optionIndexes }),
        });
      }
    }
    return { fills, uploads };
  };
  try {
    step("open");
    trace.start("open");
    const page = await within(budget(openTimeoutFor(pkg.applyUrl)), driver.open(pkg.applyUrl));
    if (page.kind === "challenge") return await handoff(page.challenge, "challenge");
    // The page the form is on must pass the same host rule as the apply URL (https, the default
    // port, no credentials) and be on that host.
    if (
      page.kind !== "form" ||
      genericHost(page.url) !== host ||
      !hostedFormMatches(pkg.applyUrl, page.url)
    ) {
      return await handoff("form_changed", "changed");
    }
    let firstFields: MapLaterFields = pkg.firstPage.fields;
    if (pkg.account && pkg.firstPage.page.fields.length === 0) {
      // Only the account was visible before approval. Validate the first real
      // page with the same approved-list and required-field rules as later pages.
      if (
        !mapLater ||
        (page.url !== pkg.applyUrl && !sameWorkdayJob(pkg.applyUrl, page.url)) ||
        page.page.actionHost !== host ||
        page.page.method !== "post"
      )
        return await handoff("form_changed", "changed");
      const mapped = await within(budget(OPEN_TIMEOUT_MS), mapLater(page.page, new Map()));
      if (mapped.missing.length)
        return await handoff("unmapped_required", "changed", mapped.missing);
      if (
        !mapped.fields.length ||
        laterMapProblem(page.page, mapped.fields, pkg.laterPageValues, new Map()) !== null
      )
        return await handoff("form_changed", "changed");
      firstFields = mapped.fields;
      pressed.add(pageHash(page.page));
      for (const field of page.page.fields) firstLocators.add(field.locator);
    } else if (!sameFieldList(page.page, pkg.firstPage.page, pkg.firstPage.fields, host)) {
      return await handoff("form_changed", "changed");
    }
    trace.end("done");
    trace.start("fill");
    const first = toFills(page.page, firstFields);
    if (first === null) return await handoff("form_changed", "changed");
    trace.end("done");
    step("submit");
    trace.start("submit");
    // Recorded before the click and never cleared (NS-389): a crash mid-press still counts. The
    // budget is asked first, so a spent run records no press it won't make.
    const firstLimit = budget(SUBMIT_TIMEOUT_MS);
    let after = await within(firstLimit, driver.fillAndSubmit(first.fills, first.uploads, press));
    pages = 1;
    // Each key's fields filled so far, by valueKeyId, page 1's included: item 6 limits a key per
    // application, not per later page (NS-162 slice 2).
    const used = new Map<string, number>();
    for (const f of firstFields) {
      const id = valueKeyId(f.key);
      used.set(id, (used.get(id) ?? 0) + 1);
    }
    for (;;) {
      if (after.kind === "challenge") return await handoff(after.challenge, "challenge");
      // Ashby confirms in place (NS-401 slice 3): its approved page, its form gone, its words shown.
      // (The kind and `shown` are checked again only so the type narrows; the rule already did.)
      // The one verdict (NS-549, ADR-0088): the site's own receipt, seen, proves the send; the
      // network never does (its signal is on the span only, set by the driver).
      const dom =
        (isAshbyConfirmation(pkg.applyUrl, after) || isGenericConfirmation(pkg.applyUrl, after)) &&
        after.kind === "page" &&
        after.shown
          ? "confirmed"
          : "none";
      const proof = verdictFor({ dom, mail: false, network: "unknown" });
      if (proof.verdict === "submitted" && after.kind === "page" && after.shown) {
        trace.end("done");
        const fieldValues: Record<string, string> = {};
        for (const f of firstFields) {
          fieldValues[f.locator] = f.key.source === "file" ? fileNameOf(f.key, pkg) : f.value;
        }
        return {
          kind: "confirmed",
          ats: OK,
          pages,
          html: after.shown.html,
          screenshotPng: (await lastScreenshot(driver)) ?? new Uint8Array(),
          fieldValues,
          proof: proof.by,
        };
      }
      // Not a form, a page already pressed shown again (a refused submit), page 1 again with a
      // field more or less (any of its controls back), the page limit, or no list to fill a later
      // page from: Paul checks what the page says.
      if (
        after.kind !== "form" ||
        genericHost(after.url) !== host ||
        !hostedFormMatches(pkg.applyUrl, after.url) ||
        (pkg.account && after.url !== pkg.applyUrl && !sameWorkdayJob(pkg.applyUrl, after.url)) ||
        // A later form must post to the apply host too (ADR-0034 item 7), as page 1 must.
        after.page.actionHost !== host ||
        pressed.has(pageHash(after.page)) ||
        after.page.fields.some((f) => firstLocators.has(f.locator)) ||
        pages >= MAX_GENERIC_PAGES ||
        mapLater === null ||
        pkg.laterPageValues.length === 0
      ) {
        // A visible invalid control explains what to inspect; it does not prove that the
        // employer received nothing. Preserve the press and handoff, never click again.
        if (
          host === "jobs.ashbyhq.com" &&
          after.kind === "page" &&
          genericHost(after.url) === host
        ) {
          const invalid = after.shown?.formGone === false && after.shown.visibleInvalid === true;
          return await handoff("no_confirmation", invalid ? "validation_failed" : "unconfirmed");
        }
        const formRemained =
          after.kind === "form" || (after.kind === "page" && after.shown?.formGone === false);
        return await handoff("no_confirmation", formRemained ? "changed" : "failed");
      }
      trace.end("done");
      trace.start("fill");
      const laterPage = after.page;
      const mapped = await within(budget(OPEN_TIMEOUT_MS), mapLater(laterPage, used)).catch(
        (error: unknown) => {
          throw error instanceof StepTimeout ? new MapperTimedOut() : error;
        },
      );
      if (mapped.missing.length > 0) {
        return await handoff("unmapped_required", "changed", mapped.missing);
      }
      // A page that asks nothing from the list (a newsletter box on a thank-you page) is never
      // pressed: nothing Paul approved goes there.
      const next = mapped.fields.length === 0 ? null : toFills(laterPage, mapped.fields);
      if (next === null) return await handoff("no_confirmation", "done");
      // Anything the list doesn't allow is our own bug: nothing is typed or pressed.
      if (laterMapProblem(laterPage, mapped.fields, pkg.laterPageValues, used) !== null) {
        throw new LaterMapRefused();
      }
      trace.end("done");
      for (const f of mapped.fields) {
        const id = valueKeyId(f.key);
        used.set(id, (used.get(id) ?? 0) + 1);
      }
      step("submit");
      trace.start("submit");
      const limit = budget(SUBMIT_TIMEOUT_MS);
      pressed.add(pageHash(laterPage));
      after = await within(limit, driver.fillAndSubmit(next.fills, next.uploads, press));
      pages += 1;
    }
  } catch (error) {
    // A fill-only run's press (NS-459): page 1's values are in and nothing was pressed. Only page
    // 1's press can throw it, since no later page is reached without that press.
    if (error instanceof FillOnlyStop && pages === 0) {
      trace.end("done");
      return {
        kind: "filled",
        ats: OK,
        pages: 0,
        filled: { steps: trace.steps(), screenshotPng: await lastScreenshot(driver) },
      };
    }
    const stepTimedOut =
      error instanceof StepTimeout || (error instanceof Error && error.name === "TimeoutError");
    // A timeout the budget set, a spent run or a slow mapper is ours, never the ATS's.
    const spent =
      error instanceof RunBudgetSpent || error instanceof MapperTimedOut || (stepTimedOut && cut);
    const timedOut = !spent && stepTimedOut;
    trace.end(timedOut || spent ? "timed_out" : "failed");
    return {
      kind: "handoff",
      reason: "driver_error",
      cause: causeOf(error),
      ats: timedOut ? { ok: false, error: "Timeout" } : "unknown",
      diagnostic: {
        trace: trace.read("driver_error"),
        // No picture after a timeout or a spent budget: a step may still be running in the
        // browser, and only closing it at once (finally, below) cuts that off before it can press.
        screenshotPng: timedOut || spent ? null : await lastScreenshot(driver),
      },
      pages,
    };
  } finally {
    step("close");
    await closeQuietly(driver);
  }
}

// The longest the account steps may take: sign-up or sign-in, one reset and the email check.
// Inside the submission activity's 10 minutes, with room left for the form (SUBMIT_TIMEOUT_MS).
export const ACCOUNT_STEPS_TIMEOUT_MS = 4 * 60_000;

// The account steps' answer as the handoff's reason, or null to go on to the form. A challenge
// keeps its own reason and a verification email is `mfa` (NS-411). Every other stop, a wait or
// hold that came after the claim (a race the precheck lost), and a thrown step are `account`.
// Only the error's class is kept (a port's error is already scrubbed, but a site's may quote a
// page).
async function accountStop(
  run: NonNullable<ApplyPorts["accountSteps"]>["run"],
  input: Parameters<NonNullable<ApplyPorts["accountSteps"]>["run"]>[0],
  span: Span,
): Promise<NeedsHumanReason | null> {
  try {
    // A hung account page must not outlast the activity (RES-005): past the limit the step is
    // given up as `account`, and the caller closes the browser at once, which stops it there.
    const outcome = await within(ACCOUNT_STEPS_TIMEOUT_MS, run(input));
    span.setAttribute("northstar.apply.account_outcome", outcome.kind);
    if (outcome.kind === "ready") return null;
    if (outcome.kind === "needs_human") {
      span.setAttribute("northstar.apply.account_reason", outcome.reason);
      const r = outcome.reason;
      if (r === "captcha" || r === "mfa" || r === "login") return r;
      // The site's verification email (a code or a link) that never came or couldn't be read
      // (NS-411): Paul's next step is in his inbox, so it reads as the code step, not a sign-up.
      if (r === "verify_email") return "mfa";
    }
    return "account";
  } catch (error) {
    span.setAttribute(
      "northstar.apply.account_error",
      error instanceof Error ? error.name : "UnknownError",
    );
    return "account";
  }
}

// A page's field-list hash, or a value no hash equals when it doesn't parse.
function pageHash(page: GenericFormPage): string {
  try {
    return fieldListSha256(page);
  } catch {
    return "unhashable";
  }
}

// The page the driver read hashes like the approved first page; a page that doesn't parse is a
// changed form, never an error.
const ASHBY_RECORDING_CONSENT_LOCATOR =
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}__systemfield_recording_consent$/i;

function sameFieldList(
  read: GenericFormPage,
  approved: GenericFormPage,
  mapped: MapLaterFields,
  host: string,
): boolean {
  try {
    const approvedHash = fieldListSha256(approved);
    if (fieldListSha256(read) === approvedHash) return true;
    if (host !== ASHBY_APPLY_HOST || read.actionHost !== ASHBY_APPLY_HOST) return false;

    // Ashby prefixes this consent control with a new form-render UUID. Compare everything
    // except that prefix when the approved package has no answer mapped to the control.
    const fields = read.fields.map((field, index) => {
      const prior = approved.fields[index];
      if (
        prior?.kind === "radio_group" &&
        !prior.required &&
        ASHBY_RECORDING_CONSENT_LOCATOR.test(prior.locator) &&
        ASHBY_RECORDING_CONSENT_LOCATOR.test(field.locator) &&
        !mapped.some(
          (answer) => answer.locator === prior.locator || answer.locator === field.locator,
        )
      ) {
        return { ...field, locator: prior.locator };
      }
      return field;
    });
    return fieldListSha256({ ...read, fields }) === approvedHash;
  } catch {
    return false;
  }
}
