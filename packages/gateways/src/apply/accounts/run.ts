import { createHash } from "node:crypto";
import {
  type AccountStatus,
  type ConsentPolicy,
  decideConsent,
  MAX_NEW_TENANTS_PER_DAY,
  type NoticeKind,
  type PackageAccount,
} from "@northstar/domain";
import { type Span, trace } from "@opentelemetry/api";
import type { VaultSecret } from "../../vault/secret.js";
import type { AccountPurpose, HeldSecret, VerificationPort } from "./verification.js";

// The account steps of a submission run on an account-wall career site (NS-322 slice 3a,
// ADR-0039 item 3, ACC-002…008). Plain code over ports: the tenant registry, the vault, consent,
// the verification email and the site itself (one platform flow, such as Workday's, slice 3b).
// It runs after the Gate check, the re-hash and the claim, under that one approval, and answers
// whether the run may go on to the application form. Nothing here reads mail, opens the vault or
// drives a browser itself, and no password, code or link ever leaves it in a result or a span.

// What the registry holds for the package's tenant, read under no lock: every move is checked
// again by the write path, which refuses a stale `from`.
export type TenantState = {
  status: AccountStatus;
  // The registry's account email: the package's must be the same.
  email: string;
  // Paul ever marked it "I already have an account here": Northstar never acts there.
  paulOwned: boolean;
  // The claim whose run moved it `none` → `creating`, or null, and whether that claim's run is
  // still under way (its submission row hasn't finished).
  startedByClaim: string | null;
  startClaimLive: boolean;
  // A sealed password exists for it.
  hasPassword: boolean;
};

// A challenge only Paul may answer (ADR-0003): it is never solved.
export type Challenge = "captcha" | "mfa" | "login";

// One site step's answer. `unknown`: the page isn't the view the platform's checks expect, so
// nothing is typed or pressed on a guess.
export type SiteStep<T> =
  | { ok: true; value: T }
  | { ok: false; challenge: Challenge }
  | { ok: false; unknown: true };

// One notice beside a box on the sign-up page, read by the platform flow. `kind` is null when
// code can't classify it.
export type Notice = {
  id: string;
  kind: NoticeKind | null;
  required: boolean;
  // The platform allows ticking this box though the site doesn't mark it required (Workday's
  // terms box, Paul, 2026-12-09). Never set for a marketing box.
  tickAllowed: boolean;
  url: string;
  text: string;
};

// The platform flow, bound to one browser context on the tenant's own host (slice 3b). Every
// method reads its page again right before it types or presses, and answers `unknown` when the
// page isn't the expected view.
export type AccountSite = {
  // Where a verification email may come from and a link may point to. No sender domains means
  // nobody has seen one yet (ADR-0039 open question 1): verification is Paul's.
  // These adapters must see the authenticated application after verification.
  confirmSession?: boolean;
  senderDomains: readonly string[];
  linkHosts: readonly string[];
  // Plain labels for the verification window.
  tenantLabel: string;
  ats: string;
  openSignUp(): Promise<SiteStep<{ notices: Notice[] }>>;
  // Fills and sends the sign-up form, ticking only the given notices' boxes. `exists`: the site
  // says an account with that email is already there.
  submitSignUp(input: {
    email: string;
    password: VaultSecret;
    tick: readonly string[];
  }): Promise<SiteStep<"sent" | "exists" | "signed_in">>;
  signIn(input: {
    email: string;
    password: VaultSecret;
  }): Promise<SiteStep<"signed_in" | "wrong_password" | "locked" | "verify">>;
  requestReset(email: string): Promise<SiteStep<"sent">>;
  finishReset(input: {
    secret: HeldSecret;
    kind: "code" | "link";
    password: VaultSecret;
  }): Promise<SiteStep<"done">>;
  // Types a code into the one field the flow names, or opens a link on its allowed hosts.
  enterVerification(input: {
    secret: HeldSecret;
    kind: "code" | "link";
  }): Promise<SiteStep<"done">>;
  resend(): Promise<SiteStep<"sent">>;
};

