import {
  byHandHost,
  type CallOutcome,
  type CandidateId,
  type GenericFormPage,
  genericHost,
  hostedFormMatches,
} from "@northstar/domain";
import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { DriverError } from "./browser/driver.js";
import { PostingRefused, PostingUnavailable } from "./browser/navigation.js";
import type { Challenge } from "./driver.js";
import { admit, genericDependency, genericExtraSwitches } from "./guard.js";
import type { ApplyPorts } from "./ports.js";
import { closeQuietly, OK, OPEN_TIMEOUT_MS, StepTimeout, within } from "./steps.js";

// The general filler's one read before approval (NS-316 slice 8b, ADR-0034 item 5,
// `prepareGenericForm`): open the apply page once in the checked browser, read its first form and
// close. It types, uploads and presses nothing, so no approval is asked: what Paul approves is
// built from this read. The visit opens an untrusted page, so it runs behind the same settings as
// a submission: the `auto_apply` and `adapter:generic` switches and the apply host's breaker, in
// the worker's apply-browser pool (only while sending is on).

export type GenericReadPorts = Pick<
  ApplyPorts,
  "openGenericDriver" | "isSubsystemOn" | "acquireCall" | "recordCallOutcome"
>;

export type GenericRead =
  // The page's first form and the host it ended on (the driver keeps the session on the apply host).
  | { kind: "form"; page: GenericFormPage }
  // Something only Paul's hands may get past (a CAPTCHA, a sign-in, a code).
  | { kind: "challenge"; portal?: "create" | "login"; challenge: Challenge }
  // A page with no form the filler can read.
  | { kind: "not_a_form" }
  // Not a URL the general filler may ever open (genericHost), or one the driver refused to open
  // (a prohibited site, a host that doesn't resolve to public addresses only): no retry fixes it.
  | { kind: "bad_url" }
  // No browser bound (no WORKER_CHROMIUM_PATH), or a switch is off: Paul's setting, so a visible
  // needs-you line, never a retry loop.
  | { kind: "off"; what: string }
  // The apply host's breaker is open, or the guard couldn't be read: retried later.
  | { kind: "held"; retryAt: Date | null };

const tracer = () => trace.getTracer("@northstar/gateways");

export function readGenericPage(
  ports: GenericReadPorts,
  input: { candidateId: CandidateId; applyUrl: string },
): Promise<GenericRead> {
  // The span holds the outcome and codes only: never the URL, host or anything the page says.
  return tracer().startActiveSpan("apply.generic_read", async (span) => {
    try {
      const read = await readOnce(ports, input, span);
      span.setAttribute("northstar.apply.read", read.kind);
      return read;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR });
      span.setAttribute(
        "northstar.apply.read_error",
        error instanceof Error ? error.name : "Error",
      );
      throw error;
    } finally {
      span.end();
    }
  });
}

async function readOnce(
  ports: GenericReadPorts,
  input: { candidateId: CandidateId; applyUrl: string },
  span: Span,
): Promise<GenericRead> {
  const host = genericHost(input.applyUrl);
  // A site Paul applies to himself (NS-393) is never opened, like a URL it may not open.
  if (host === null || byHandHost(host)) return { kind: "bad_url" };
  if (ports.openGenericDriver === undefined) return { kind: "off", what: "browser" };
  const dependency = genericDependency(host);
  const admitted = await admit(
    ports,
    input.candidateId,
    "generic",
    span,
    dependency,
    genericExtraSwitches(host),
  );
  if (!admitted.ok) {
    const held = admitted.error;
    return held.by === "kill_switch"
      ? { kind: "off", what: held.what }
      : { kind: "held", retryAt: held.retryAt };
  }
  const probeToken = admitted.value;
  const report = async (outcome: CallOutcome) => {
    try {
      await ports.recordCallOutcome(input.candidateId, dependency, outcome, probeToken);
    } catch {
      span.setAttribute("northstar.apply.breaker_report_failed", true);
    }
  };

  const driver = ports.openGenericDriver(host);
  try {
    const state = await within(OPEN_TIMEOUT_MS, driver.open(input.applyUrl));
    // Any page the site served is the site working, form or not.
    await report(OK);
    if (state.kind === "challenge") return state;
    // A form on another host, or one that posts elsewhere, is no form this package may fill: the
    // Gate would refuse its action host, and Paul approves values for the apply host only.
    if (
      state.kind !== "form" ||
      genericHost(state.url) !== host ||
      !hostedFormMatches(input.applyUrl, state.url)
    )
      return { kind: "not_a_form" };
    if (state.page.actionHost !== host) return { kind: "not_a_form" };
    return { kind: "form", page: state.page };
  } catch (error) {
    // Only a timeout counts against the host's breaker, as for a submission: a browser that
    // crashed or refused the page is this machine's problem, not the site's.
    // The same rule as submitGeneric: our own step limit or Playwright's own timeout.
    const timedOut =
      error instanceof StepTimeout || (error instanceof Error && error.name === "TimeoutError");
    if (timedOut) await report({ ok: false, error: "StepTimeout" });
    // The driver's own refusal of the page: Paul's to look at, never retried.
    if (error instanceof PostingUnavailable) {
      await report({ ok: false, error: "PostingUnavailable" });
      return { kind: "held", retryAt: error.retryAt };
    }
    if (error instanceof PostingRefused) {
      await report(OK);
      return { kind: "not_a_form" };
    }
    if (error instanceof DriverError) return { kind: "bad_url" };
    // A browser that can't hold WebRTC to the proxy (a headless shell): this machine's setting,
    // so the same as no browser. Matched by name, so this file never loads the launcher.
    if (error instanceof Error && error.name === "UnsafeBrowser") {
      return { kind: "off", what: "browser" };
    }
    // The driver's guard aborting the page's own navigation off the apply host (a careers page
    // that sends the browser to another site): the same page every time, so no form here, never a
    // retry. Our own abort code (route.abort("blockedbyclient")), read from Playwright's message.
    if (error instanceof Error && error.message.includes("net::ERR_BLOCKED_BY_CLIENT")) {
      return { kind: "not_a_form" };
    }
    throw error;
  } finally {
    await closeQuietly(driver);
  }
}
