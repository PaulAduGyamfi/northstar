import { type AccountStatus, type ConsentPolicy, decideConsent } from "@northstar/domain";
import { type Span, trace } from "@opentelemetry/api";
import type { Challenge, SiteStep } from "./run.js";
import type { HeldSecret, VerificationPort } from "./verification.js";

// Signing in to an Oracle Recruiting Cloud site by email code (NS-391 slice 3b, ADR-0039 item 4,
// VER-001…006): plain code over ports, no caller yet. Oracle has no password: the code emailed to
// Paul's address is the sign-in (`specs/NS-391/recorded-oracle.md`). So the steps are the email
// page (with its required terms box) and the code page, in this order:
//
// 1. The page must be the recorded email view: anything else is Paul's (a challenge, or a page the
//    checks don't know).
// 2. The code email comes from the employer's own mail domain (Paul's example came from a
//    subdomain of it), so the window takes the company domains Paul entered, subdomains matching
//    too (`underDomain`). With none entered, only the signed-in app can supply the code.
// 3. The terms notice is read as a person sees it, decided by Paul's consent policy, and kept by
//    `recordConsent` before its box is ticked (ACC-008). Under "ask me per site" it stops: an
//    Oracle package pins no notice yet.
// 4. The verification window opens before Next is pressed, since Next is what sends the email.
// 5. Only a code is typed; a link, a second email ("resend": Oracle's code page shows no resend
//    button in the recording) or anything the port can't read is Paul's.
//
// The email, notice text and code never go into an outcome, span or error.

export const ORACLE_ATS = "oracle";

// The site's side, on one browser page already on the tenant's apply email page (slice 3b's
// `createOracleSite`). Every method reads the page again right before it types or presses.
export type OracleSignInSite = {
  // Which recorded view the page shows now (`checkOracleView`), or a challenge.
  view(): Promise<
    | { ok: true; view: "email" | "code" | "section" }
    | { ok: false; challenge: Challenge }
    | {
        ok: false;
        unknown: true;
      }
  >;
  // Opens the terms notice, reads its words as shown and closes it again.
  readTerms(): Promise<SiteStep<{ text: string; url: string }>>;
  // Types the email (the honeypot left empty), ticks the terms box when `tickTerms`, presses Next
  // and waits for the code page.
  submitEmail(input: { email: string; tickTerms: boolean }): Promise<SiteStep<"sent">>;
  // Types the code's digits, presses Verify and waits for the form's first section.
  enterCode(secret: HeldSecret): Promise<SiteStep<"signed_in">>;
};

// What the tenant registry holds for the site (`oracle:<tenant>`), registered by the caller under
// the package's email before the run (`recordConsent` keeps a notice against a registered tenant).
export type OracleTenant = {
  status: AccountStatus;
  email: string;
  // Paul marked it "I already have an account here": Northstar never acts there.
  paulOwned: boolean;
};

export type OracleSignInPorts = {
  // The registry first, as for every account step (ADR-0039 item 3).
  readTenant(): Promise<OracleTenant | null>;
  site: OracleSignInSite;
  verification: VerificationPort;
  // The company's own mail domains Paul entered (`readCompanyDomains`), in his lower-case form.
  senderDomains(): Promise<readonly string[]>;
  // Paul's stored consent policy (ACC-008), read for this run.
  consentPolicy(): Promise<ConsentPolicy>;
  // `recordConsent` on the site's registered tenant. False: not kept, so the box isn't ticked.
  recordConsent(notice: { kind: "terms"; url: string; text: string }): Promise<boolean>;
};

export type OracleSignInInput = {
  candidateId: string;
  // The address the package approved (Paul's, maybe tagged): the one the code goes to.
  email: string;
  // A plain label for the verification window ("Acme").
  tenantLabel: string;
  // The signed-in app can collect a code without trusting an unknown sender.
  manualCode?: () => Promise<HeldSecret | null>;
};

export type OracleStopReason =
  | Challenge
  | "page_changed"
  | "not_registered"
  | "pauls_own_account"
  | "account_changed"
  | "account_needs_you"
  | "no_sender_domain"
  | "consent"
  | "verify_email";

export type OracleSignInOutcome =
  | { kind: "signed_in" }
  | { kind: "needs_human"; reason: OracleStopReason };

const stop = (reason: OracleStopReason): OracleSignInOutcome => ({ kind: "needs_human", reason });
const SIGNED_IN: OracleSignInOutcome = { kind: "signed_in" };

// A failed site step as the run's stop: a challenge is Paul's, any other page one the checks
// don't recognize.
function siteStop(step: { ok: false; challenge: Challenge } | { ok: false; unknown: true }) {
  return stop("challenge" in step ? step.challenge : "page_changed");
}