export type AccountPorts = {
  readTenant(): Promise<TenantState | null>;
  // `beginAccountCreation` with this run's claim: one caller of any number wins (ACC-006).
  // `daily_limit`: today's MAX_NEW_TENANTS_PER_DAY were already started, counted under a lock
  // (slice 3c), so nothing was written.
  beginCreation(): Promise<{ won: true } | { won: false; reason?: "daily_limit" }>;
  // `moveAccount` by `agent:apply`; false when the status moved meanwhile (nothing is written).
  move(from: AccountStatus, to: AccountStatus, reason: string): Promise<boolean>;
  accountCreateOn(): Promise<boolean>;
  newAccountsToday(): Promise<number>;
  newPassword(): VaultSecret;
  // `storeAccountPassword`, as the tenant's next version, only under this run's claim. False:
  // nothing was stored.
  sealPassword(password: VaultSecret): Promise<boolean>;
  // `useAccountPassword` (slice 3c): opened only under this run's live claim, whose approved
  // package names this tenant, to sign in. A reset never opens the old password. Null: refused.
  openPassword(purpose: "sign_in"): Promise<VaultSecret | null>;
  // Paul's stored consent policy (ACC-008), read for this run.
  consentPolicy(): Promise<ConsentPolicy>;
  // `recordConsent`: kept before the box is ticked. False: not kept, so not ticked. Under
  // `ask_per_tenant` the engine offers only the notice the package pinned; today's write path
  // refuses every notice under that policy, so the run stops at `consent` until notices are
  // checked against the pinned hash (ADR-0039 item 5).
  recordConsent(notice: Notice & { kind: NoticeKind }): Promise<boolean>;
  verification: VerificationPort;
  site: AccountSite;
};

export type AccountInput = {
  candidateId: string;
  // This run's submission claim (`beginAccountCreation` stores it on the start).
  claimId: string;
  account: PackageAccount;
};

export type AccountStopReason =
  | Challenge
  | "not_registered"
  | "account_changed"
  | "pauls_own_account"
  | "account_needs_you"
  | "account_incomplete"
  | "account_exists"
  | "page_changed"
  | "vault"
  | "consent"
  | "notice_unclassified"
  | "verify_email"
  | "sign_in_failed"
  | "locked";

export type AccountOutcome =
  // Signed in: go on to the application form.
  | { kind: "ready" }
  // Another run is creating this account right now.
  | { kind: "wait" }
  // `account_create` is paused, or today's new accounts are used up: nothing was started.
  | { kind: "held_back"; reason: "paused" | "daily_limit" }
  | { kind: "needs_human"; reason: AccountStopReason };

const stop = (reason: AccountStopReason): AccountOutcome => ({ kind: "needs_human", reason });
const sha256 = (text: string): string => createHash("sha256").update(text, "utf8").digest("hex");
const READY: AccountOutcome = { kind: "ready" };

// A failed site step as the run's stop: a challenge is Paul's, any other page is one the checks
// don't recognize.
function siteStop(step: { ok: false; challenge: Challenge } | { ok: false; unknown: true }) {
  return stop("challenge" in step ? step.challenge : "page_changed");
}

const tracer = () => trace.getTracer("@northstar/gateways");

// One `apply.account_step` span: the step, its outcome and reason code only (ADR-0039 item 10).
async function step<T extends AccountOutcome | "again" | null>(
  name: string,
  run: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer().startActiveSpan("apply.account_step", async (span) => {
    span.setAttribute("northstar.account.step", name);
    try {
      const outcome = await run(span);
      const kind = outcome === null ? "continue" : outcome === "again" ? "again" : outcome.kind;
      span.setAttribute("northstar.account.outcome", kind);
      if (typeof outcome === "object" && outcome !== null && "reason" in outcome) {
        span.setAttribute("northstar.account.reason", outcome.reason);
      }
      return outcome;
    } catch (error) {
      // The class only: a message could quote a page or a field.
      span.setAttribute(
        "northstar.account.error",
        error instanceof Error ? error.name : "UnknownError",
      );
      throw error;
    } finally {
      span.end();
    }
  });
}

// An outcome reached without a step of its own still gets its span (ADR-0039 item 10).
const ended = (name: string, outcome: AccountOutcome): Promise<AccountOutcome> =>
  step(name, async () => outcome);

