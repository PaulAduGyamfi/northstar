import {
  type CandidateId,
  err,
  type InvalidPackage,
  type NeedsHumanReason,
  ok,
  parseGenericPackage,
  parsePackage,
  type Result,
} from "@northstar/domain";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import type { Diagnostic } from "./diagnostic.js";
import {
  approvedGenericFiles,
  driveGeneric,
  GENERIC_RUN_BUDGET_MS,
  genericTarget,
} from "./generic.js";
import type { ApplyPorts } from "./ports.js";
import { fillOnlyPress, stepReporter } from "./steps.js";
import {
  approvedFiles,
  deterministicTarget,
  drive,
  type FileChanged,
  type Filled,
  type HostNotAllowed,
  type PostingMismatch,
} from "./submit.js";

// Fill-only runs (NS-459): the normal path for a stored package, up to the final press and no
// further. The same host, posting and file checks as a submission, then the same `drive` /
// `driveGeneric`, handed a press that always throws (`fillOnlyPress`). Every driver calls it after
// every value is typed and read back and before its click, so the button is never pressed.
//
// Its ports are only the files and the browser: it can't verify or spend an approval, claim, record
// a press, move a status, open a handoff or report to a breaker. It acts on nothing a submission
// would, so it needs no approval. Typing into a page does let the page's own scripts see the values
// (autosave, analytics) and an upload control may send the file at once: Paul asked for every
// field to be filled, so a fill is not gated, only a send.

export type FillOnlyPorts = Pick<
  ApplyPorts,
  "readFile" | "openDriver" | "openGenericDriver" | "onStep" | "resumeLayoutCurrent"
>;

export type FillOnlyInput = { candidateId: CandidateId; package: unknown };

export type FillOnlyOutcome =
  // Every value is in and nothing was pressed.
  | { outcome: "filled"; filled: Filled }
  // Where a submission would have handed off, with the same reason code; nothing was pressed.
  | {
      outcome: "stopped";
      reason: NeedsHumanReason;
      diagnostic: Diagnostic;
      // The required fields the package didn't fill (their names), on `unmapped_required` only.
      missing?: string[];
      // A driver error's cause: our own DriverError's text, else the error's class.
      cause?: string;
    };

export type FillOnlyRefusal =
  | InvalidPackage
  | HostNotAllowed
  | PostingMismatch
  | FileChanged
  // An account step (a Workday sign-up or sign-in) acts on the employer's site: never opened.
  | { kind: "AccountStep" }
  // Oracle's email step's Next sends a real code email: never opened.
  | { kind: "OracleEmailStep" }
  // No general filler browser is bound on this machine.
  | { kind: "NoGenericBrowser" };

const tracer = () => trace.getTracer("@northstar/gateways");

export async function fillOnlyApplication(
  ports: FillOnlyPorts,
  input: FillOnlyInput,
): Promise<Result<FillOnlyOutcome, FillOnlyRefusal>> {
  return tracer().startActiveSpan("apply.fill_only", async (span) => {
    try {
      const result = await fill(ports, input);
      // The outcome code only, never a value.
      span.setAttribute(
        "northstar.apply.outcome",
        result.ok
          ? result.value.outcome === "filled"
            ? "filled"
            : result.value.reason
          : result.error.kind,
      );
      if (!result.ok) span.setStatus({ code: SpanStatusCode.ERROR, message: result.error.kind });
      return result;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: "GatewayError" });
      throw error;
    } finally {
      span.end();
    }
  });
}

async function fill(
  ports: FillOnlyPorts,
  input: FillOnlyInput,
): Promise<Result<FillOnlyOutcome, FillOnlyRefusal>> {
  const step = stepReporter(ports.onStep);
  if (isGeneric(input.package)) {
    const parsed = parseGenericPackage(input.package);
    if (!parsed.ok) return err({ kind: "InvalidPackage", fields: parsed.error.fields });
    const pkg = parsed.value;
    const targeted = genericTarget(pkg);
    if (!targeted.ok) return targeted;
    // Before any file is read or browser opened: these steps press on the employer's site.
    if (pkg.account !== undefined) return err({ kind: "AccountStep" });
    if (pkg.oracle !== undefined || targeted.value.tenant !== null) {
      return err({ kind: "OracleEmailStep" });
    }
    const files = await approvedGenericFiles(ports, input.candidateId, pkg);
    if (!files.ok) return files;
    if (ports.openGenericDriver === undefined) return err({ kind: "NoGenericBrowser" });
    const driven = await driveGeneric(
      ports.openGenericDriver(targeted.value.host, pkg.applicationId),
      targeted.value.host,
      Date.now() + GENERIC_RUN_BUDGET_MS,
      pkg,
      files.value,
      step,
      fillOnlyPress,
      // No later page is ever reached: page 1's press throws.
      null,
    );
    if (driven.kind === "filled") return ok({ outcome: "filled", filled: driven.filled });
    // A handoff, or (never, since the press throws) a confirmation: both read as stopped.
    if (driven.kind !== "handoff") return ok(stoppedUnexpectedly());
    return ok(stopped(driven));
  }

  const parsed = parsePackage(input.package);
  if (!parsed.ok) return parsed;
  const pkg = parsed.value;
  const targeted = deterministicTarget(pkg);
  if (!targeted.ok) return targeted;
  const files = await approvedFiles(ports, input.candidateId, pkg);
  if (!files.ok) return files;
  const { adapter } = targeted.value;
  const driven = await drive(
    ports.openDriver(adapter.hosts),
    adapter,
    pkg,
    files.value.resume,
    files.value.coverLetter,
    files.value.extraFiles,
    step,
    fillOnlyPress,
  );
  if (driven.kind === "filled") return ok({ outcome: "filled", filled: driven.filled });
  if (driven.kind !== "handoff") return ok(stoppedUnexpectedly());
  return ok(stopped(driven));
}

function stopped(driven: {
  reason: NeedsHumanReason;
  diagnostic: Diagnostic;
  missing?: string[];
  cause?: string;
}): FillOnlyOutcome {
  return {
    outcome: "stopped",
    reason: driven.reason,
    diagnostic: driven.diagnostic,
    ...(driven.missing === undefined ? {} : { missing: driven.missing }),
    ...(driven.cause === undefined ? {} : { cause: driven.cause }),
  };
}

// A confirmation can't follow a press that never happened: read as a driver error if it ever did.
function stoppedUnexpectedly(): FillOnlyOutcome {
  return {
    outcome: "stopped",
    reason: "driver_error",
    diagnostic: { trace: { reason: "driver_error", steps: [] }, screenshotPng: null },
    cause: "UnexpectedConfirmation",
  };
}

// Told apart by the package's own `ats` field, as `submitApplication` does.
function isGeneric(input: unknown): boolean {
  return typeof input === "object" && input !== null && "ats" in input && input.ats === "generic";
}
