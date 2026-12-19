import type {
  CallOutcome,
  CandidateId,
  DiagnosticOutcome,
  GenericApplicationPackage,
  NeedsHumanReason,
  OraclePart,
} from "@northstar/domain";
import { oracleTenantOf, traceRecorder, verdictFor } from "@northstar/domain";
import type { Span } from "@opentelemetry/api";
import { offerVerification } from "../verification.js";
import { OracleStepFailed, type OracleStopReason, runOracleSignIn } from "./accounts/oracle-run.js";
import { fillOracleSections } from "./accounts/oracle-sections.js";
import type { VerificationPort, WaitResult } from "./accounts/verification.js";
import { ORACLE_PIN_LENGTH } from "./browser/oracle-collect.js";
import { type Diagnostic, lastScreenshot } from "./diagnostic.js";
import type { GenericFormDriver } from "./generic-driver.js";
import type { ApplyPorts } from "./ports.js";
import { OK } from "./steps.js";

// An Oracle Recruiting Cloud package's run (NS-391 slice 3d), after the gateway's own checks, its
// claim and the press record: the emailed-code sign-in (3b), the sections filled from the approved
// package only (3c), then Submit pressed once. A press without a recognized receipt
// remains `no_confirmation`. Nothing here sees a value but through the approved
// package, and no error past it carries one (each step rethrows its class only).
//
// It keeps to the run's budget (`deadline`, set at the claim): no step starts once it is spent, so
// nothing is typed or pressed after the stale sweep could close the claim.

export type OracleDriven =
  | { receipt: string; pressed: true; ats: CallOutcome | "unknown"; screenshotPng: Uint8Array }
  | {
      reason: NeedsHumanReason;
      // The required fields nothing approved fills, by locator, on `unmapped_required` only.
      missing?: string[];
      // Whether Submit may have been pressed: then the form may have gone out.
      pressed: boolean;
      // What the site's answers say about its breaker: a page it served is it working, one of its own
      // timeouts a failure; anything else (our budget, a refused view) says nothing.
      ats: CallOutcome | "unknown";
      diagnostic: Diagnostic;
    };

// A sign-in stop as the handoff's reason: a challenge is its own; any other is the site's account
// step (nothing of the application was sent).
function signInReason(reason: OracleStopReason): NeedsHumanReason {
  return reason === "captcha" || reason === "login" || reason === "mfa" ? reason : "account";
}

// Thrown when the run's budget is spent before a step: ours, never the site's.
class OracleBudgetSpent extends Error {}