export async function runAccountSteps(
  ports: AccountPorts,
  input: AccountInput,
): Promise<AccountOutcome> {
  const tenant = await ports.readTenant();
  // Registry first (ADR-0039 item 3): the tenant must be the one the package names.
  if (!tenant) return ended("registry", stop("not_registered"));
  if (tenant.paulOwned) return ended("registry", stop("pauls_own_account"));
  if (tenant.email !== input.account.email) return ended("registry", stop("account_changed"));
  if (tenant.status === "needs_human" || tenant.status === "locked") {
    return ended("registry", stop("account_needs_you"));
  }
  // A `sign_in` package never creates or resets (ADR-0039 item 1): anything but an account that
  // is ready stops before a key is pressed.
  if (input.account.mode === "sign_in") {
    if (tenant.status !== "active") return ended("registry", stop("account_changed"));
    return signIn(ports, input, tenant.status, { mayReset: false });
  }
  switch (tenant.status) {
    case "active":
      // The account was finished since filing: signing in creates nothing.
      return signIn(ports, input, "active", { mayReset: true });
    case "none":
      return startAccount(ports, input);
    case "creating":
    case "verifying":
      return resume(ports, input, tenant);
  }
}

// A `creating` or `verifying` tenant this run found (ADR-0039 item 3).
async function resume(
  ports: AccountPorts,
  input: AccountInput,
  tenant: TenantState,
): Promise<AccountOutcome> {
  // This run started it: with no password the sign-up was never sent, so it goes on creating.
  if (tenant.startedByClaim === input.claimId) {
    if (tenant.status === "creating" && !tenant.hasPassword) return createAccount(ports, input);
    return signIn(ports, input, tenant.status, { mayReset: true });
  }
  // Another run is creating it right now: never step on it (ACC-006).
  if (tenant.startClaimLive) return ended("resume", { kind: "wait" });
  // A crashed run's account: its password was sealed before the sign-up went out, so sign in
  // with it. Never create a second one.
  if (tenant.hasPassword) return signIn(ports, input, tenant.status, { mayReset: true });
  // No password and nobody left to finish it.
  return ended("resume", stop("account_incomplete"));
}

async function startAccount(ports: AccountPorts, input: AccountInput): Promise<AccountOutcome> {
  const held = await step("start", async () => {
    if (!(await ports.accountCreateOn())) return { kind: "held_back", reason: "paused" } as const;
    // ADR-0039 item 9's daily limit, read here as a fast path; the write path counts under a lock.
    if ((await ports.newAccountsToday()) >= MAX_NEW_TENANTS_PER_DAY) {
      return { kind: "held_back", reason: "daily_limit" } as const;
    }
    return null;
  });
  if (held) return held;
  const begun = await ports.beginCreation();
  if (begun.won) return createAccount(ports, input);
  // The count read above is a fast path only; the write path counts again under a lock.
  if (begun.reason === "daily_limit") return { kind: "held_back", reason: "daily_limit" };
  // Another run started it first (ACC-006): read it again and never create.
  const now = await ports.readTenant();
  if (!now || now.paulOwned || now.email !== input.account.email) {
    return ended("start", stop("account_changed"));
  }
  if (now.status === "active") return signIn(ports, input, "active", { mayReset: true });
  if (now.status === "creating" || now.status === "verifying") {
    // The winner's claim isn't this run's, so `resume` signs in or waits, never creates.
    return resume(ports, input, now);
  }
  return ended("start", stop("account_needs_you"));
}

// Which boxes to tick, each notice kept first (ACC-008, ADR-0039 item 5). Null: tick these;
// otherwise the run stops.
async function decideNotices(
  ports: AccountPorts,
  input: AccountInput,
  notices: readonly Notice[],
): Promise<{ tick: string[] } | { stop: AccountOutcome }> {
  const tick: string[] = [];
  const policy = await ports.consentPolicy();
  for (const notice of notices) {
    const { kind } = notice;
    // Code can't tell what it is: a required one is never ticked on a guess, an optional one
    // stays unticked.
    if (kind === null) {
      if (notice.required) return { stop: stop("notice_unclassified") };
      continue;
    }
    // Marketing is always declined; a site that requires it gets Paul's hands.
    if (kind === "marketing") {
      if (notice.required) return { stop: stop("consent") };
      continue;
    }
    // An optional box stays unticked unless the platform allows that one.
    if (!notice.required && !notice.tickAllowed) continue;
    // Paul's policy decides (ACC-008). "Ask me per site": only the exact notice he approved with
    // the package (its SHA-256), never another text (ADR-0039 item 5).
    const decision = decideConsent(policy, kind);
    if (decision === "decline") return { stop: stop("consent") };
    if (decision === "ask" && input.account.noticeSha256 !== sha256(notice.text)) {
      return { stop: stop("consent") };
    }
    if (!(await ports.recordConsent({ ...notice, kind }))) return { stop: stop("consent") };
    tick.push(notice.id);
  }
  return { tick };
}

