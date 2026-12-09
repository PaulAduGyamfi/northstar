import { createHash } from "node:crypto";
import {
  type AccountStatus,
  type ConsentPolicy,
  MAX_NEW_TENANTS_PER_DAY,
  type PackageAccount,
} from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { describe, expect, it } from "vitest";
import { VaultSecret } from "../../vault/secret.js";
import {
  type AccountOutcome,
  type AccountPorts,
  type AccountSite,
  type Notice,
  runAccountSteps,
  type SiteStep,
  type TenantState,
} from "./run.js";
import type { WaitResult } from "./verification.js";

// The account-step engine on fakes (NS-322 slice 3a, ADR-0039 item 3). Every port call goes into
// one ordered log, so a test can say what happened before what. Passwords are synthetic.

const CLAIM = "claim-this-run";
const OTHER_CLAIM = "claim-another-run";
const EMAIL = "paul+ns-acme01@example.com";
const STORED = "Stored-Password-1!";
const NEW = "New-Password-2!";

const account = (mode: PackageAccount["mode"]): PackageAccount => ({
  tenantKey: "workday:acme",
  mode,
  email: EMAIL,
  noticeSha256: null,
});

const TERMS: Notice = {
  id: "terms",
  kind: "terms",
  required: false,
  tickAllowed: true,
  url: "https://acme.wd1.example.com/terms",
  text: "Candidate terms for Acme (synthetic).",
};

type World = {
  tenant: TenantState;
  log: string[];
  created: number;
  accountCreateOn: boolean;
  newToday: number;
  // The write path's own count, under its lock, reaches the limit (slice 3c).
  lockedLimitReached: boolean;
  // Answers the site gives, in order, per method; the last one repeats.
  signIn: SiteStep<"signed_in" | "wrong_password" | "locked" | "verify">[];
  signUp: SiteStep<"sent" | "exists">;
  notices: Notice[];
  openSignUp: SiteStep<{ notices: Notice[] }> | null;
  waits: WaitResult[];
  senderDomains: string[];
  sealOk: boolean;
  consentOk: boolean;
  policy: ConsentPolicy;
  // What the site was given as passwords, revealed only here.
  typed: string[];
  // A stale first read, as a run that read the tenant before another run started it would see.
  staleRead: TenantState | null;
};

function world(tenant: Partial<TenantState> = {}): World {
  return {
    tenant: {
      status: "none",
      email: EMAIL,
      paulOwned: false,
      startedByClaim: null,
      startClaimLive: false,
      hasPassword: false,
      ...tenant,
    },
    log: [],
    created: 0,
    accountCreateOn: true,
    newToday: 0,
    lockedLimitReached: false,
    signIn: [{ ok: true, value: "signed_in" }],
    signUp: { ok: true, value: "sent" },
    notices: [TERMS],
    openSignUp: null,
    waits: [{ status: "verified", windowId: "w1", kind: "link", secret: { reveal: () => "x" } }],
    senderDomains: ["myworkday.example.com"],
    sealOk: true,
    consentOk: true,
    policy: "auto",
    typed: [],
    staleRead: null,
  };
}

function next<T>(answers: T[]): T {
  const first = answers[0] as T;
  if (answers.length > 1) answers.shift();
  return first;
}

