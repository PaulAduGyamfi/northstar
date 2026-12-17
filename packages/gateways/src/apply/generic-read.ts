import {
  byHandHost,
  type CallOutcome,
  type CandidateId,
  type GenericFormPage,
  genericHost,
  hostedFormMatches,
} from "@northstar/domain";
import { type Span, SpanStatusCode, trace } from "@opentelemetry/api";
import { ASHBY_READ_PROBLEMS } from "./browser/ashby-collect.js";
import { FORM_PROBLEMS } from "./browser/collect.js";
import { DriverError } from "./browser/driver.js";
import { GENERIC_READ_PROBLEMS } from "./browser/generic-collect.js";
import { PostingRefused, PostingUnavailable } from "./browser/navigation.js";
import type { Challenge } from "./driver.js";
import { admit, genericDependency, genericExtraSwitches } from "./guard.js";
import type { ApplyPorts } from "./ports.js";
import { closeQuietly, OK, openTimeoutFor, StepTimeout, within } from "./steps.js";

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

// Why a read answered `not_a_form` (NS-461): the page reader's own problem code, or where the
// page ended up. Fixed codes only, never a URL, host, label or anything the page says.
export const NOT_A_FORM_WHY = [
  ...GENERIC_READ_PROBLEMS,
  ...ASHBY_READ_PROBLEMS,
  // The driver's own check of the form it would fill (a dropdown it can't fill, no single submit).
  ...FORM_PROBLEMS,
  // The page ended on another host than the apply host.
  "off_host",
  // The page ended on another posting on the same host.
  "other_posting",
  // The form's action is on another host.
  "posts_elsewhere",
  // The site answered the page with a refusal (a 4xx other than 408 and 429).
  "refused",
  // The page's own navigation left the apply host, and the guard stopped it.
  "left_host",
  // Another page, with no reason its reader named.
  "other_page",
] as const;
export type NotAFormWhy = (typeof NOT_A_FORM_WHY)[number];

// What a caller may learn about a read beside its answer. Kept apart from the answer, so the
// `GenericRead` every caller compares stays as it was.
export type ReadNotes = { why?: NotAFormWhy };

// Anything that isn't one of the fixed codes reads as `other_page`, so a driver's answer can
// never carry text out.
function whyOf(code: string | null | undefined): NotAFormWhy {
  return (NOT_A_FORM_WHY as readonly string[]).includes(code ?? "")
    ? (code as NotAFormWhy)
    : "other_page";
}

const tracer = () => trace.getTracer("@northstar/gateways");

export function readGenericPage(
  ports: GenericReadPorts,
  input: { candidateId: CandidateId; applyUrl: string },
  notes: ReadNotes = {},
): Promise<GenericRead> {
  // The span holds the outcome and codes only: never the URL, host or anything the page says.
  // A caller may pass the same notes to several reads: each read starts with no reason.
  delete notes.why;
  return tracer().startActiveSpan("apply.generic_read", async (span) => {
    try {
      const read = await readOnce(ports, input, span, notes);
      span.setAttribute("northstar.apply.read", read.kind);
      if (read.kind === "not_a_form" && notes.why !== undefined) {
        span.setAttribute("northstar.apply.read_why", notes.why);
      }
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
  notes: ReadNotes,
): Promise<GenericRead> {
  const notAForm = (why: NotAFormWhy): GenericRead => {
    notes.why = why;
    return { kind: "not_a_form" };
  };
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
    const state = await within(openTimeoutFor(input.applyUrl), driver.open(input.applyUrl));
    // Any page the site served is the site working, form or not.
    await report(OK);
    if (state.kind === "challenge") return state;
    // A form on another host, or one that posts elsewhere, is no form this package may fill: the
    // Gate would refuse its action host, and Paul approves values for the apply host only.
    if (state.kind !== "form") {
      // A reason that can't be read is no reason: the answer stays `not_a_form` either way.
      const problem = await (driver.pageProblem?.() ?? Promise.resolve(null)).catch(() => null);
      return notAForm(whyOf(problem));
    }
    if (genericHost(state.url) !== host) return notAForm("off_host");
    if (!hostedFormMatches(input.applyUrl, state.url)) return notAForm("other_posting");
    if (state.page.actionHost !== host) return notAForm("posts_elsewhere");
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
      return notAForm("refused");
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
      return notAForm("left_host");
    }
    throw error;
  } finally {
    await closeQuietly(driver);
  }
}