// The verification wait kept to the run's time: one that would outlast it answers as reads
// unavailable, which the sign-in hands to Paul (`verify_email`), so no code is typed after the
// stale sweep could close the claim. The wait left behind ends with its own window: a code that
// comes late still closes it as verified (the feed may say so) but is never typed.
export function capped(port: VerificationPort, deadline: number): VerificationPort {
  return {
    open: (candidateId, request) => port.open(candidateId, request),
    wait: async (candidateId, windowId) => {
      const left = deadline - Date.now();
      const late: WaitResult = { status: "unavailable", windowId, reason: "held_back" };
      if (left <= 0) return late;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          port.wait(candidateId, windowId),
          new Promise<WaitResult>((resolve) => {
            timer = setTimeout(() => resolve(late), left);
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

// If there is no trusted employer domain, keep the same tab alive for a
// user-entered code. Do not widen Gmail matching or persist a code.
export async function oracleCodePrompt(
  candidateId: string,
  applicationId: string,
  deadline: number,
) {
  const expiresAt = Math.min(deadline, Date.now() + 120000);
  if (Date.now() >= expiresAt) return null;
  let resolve!: (value: string | null) => void;
  const pending = new Promise<string | null>((done) => {
    resolve = done;
  });
  let used = false;
  const close = await offerVerification(
    candidateId,
    { kind: "code", applicationId, expiresAt },
    async () =>
      used
        ? null
        : {
            digits: ORACLE_PIN_LENGTH,
            verify: async (code) => {
              if (
                used ||
                Date.now() >= expiresAt ||
                code.length !== ORACLE_PIN_LENGTH ||
                !/^\d+$/.test(code)
              )
                return false;
              used = true;
              resolve(code);
              return true;
            },
          },
  );
  const timer = setTimeout(() => resolve(null), Math.max(0, expiresAt - Date.now()));
  try {
    const code = await pending;
    return code && Date.now() < deadline ? { reveal: () => code } : null;
  } finally {
    clearTimeout(timer);
    close();
  }
}

export async function driveOracle(input: {
  ports: NonNullable<ApplyPorts["oracleSteps"]>;
  beforeSubmit: () => Promise<void>;
  driver: GenericFormDriver;
  pkg: GenericApplicationPackage;
  oracle: OraclePart;
  candidateId: CandidateId;
  // The run's end (ms since the epoch), from the gateway's claim.
  deadline: number;
  span: Span;
}): Promise<OracleDriven> {
  const { ports, driver, pkg, oracle, candidateId, deadline, span } = input;
  const timeLeft = () => Date.now() < deadline;
  const ensureTime = () => {
    if (!timeLeft()) throw new OracleBudgetSpent();
  };
  // The steps reached and how each ended (NS-358): fixed codes only. `open` is the site and its
  // sign-in, `fill` the sections, `submit` the one press.
  const trace = traceRecorder();
  let ats: CallOutcome | "unknown" = "unknown";
  const ending = async (
    reason: NeedsHumanReason,
    outcome: DiagnosticOutcome,
    extra: { missing?: string[]; pressed?: boolean; picture?: boolean } = {},
  ): Promise<OracleDriven> => {
    span.setAttribute("northstar.apply.oracle_stop", reason);
    trace.end(outcome);
    return {
      reason,
      pressed: extra.pressed ?? false,
      ats,
      diagnostic: {
        trace: trace.read(reason),
        // No picture after a timeout: a step may still be running, and closing at once cuts it off.
        screenshotPng: extra.picture === false ? null : await lastScreenshot(driver),
      },
      ...(extra.missing === undefined ? {} : { missing: extra.missing }),
    };
  };

  // The apply URL's own tenant must be the package's (the Gate made the part from it).
  const tenant = oracleTenantOf(pkg.applyUrl);
  if (tenant === null || tenant.tenantKey !== oracle.tenantKey) {
    return ending("form_changed", "changed");
  }
  if (driver.oracleSite === undefined) return ending("driver_error", "failed");
  // Set right before Submit is asked for: an error after it may have pressed.
  let submitting = false;
  try {
    ensureTime();
    trace.start("open");
    const site = await driver.oracleSite({ applyUrl: pkg.applyUrl, tenantKey: oracle.tenantKey });
    // The site served its page: it answered.
    ats = OK;
    const signInPorts = await ports.signIn({
      candidateId,
      applicationId: pkg.applicationId,
      tenantKey: oracle.tenantKey,
      siteUrl: tenant.siteUrl,
      email: pkg.contact.email,
    });
    ensureTime();
    const signedIn = await runOracleSignIn(
      { ...signInPorts, site, verification: capped(signInPorts.verification, deadline) },
      {
        candidateId,
        email: pkg.contact.email,
        tenantLabel: oracle.tenantKey.slice("oracle:".length),
        manualCode: () => oracleCodePrompt(candidateId, pkg.applicationId, deadline),
      },
    );
    if (signedIn.kind === "needs_human") {
      span.setAttribute("northstar.apply.oracle_sign_in_stop", signedIn.reason);
      const reason = signInReason(signedIn.reason);
      return ending(reason, reason === "account" ? "changed" : "challenge");
    }
    trace.end("done");

    ensureTime();
    trace.start("fill");
    const keyForQuestion = await ports.keyForQuestion({
      candidateId,
      applicationId: pkg.applicationId,
    });
    const filled = await fillOracleSections(
      site,
      { values: pkg.laterPageValues, signature: oracle.signature },
      keyForQuestion,
      timeLeft,
    );
    span.setAttribute("northstar.apply.oracle_sections", filled.kind);
    if (filled.kind === "out_of_time") throw new OracleBudgetSpent();
    if (filled.kind === "unmapped_required") {
      return ending("unmapped_required", "changed", { missing: filled.missing });
    }
    if (filled.kind === "challenge") return ending(filled.challenge, "challenge");
    // Something the site kept that Paul never approved, or a page the recording doesn't show.
    if (filled.kind !== "ready_to_submit") return ending("form_changed", "changed");
    trace.end("done");

    ensureTime();
    trace.start("submit");
    submitting = true;
    const pressed = await site.submit(filled.actions, input.beforeSubmit);
    if (!pressed.ok) {
      // `submit` answers not-ok only from its read before the press: nothing was pressed.
      return "challenge" in pressed
        ? ending(pressed.challenge, "challenge")
        : ending("form_changed", "changed");
    }
    // An unknown page after the press is never a reason to press again.
    if (pressed.value === "left" && site.receipt && timeLeft()) {
      const receipt = await site.receipt();
      // The one verdict (NS-549, ADR-0088): Oracle's own receipt, seen, proves the send.
      const proof = verdictFor({
        dom: receipt ? "confirmed" : "none",
        mail: false,
        network: "unknown",
      });
      if (receipt && proof.verdict === "submitted") {
        span.setAttribute("northstar.apply.proof", proof.by);
        trace.end("done");
        return {
          receipt,
          pressed: true,
          ats,
          screenshotPng: (await lastScreenshot(driver)) ?? new Uint8Array(),
        };
      }
    }
    span.setAttribute("northstar.apply.oracle_submit", pressed.value);
    return ending("no_confirmation", "done", { pressed: true });
  } catch (error) {
    const errorClass =
      error instanceof OracleStepFailed
        ? error.errorClass
        : error instanceof Error
          ? error.name
          : "UnknownError";
    // The class only: every Oracle step already rethrows that way, and a driver refusal names
    // only its own fixed words.
    span.setAttribute("northstar.apply.oracle_error", errorClass);
    const spent = error instanceof OracleBudgetSpent;
    const timedOut = !spent && errorClass === "TimeoutError";
    // The site's own timeout counts against its breaker; our spent budget never does.
    if (timedOut) ats = { ok: false, error: "Timeout" };
    else if (spent) ats = "unknown";
    // `pressed` means "may have pressed": any error after Submit was asked for counts.
    return ending("driver_error", timedOut || spent ? "timed_out" : "failed", {
      pressed: submitting,
      picture: !(timedOut || spent),
    });
  }
}