async function createAccount(ports: AccountPorts, input: AccountInput): Promise<AccountOutcome> {
  // Asked again here, not only before the start: a pause that lands after another attempt
  // started, or a run going on under its own claim, still creates nothing (ADR-0039 item 9).
  // Nothing is sealed or sent yet, so the tenant stays as it is.
  if (!(await ports.accountCreateOn())) {
    return ended("seal", { kind: "held_back", reason: "paused" });
  }
  const password = ports.newPassword();
  // Sealed before the sign-up page is filled, so a crash after sending never loses it.
  const sealed = await step("seal", async () =>
    (await ports.sealPassword(password)) ? null : stop("vault"),
  );
  if (sealed) return sealed;
  const decided = await step("sign_up", async () => {
    const page = await ports.site.openSignUp();
    if (!page.ok) return siteStop(page);
    const notices = await decideNotices(ports, input, page.value.notices);
    if ("stop" in notices) return notices.stop;
    // The window opens before the email can be sent: the catcher only takes later mail.
    const window = await openWindow(ports, input, "sign_up");
    const sent = await ports.site.submitSignUp({
      email: input.account.email,
      password,
      tick: notices.tick,
    });
    if (!sent.ok) return siteStop(sent);
    if (sent.value === "exists") return stop("account_exists");
    if (!(await ports.move("creating", "verifying", "signed_up"))) return stop("account_changed");
    const verified = sent.value === "signed_in" ? null : await verify(ports, input, window);
    if (verified) return verified;
    if (ports.site.confirmSession && sent.value !== "signed_in") {
      const session = await ports.site.signIn({ email: input.account.email, password });
      if (!session.ok) return siteStop(session);
      if (session.value !== "signed_in") return stop("verify_email");
    }
    if (!(await ports.move("verifying", "active", "verified"))) return stop("account_changed");
    if (ports.site.confirmSession || sent.value === "signed_in") return READY;
    return null;
  });
  if (decided) {
    // A sign-up that stopped before it was sent, or that the site refused, leaves a sealed
    // password for an account that may not exist. Left at `creating`, the next run would take it
    // for a crashed run's account and reset a password on an account Northstar didn't make. So
    // it is Paul's: he finishes it with the sealed password (ADR-0039 item 7) or says there is none.
    if (decided.kind === "needs_human" && decided.reason !== "verify_email") {
      await ports.move("creating", "needs_human", decided.reason);
    }
    return decided;
  }
  return signInWith(ports, input, "active", password, { mayReset: false, verified: true });
}

// Opens a verification window before the step that sends the email, or null when no read can
// happen (no known sender, reads unavailable): the step still runs, and its verification is Paul's.
async function openWindow(
  ports: AccountPorts,
  input: AccountInput,
  purpose: AccountPurpose,
): Promise<string | null> {
  const { site } = ports;
  if (site.senderDomains.length === 0) return null;
  const opened = await ports.verification.open(input.candidateId, {
    tenant: site.tenantLabel,
    ats: site.ats,
    purpose,
    senderDomains: site.senderDomains,
    linkHosts: site.linkHosts,
  });
  return opened.ok ? opened.windowId : null;
}