function ports(w: World, claim = CLAIM): AccountPorts {
  let passwords = 0;
  const site: AccountSite = {
    senderDomains: w.senderDomains,
    linkHosts: [],
    tenantLabel: "Acme",
    ats: "Workday",
    async openSignUp() {
      w.log.push("site.openSignUp");
      return w.openSignUp ?? { ok: true, value: { notices: w.notices } };
    },
    async submitSignUp({ password, tick }) {
      w.log.push(`site.submitSignUp:${tick.join(",")}`);
      w.typed.push(password.reveal());
      if (w.signUp.ok && w.signUp.value === "sent") w.created++;
      return w.signUp;
    },
    async signIn({ password }) {
      w.log.push("site.signIn");
      w.typed.push(password.reveal());
      return next(w.signIn);
    },
    async requestReset() {
      w.log.push("site.requestReset");
      return { ok: true, value: "sent" };
    },
    async finishReset({ password }) {
      w.log.push("site.finishReset");
      w.typed.push(password.reveal());
      return { ok: true, value: "done" };
    },
    async enterVerification() {
      w.log.push("site.enterVerification");
      return { ok: true, value: "done" };
    },
    async resend() {
      w.log.push("site.resend");
      return { ok: true, value: "sent" };
    },
  };
  return {
    async readTenant() {
      w.log.push("readTenant");
      if (w.staleRead) {
        const stale = w.staleRead;
        w.staleRead = null;
        return stale;
      }
      return { ...w.tenant };
    },
    async beginCreation() {
      w.log.push("beginCreation");
      if (w.lockedLimitReached) return { won: false, reason: "daily_limit" };
      if (w.tenant.status !== "none") return { won: false };
      w.tenant = { ...w.tenant, status: "creating", startedByClaim: claim, startClaimLive: true };
      return { won: true };
    },
    async move(from: AccountStatus, to: AccountStatus, reason: string) {
      w.log.push(`move:${from}>${to}:${reason}`);
      if (w.tenant.status !== from) return false;
      w.tenant = { ...w.tenant, status: to };
      return true;
    },
    async accountCreateOn() {
      return w.accountCreateOn;
    },
    async newAccountsToday() {
      return w.newToday;
    },
    newPassword() {
      w.log.push("newPassword");
      passwords++;
      return new VaultSecret(passwords === 1 && w.tenant.status === "creating" ? STORED : NEW);
    },
    async sealPassword() {
      w.log.push("sealPassword");
      if (w.sealOk) w.tenant = { ...w.tenant, hasPassword: true };
      return w.sealOk;
    },
    async openPassword(purpose) {
      w.log.push(`openPassword:${purpose}`);
      return w.tenant.hasPassword ? new VaultSecret(STORED) : null;
    },
    async consentPolicy() {
      return w.policy;
    },
    async recordConsent(notice) {
      w.log.push(`recordConsent:${notice.id}`);
      return w.consentOk;
    },
    verification: {
      async open(_candidate, request) {
        w.log.push(`verification.open:${request.purpose}`);
        return { ok: true, windowId: "w1" };
      },
      async wait() {
        w.log.push("verification.wait");
        return next(w.waits);
      },
    },
    site,
  };
}

const run = (
  w: World,
  mode: PackageAccount["mode"],
  claim = CLAIM,
  noticeSha256: string | null = null,
): Promise<AccountOutcome> =>
  runAccountSteps(ports(w, claim), {
    candidateId: "c1",
    claimId: claim,
    account: { ...account(mode), noticeSha256 },
  });

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

const SITE_STEPS = (w: World) => w.log.filter((line) => line.startsWith("site."));

