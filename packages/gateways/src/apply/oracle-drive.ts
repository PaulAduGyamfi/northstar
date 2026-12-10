import type {
  CandidateId,
  GenericApplicationPackage,
  NeedsHumanReason,
  OraclePart,
} from "@northstar/domain";
import { oracleTenantOf } from "@northstar/domain";
import type { Span } from "@opentelemetry/api";
import { type OracleStopReason, runOracleSignIn } from "./accounts/oracle-run.js";
import { fillOracleSections } from "./accounts/oracle-sections.js";
import type { GenericFormDriver } from "./generic-driver.js";
import type { ApplyPorts } from "./ports.js";

// An Oracle Recruiting Cloud package's run (NS-391 slice 3d), after the gateway's own checks, its
// claim and the press record: the emailed-code sign-in (3b), the sections filled from the approved
// package only (3c), then Submit pressed once. Every ending is a handoff for Paul, as for every
// general filler package: no confirmation page is recognized yet, so even a pressed Submit is
// `no_confirmation`, and he checks the site. Nothing here sees a value but through the approved
// package, and no error past it carries one (each step rethrows its class only).

export type OracleDriven = {
  reason: NeedsHumanReason;
  // The required fields nothing approved fills, by locator, on `unmapped_required` only.
  missing?: string[];
  // Whether Submit was pressed: then the form may have gone out.
  pressed: boolean;
};

// A sign-in stop as the handoff's reason: a challenge is its own; any other is the site's account
// step (nothing of the application was sent).
function signInReason(reason: OracleStopReason): NeedsHumanReason {
  return reason === "captcha" || reason === "login" || reason === "mfa" ? reason : "account";
}

export async function driveOracle(input: {
  ports: NonNullable<ApplyPorts["oracleSteps"]>;
  driver: GenericFormDriver;
  pkg: GenericApplicationPackage;
  oracle: OraclePart;
  candidateId: CandidateId;
  span: Span;
}): Promise<OracleDriven> {
  const { ports, driver, pkg, oracle, candidateId, span } = input;
  const stopped = (reason: NeedsHumanReason, missing?: string[]): OracleDriven => {
    span.setAttribute("northstar.apply.oracle_stop", reason);
    return { reason, pressed: false, ...(missing === undefined ? {} : { missing }) };
  };
  // The apply URL's own tenant must be the package's (the Gate made the part from it).
  const tenant = oracleTenantOf(pkg.applyUrl);
  if (tenant === null || tenant.tenantKey !== oracle.tenantKey) return stopped("form_changed");
  if (driver.oracleSite === undefined) return stopped("driver_error");
  // Set right before Submit is asked for: an error after it may have pressed.
  let submitting = false;
  try {
    const site = await driver.oracleSite({ applyUrl: pkg.applyUrl, tenantKey: oracle.tenantKey });
    const signInPorts = await ports.signIn({
      candidateId,
      applicationId: pkg.applicationId,
      tenantKey: oracle.tenantKey,
      siteUrl: tenant.siteUrl,
      email: pkg.contact.email,
    });
    const signedIn = await runOracleSignIn(
      { ...signInPorts, site },
      {
        candidateId,
        email: pkg.contact.email,
        tenantLabel: oracle.tenantKey.slice("oracle:".length),
      },
    );
    if (signedIn.kind === "needs_human") return stopped(signInReason(signedIn.reason));

    const keyForQuestion = await ports.keyForQuestion({
      candidateId,
      applicationId: pkg.applicationId,
    });
    const filled = await fillOracleSections(
      site,
      { values: pkg.laterPageValues, signature: oracle.signature },
      keyForQuestion,
    );
    span.setAttribute("northstar.apply.oracle_sections", filled.kind);
    if (filled.kind === "unmapped_required") return stopped("unmapped_required", filled.missing);
    if (filled.kind === "challenge") return stopped(filled.challenge);
    // Something the site kept that Paul never approved, or a page the recording doesn't show.
    if (filled.kind !== "ready_to_submit") return stopped("form_changed");

    submitting = true;
    const pressed = await site.submit(filled.actions);
    if (!pressed.ok) {
      // Read before the press: nothing was pressed.
      return stopped("challenge" in pressed ? pressed.challenge : "form_changed");
    }
    // Pressed once: whatever the site shows next, Paul checks it (no confirmation is recognized).
    span.setAttribute("northstar.apply.oracle_submit", pressed.value);
    return { reason: "no_confirmation", pressed: true };
  } catch (error) {
    // The class only: every Oracle step already rethrows that way, and a driver refusal names
    // only its own fixed words.
    span.setAttribute(
      "northstar.apply.oracle_error",
      error instanceof Error ? error.name : "UnknownError",
    );
    return { ...stopped("driver_error"), pressed: submitting };
  }
}