// Waits for the email in an opened window and uses its code or link (VER-001…006). Null: done.
async function verify(
  ports: AccountPorts,
  input: AccountInput,
  windowId: string | null,
  // What to do with the email's code or link; null when it worked.
  use: (secret: HeldSecret, kind: "code" | "link") => Promise<AccountOutcome | null> = async (
    secret,
    kind,
  ) => {
    const entered = await ports.site.enterVerification({ secret, kind });
    return entered.ok ? null : siteStop(entered);
  },
): Promise<AccountOutcome | null> {
  if (windowId === null) return stop("verify_email");
  let resent = false;
  for (;;) {
    const waited = await ports.verification.wait(input.candidateId, windowId);
    if (waited.status === "verified") {
      return use(waited.secret, waited.kind);
    }
    // VER-006: the site's resend is pressed at most once; the port hands off after that.
    if (waited.status === "resend" && !resent) {
      resent = true;
      const again = await ports.site.resend();
      if (!again.ok) return siteStop(again);
      continue;
    }
    return stop("verify_email");
  }
}

type SignInOptions = { mayReset: boolean };

async function signIn(
  ports: AccountPorts,
  input: AccountInput,
  status: AccountStatus,
  options: SignInOptions,
): Promise<AccountOutcome> {
  const password = await ports.openPassword("sign_in");
  if (!password) return ended("sign_in", stop("vault"));
  return signInWith(ports, input, status, password, { ...options, verified: false });
}

async function signInWith(
  ports: AccountPorts,
  input: AccountInput,
  status: AccountStatus,
  password: VaultSecret,
  options: SignInOptions & { verified: boolean },
): Promise<AccountOutcome> {
  const answer = await step("sign_in", async () => {
    // The retry after a check needs no second window: the site asked once already.
    const window = options.verified ? null : await openWindow(ports, input, "sign_in");
    const tried = await ports.site.signIn({ email: input.account.email, password });
    if (!tried.ok) return siteStop(tried);
    if (tried.value === "verify") {
      // The site wants the email checked first: once, then sign in again.
      if (options.verified) return stop("verify_email");
      return (await verify(ports, input, window)) ?? "again";
    }
    if (tried.value === "signed_in") {
      // A crashed run's account works: it is ready now.
      if (status !== "active" && !(await ports.move(status, "active", "signed_in"))) {
        return stop("account_changed");
      }
      return READY;
    }
    if (tried.value === "locked") {
      // ADR-0039 item 3: `locked` as the domain defines it from `active`, else Paul's.
      if (status === "active") await ports.move("active", "locked", "locked");
      else await ports.move(status, "needs_human", "locked");
      return stop("locked");
    }
    return null;
  });
  // Verified after the site asked: sign in once more, with no further verification.
  if (answer === "again") {
    return signInWith(ports, input, status, password, { ...options, verified: true });
  }
  if (answer) return answer;
  // Wrong password: one reset in a run that may create (a reset is a create path), else Paul's.
  if (!options.mayReset) return failSignIn(ports, status);
  return resetPassword(ports, input, status);
}

async function failSignIn(ports: AccountPorts, status: AccountStatus): Promise<AccountOutcome> {
  return step("sign_in_failed", async () => {
    await ports.move(status, "needs_human", "sign_in_failed");
    return stop("sign_in_failed");
  });
}

async function resetPassword(
  ports: AccountPorts,
  input: AccountInput,
  status: AccountStatus,
): Promise<AccountOutcome> {
  const password = ports.newPassword();
  const reset = await step("reset", async () => {
    // The `account_create` switch holds resets back too (ADR-0039 item 9).
    if (!(await ports.accountCreateOn())) return { kind: "held_back", reason: "paused" } as const;
    // A reset can't be a handoff: Paul would choose a password the vault never learns. With no
    // email to read, the account is his to sort out.
    const window = await openWindow(ports, input, "password_reset");
    if (window === null) return failSignIn(ports, status);
    const asked = await ports.site.requestReset(input.account.email);
    if (!asked.ok) return siteStop(asked);
    // The new password is sealed as a new version once the email came, before it is typed: a
    // reset that never arrives leaves the working one in the vault.
    return verify(ports, input, window, async (secret, kind) => {
      if (!(await ports.sealPassword(password))) return stop("vault");
      const done = await ports.site.finishReset({ secret, kind, password });
      return done.ok ? null : siteStop(done);
    });
  });
  if (reset) return reset;
  return signInWith(ports, input, status, password, { mayReset: false, verified: false });
}