describe("runAccountSteps", () => {
  it("stops a sign-in package on a tenant that isn't active before touching the site", async () => {
    const w = world({ status: "creating", hasPassword: true });
    expect([await run(w, "sign_in"), SITE_STEPS(w)]).toEqual([
      { kind: "needs_human", reason: "account_changed" },
      [],
    ]);
  });

  it("signs a sign-in package in with the stored password", async () => {
    const w = world({ status: "active", hasPassword: true });
    expect([await run(w, "sign_in"), w.log, w.typed]).toEqual([
      { kind: "ready" },
      ["readTenant", "openPassword:sign_in", "verification.open:sign_in", "site.signIn"],
      [STORED],
    ]);
  });

  it("stops before anything when the registry's email, owner or status isn't the package's", async () => {
    const answers = [
      await run(world({ email: "someone@example.com" }), "create"),
      await run(world({ paulOwned: true, status: "needs_human" }), "create"),
      await run(world({ status: "needs_human" }), "create"),
      await run(world({ status: "locked", hasPassword: true }), "create"),
    ];
    expect(answers.map((a) => (a.kind === "needs_human" ? a.reason : a.kind))).toEqual([
      "account_changed",
      "pauls_own_account",
      "account_needs_you",
      "account_needs_you",
    ]);
  });

  it("creates a new account in order: seal, notices, window, sign-up, verify, active, sign in", async () => {
    const w = world();
    expect([await run(w, "create"), w.log, w.tenant.status]).toEqual([
      { kind: "ready" },
      [
        "readTenant",
        "beginCreation",
        "newPassword",
        "sealPassword",
        "site.openSignUp",
        "recordConsent:terms",
        "verification.open:sign_up",
        "site.submitSignUp:terms",
        "move:creating>verifying:signed_up",
        "verification.wait",
        "site.enterVerification",
        "move:verifying>active:verified",
        "site.signIn",
      ],
      "active",
    ]);
  });

  it("types the new password it sealed, and signs in with that same password", async () => {
    const w = world();
    await run(w, "create");
    expect(w.typed).toEqual([STORED, STORED]);
  });

  it("starts one account when two runs race for a new tenant; the loser waits", async () => {
    // The other run won the start and is still sealing: this run read `none` before it did.
    const w = world({ status: "creating", startedByClaim: OTHER_CLAIM, startClaimLive: true });
    w.staleRead = { ...w.tenant, status: "none", startedByClaim: null, startClaimLive: false };
    expect([await run(w, "create"), w.created, SITE_STEPS(w)]).toEqual([{ kind: "wait" }, 0, []]);
  });

  it("signs in to a crashed run's account and never creates it again", async () => {
    const w = world({ status: "verifying", startedByClaim: OTHER_CLAIM, hasPassword: true });
    expect([
      await run(w, "create"),
      w.created,
      w.log.includes("newPassword"),
      w.tenant.status,
    ]).toEqual([{ kind: "ready" }, 0, false, "active"]);
  });

  it("goes on creating an account its own claim started before the password was sealed", async () => {
    const w = world({ status: "creating", startedByClaim: CLAIM, startClaimLive: true });
    expect([await run(w, "create"), w.created]).toEqual([{ kind: "ready" }, 1]);
  });

  it("hands off an account another, finished run started but never sealed", async () => {
    const w = world({ status: "creating", startedByClaim: OTHER_CLAIM, startClaimLive: false });
    expect([await run(w, "create"), SITE_STEPS(w)]).toEqual([
      { kind: "needs_human", reason: "account_incomplete" },
      [],
    ]);
  });

  it("holds back without starting anything while account creation is paused", async () => {
    const w = world();
    w.accountCreateOn = false;
    expect([await run(w, "create"), w.log]).toEqual([
      { kind: "held_back", reason: "paused" },
      ["readTenant"],
    ]);
  });

  it("holds back once today's new accounts are used up", async () => {
    const w = world();
    w.newToday = MAX_NEW_TENANTS_PER_DAY;
    expect([await run(w, "create"), w.log.includes("beginCreation")]).toEqual([
      { kind: "held_back", reason: "daily_limit" },
      false,
    ]);
  });

  it("holds back when the write path's locked count finds the limit reached after the fast read", async () => {
    const w = world();
    w.lockedLimitReached = true;
    expect([await run(w, "create"), w.log.includes("newPassword")]).toEqual([
      { kind: "held_back", reason: "daily_limit" },
      false,
    ]);
  });

  it("stops before the sign-up page when the password can't be sealed", async () => {
    const w = world();
    w.sealOk = false;
    expect([await run(w, "create"), SITE_STEPS(w)]).toEqual([
      { kind: "needs_human", reason: "vault" },
      [],
    ]);
  });

  it("never ticks a marketing or optional box, and ticks an allowed one only after keeping it", async () => {
    const w = world();
    w.notices = [
      { ...TERMS, id: "marketing", kind: "marketing", tickAllowed: false },
      { ...TERMS, id: "optional", kind: "privacy", tickAllowed: false },
      TERMS,
    ];
    await run(w, "create");
    expect(w.log.filter((l) => /recordConsent|submitSignUp/.test(l))).toEqual([
      "recordConsent:terms",
      "site.submitSignUp:terms",
    ]);
  });

  it("stops at a required notice it can't classify, before sending the sign-up", async () => {
    const w = world();
    w.notices = [{ ...TERMS, kind: null, required: true }];
    expect([await run(w, "create"), w.created]).toEqual([
      { kind: "needs_human", reason: "notice_unclassified" },
      0,
    ]);
  });

  it("stops when a notice can't be kept, before sending the sign-up", async () => {
    const w = world();
    w.consentOk = false;
    expect([await run(w, "create"), w.created]).toEqual([
      { kind: "needs_human", reason: "consent" },
      0,
    ]);
  });

  it("hands a challenge on the sign-up page to Paul, with the tenant moved to him", async () => {
    const w = world();
    w.openSignUp = { ok: false, challenge: "captcha" };
    expect([await run(w, "create"), w.tenant.status]).toEqual([
      { kind: "needs_human", reason: "captcha" },
      "needs_human",
    ]);
  });

  it("stops for good when the site says the account exists, so no later run resets it", async () => {
    const w = world();
    w.signUp = { ok: true, value: "exists" };
    const first = await run(w, "create");
    const second = await run(w, "create", OTHER_CLAIM);
    expect([first, second, w.log.includes("site.requestReset")]).toEqual([
      { kind: "needs_human", reason: "account_exists" },
      { kind: "needs_human", reason: "account_needs_you" },
      false,
    ]);
  });

  it("ticks a notice under ask-per-site only when it is the one Paul approved", async () => {
    const w = world();
    w.policy = "ask_per_tenant";
    expect([
      await run(w, "create", CLAIM, sha256(TERMS.text)),
      w.log.includes("recordConsent:terms"),
    ]).toEqual([{ kind: "ready" }, true]);
  });

  it("stops under ask-per-site at a notice other than the one Paul approved", async () => {
    const w = world();
    w.policy = "ask_per_tenant";
    expect([
      await run(w, "create", CLAIM, sha256("another text")),
      w.created,
      w.tenant.status,
    ]).toEqual([{ kind: "needs_human", reason: "consent" }, 0, "needs_human"]);
  });

  it("sends the sign-up, then hands off its email check when no sender is known yet", async () => {
    const w = world();
    w.senderDomains = [];
    expect([await run(w, "create"), w.created, w.tenant.status]).toEqual([
      { kind: "needs_human", reason: "verify_email" },
      1,
      "verifying",
    ]);
  });

  it("presses resend once, then hands off when no email comes", async () => {
    const w = world();
    w.waits = [
      { status: "resend", windowId: "w1" },
      { status: "needs_human", windowId: "w1", reason: "no_email" },
    ];
    expect([await run(w, "create"), w.log.filter((l) => l === "site.resend").length]).toEqual([
      { kind: "needs_human", reason: "verify_email" },
      1,
    ]);
  });

  it("resets a wrong password once, sealing the new one only after the email came", async () => {
    const w = world({ status: "verifying", startedByClaim: OTHER_CLAIM, hasPassword: true });
    w.signIn = [
      { ok: true, value: "wrong_password" },
      { ok: true, value: "signed_in" },
    ];
    const outcome = await run(w, "create");
    expect([outcome, w.log.slice(w.log.indexOf("site.requestReset")), w.typed]).toEqual([
      { kind: "ready" },
      [
        "site.requestReset",
        "verification.wait",
        "sealPassword",
        "site.finishReset",
        "verification.open:sign_in",
        "site.signIn",
        "move:verifying>active:signed_in",
      ],
      [STORED, NEW, NEW],
    ]);
  });

  it("moves the tenant to Paul when the reset password fails too", async () => {
    const w = world({ status: "active", hasPassword: true });
    w.signIn = [{ ok: true, value: "wrong_password" }];
    expect([await run(w, "create"), w.tenant.status, w.log.includes("site.finishReset")]).toEqual([
      { kind: "needs_human", reason: "sign_in_failed" },
      "needs_human",
      true,
    ]);
  });

  it("never resets for a sign-in package", async () => {
    const w = world({ status: "active", hasPassword: true });
    w.signIn = [{ ok: true, value: "wrong_password" }];
    expect([await run(w, "sign_in"), w.log.includes("site.requestReset")]).toEqual([
      { kind: "needs_human", reason: "sign_in_failed" },
      false,
    ]);
  });

  it("marks an active account locked when the site says so, and retries nothing", async () => {
    const w = world({ status: "active", hasPassword: true });
    w.signIn = [{ ok: true, value: "locked" }];
    expect([await run(w, "sign_in"), w.tenant.status, SITE_STEPS(w)]).toEqual([
      { kind: "needs_human", reason: "locked" },
      "locked",
      ["site.signIn"],
    ]);
  });

  it("verifies once when the site asks at sign-in, then signs in again", async () => {
    const w = world({ status: "active", hasPassword: true });
    w.signIn = [
      { ok: true, value: "verify" },
      { ok: true, value: "signed_in" },
    ];
    expect([await run(w, "sign_in"), SITE_STEPS(w)]).toEqual([
      { kind: "ready" },
      ["site.signIn", "site.enterVerification", "site.signIn"],
    ]);
  });

  it("makes one account when two runs on one new tenant run at once", async () => {
    const w = world();
    const outcomes = await Promise.all([run(w, "create", CLAIM), run(w, "create", OTHER_CLAIM)]);
    expect([outcomes.map((o) => o.kind).sort(), w.created]).toEqual([["ready", "wait"], 1]);
  });

  it("signs in on a second run after a first created the account, creating nothing more", async () => {
    const w = world();
    await run(w, "create", CLAIM);
    expect([await run(w, "create", OTHER_CLAIM), w.created]).toEqual([{ kind: "ready" }, 1]);
  });

  it("signs in when the run that won the start already finished the account", async () => {
    const w = world({ status: "active", hasPassword: true });
    w.staleRead = { ...w.tenant, status: "none", hasPassword: false };
    expect([await run(w, "create"), w.created, w.log.includes("site.signIn")]).toEqual([
      { kind: "ready" },
      0,
      true,
    ]);
  });

  it("creates nothing under its own claim while account creation is paused", async () => {
    const w = world({ status: "creating", startedByClaim: CLAIM, startClaimLive: true });
    w.accountCreateOn = false;
    expect([await run(w, "create"), w.log.includes("sealPassword"), SITE_STEPS(w)]).toEqual([
      { kind: "held_back", reason: "paused" },
      false,
      [],
    ]);
  });

  it("seals no new password when the reset email never comes", async () => {
    const w = world({ status: "active", hasPassword: true });
    w.signIn = [{ ok: true, value: "wrong_password" }];
    w.waits = [{ status: "needs_human", windowId: "w1", reason: "no_email" }];
    expect([
      await run(w, "create"),
      w.log.includes("site.requestReset"),
      w.log.includes("sealPassword"),
    ]).toEqual([{ kind: "needs_human", reason: "verify_email" }, true, false]);
  });

  it("hands a wrong password to Paul without a reset when no email can be read", async () => {
    const w = world({ status: "active", hasPassword: true });
    w.signIn = [{ ok: true, value: "wrong_password" }];
    w.senderDomains = [];
    expect([await run(w, "create"), w.tenant.status, w.log.includes("site.requestReset")]).toEqual([
      { kind: "needs_human", reason: "sign_in_failed" },
      "needs_human",
      false,
    ]);
  });

  it("holds a reset back while account creation is paused", async () => {
    const w = world({ status: "active", hasPassword: true });
    w.signIn = [{ ok: true, value: "wrong_password" }];
    w.accountCreateOn = false;
    expect([await run(w, "create"), w.log.includes("site.requestReset")]).toEqual([
      { kind: "held_back", reason: "paused" },
      false,
    ]);
  });

  it("hands a locked account that wasn't active yet to Paul, not to locked", async () => {
    const w = world({ status: "verifying", startedByClaim: OTHER_CLAIM, hasPassword: true });
    w.signIn = [{ ok: true, value: "locked" }];
    expect([await run(w, "create"), w.tenant.status]).toEqual([
      { kind: "needs_human", reason: "locked" },
      "needs_human",
    ]);
  });

  it("puts only the step, outcome and reason on its spans, never a password or email", async () => {
    const exporter = new InMemorySpanExporter();
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
    );
    try {
      const w = world({ status: "verifying", startedByClaim: OTHER_CLAIM, hasPassword: true });
      w.signIn = [{ ok: true, value: "wrong_password" }];
      await run(w, "create");
      const text = JSON.stringify(exporter.getFinishedSpans().map((s) => s.attributes));
      expect([STORED, NEW, EMAIL].filter((secret) => text.includes(secret))).toEqual([]);
    } finally {
      trace.disable();
    }
  });

  it("never returns a password in its outcome", async () => {
    const w = world();
    const outcome = await run(w, "create");
    expect([STORED, NEW].some((p) => JSON.stringify(outcome).includes(p))).toBe(false);
  });
});