// A step that threw, carrying only the original error's class.
export class OracleStepFailed extends Error {
  constructor(readonly errorClass: string) {
    super(`an Oracle sign-in step failed: ${errorClass}`);
    this.name = "OracleStepFailed";
  }
}

const tracer = () => trace.getTracer("@northstar/gateways");

// One `apply.oracle_step` span: the step, its outcome and reason code only.
async function step(
  name: string,
  run: (span: Span) => Promise<OracleSignInOutcome | null>,
): Promise<OracleSignInOutcome | null> {
  return tracer().startActiveSpan("apply.oracle_step", async (span) => {
    span.setAttribute("northstar.oracle.step", name);
    try {
      const outcome = await run(span);
      span.setAttribute("northstar.oracle.outcome", outcome === null ? "continue" : outcome.kind);
      if (outcome !== null && outcome.kind === "needs_human") {
        span.setAttribute("northstar.oracle.reason", outcome.reason);
      }
      return outcome;
    } catch (error) {
      // The class only: a message could quote a page or a field.
      span.setAttribute(
        "northstar.oracle.error",
        error instanceof Error ? error.name : "UnknownError",
      );
      // Rethrown with its class only: Playwright's own messages quote what a step typed (the
      // email, a code digit), and nothing past this boundary may carry them.
      throw new OracleStepFailed(error instanceof Error ? error.name : "UnknownError");
    } finally {
      span.end();
    }
  });
}

export async function runOracleSignIn(
  ports: OracleSignInPorts,
  input: OracleSignInInput,
): Promise<OracleSignInOutcome> {
  let domains: readonly string[] = [];
  let notice: { text: string; url: string } | null = null;
  let windowId: string | null = null;

  const stopped =
    (await step("registry", async () => {
      // Registry first: a site Paul marked his own, one that needs him, or one registered under
      // another address is never touched.
      const tenant = await ports.readTenant();
      if (!tenant) return stop("not_registered");
      if (tenant.paulOwned) return stop("pauls_own_account");
      if (tenant.email !== input.email) return stop("account_changed");
      if (tenant.status === "needs_human" || tenant.status === "locked") {
        return stop("account_needs_you");
      }
      return null;
    })) ??
    (await step("email_page", async () => {
      const now = await ports.site.view();
      if (!now.ok) return siteStop(now);
      return now.view === "email" ? null : stop("page_changed");
    })) ??
    (await step("sender", async () => {
      domains = await ports.senderDomains();
      // Nothing is typed before the email could be read: Next is what sends it.
      return domains.length === 0 && !input.manualCode ? stop("no_sender_domain") : null;
    })) ??
    (await step("terms", async () => {
      const read = await ports.site.readTerms();
      if (!read.ok) return siteStop(read);
      // Paul's policy decides (ACC-008). "Ask me per site" would need the notice the package
      // pinned, and an Oracle package pins none yet: Paul's hands.
      if (decideConsent(await ports.consentPolicy(), "terms") !== "accept") return stop("consent");
      if (!(await ports.recordConsent({ kind: "terms", ...read.value }))) return stop("consent");
      notice = read.value;
      return null;
    })) ??
    (await step("window", async () => {
      if (!domains.length) return null;
      const opened = await ports.verification.open(input.candidateId, {
        tenant: input.tenantLabel,
        ats: ORACLE_ATS,
        purpose: "sign_in",
        senderDomains: domains,
        // Only a code is typed: no link is ever opened.
        linkHosts: [],
      });
      if (!opened.ok) return stop("verify_email");
      windowId = opened.windowId;
      return null;
    })) ??
    (await step("email", async () => {
      // A guard: the terms step only goes on once its notice is kept.
      if (notice === null) return stop("consent");
      const sent = await ports.site.submitEmail({ email: input.email, tickTerms: true });
      return sent.ok ? null : siteStop(sent);
    })) ??
    (await step("code", async () => {
      if (windowId === null) {
        const secret = await input.manualCode?.();
        if (!secret) return stop("verify_email");
        const result = await ports.site.enterCode(secret);
        return result.ok ? null : siteStop(result);
      }
      const waited = await ports.verification.wait(input.candidateId, windowId);
      // Only a code is typed. A link, a second email (no resend is recorded) or a wait that
      // couldn't read is Paul's.
      if (waited.status !== "verified" || waited.kind !== "code") return stop("verify_email");
      const entered = await ports.site.enterCode(waited.secret);
      return entered.ok ? null : siteStop(entered);
    }));
  return stopped ?? SIGNED_IN;
}
