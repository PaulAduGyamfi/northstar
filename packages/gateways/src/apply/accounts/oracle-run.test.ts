import type { ConsentPolicy } from "@northstar/domain";
import { describe, expect, it } from "vitest";
import {
  type OracleSignInPorts,
  type OracleSignInSite,
  OracleStepFailed,
  type OracleTenant,
  runOracleSignIn,
} from "./oracle-run.js";
import type { OpenResult, VerificationRequest, WaitResult } from "./verification.js";

// The Oracle sign-in steps (NS-391 slice 3b) on fakes: the order they act in, and every stop
// before Next is pressed (which is what sends Paul a code email).

const INPUT = { candidateId: "cand-1", email: "paul@example.com", tenantLabel: "Acme" };
const NOTICE = {
  text: "I agree with the terms and conditions of Acme.",
  url: "https://acme.example.com/terms",
};
const CODE = { reveal: () => "123456" };

type World = {
  log: string[];
  tenant: OracleTenant | null;
  terms: Awaited<ReturnType<OracleSignInSite["readTerms"]>>;
  entered: Awaited<ReturnType<OracleSignInSite["enterCode"]>>;
  view: Awaited<ReturnType<OracleSignInSite["view"]>>;
  domains: string[];
  policy: ConsentPolicy;
  recorded: boolean;
  opened: OpenResult;
  waits: WaitResult[];
  requests: VerificationRequest[];
};

function world(over: Partial<World> = {}): World {
  return {
    log: [],
    tenant: { status: "none", email: INPUT.email, paulOwned: false },
    terms: { ok: true, value: NOTICE },
    entered: { ok: true, value: "signed_in" },
    view: { ok: true, view: "email" },
    domains: ["acme.example.com"],
    policy: "auto",
    recorded: true,
    opened: { ok: true, windowId: "w1" },
    waits: [{ status: "verified", windowId: "w1", kind: "code", secret: CODE }],
    requests: [],
    ...over,
  };
}

function ports(w: World): OracleSignInPorts {
  return {
    readTenant: async () => w.tenant,
    site: {
      view: async () => {
        w.log.push("site.view");
        return w.view;
      },
      readTerms: async () => {
        w.log.push("site.readTerms");
        return w.terms;
      },
      submitEmail: async (input) => {
        w.log.push(`site.submitEmail:${input.tickTerms}`);
        return { ok: true, value: "sent" };
      },
      enterCode: async (secret) => {
        w.log.push(`site.enterCode:${secret.reveal()}`);
        return w.entered;
      },
    },
    verification: {
      open: async (_candidate, request) => {
        w.log.push("verification.open");
        w.requests.push(request);
        return w.opened;
      },
      wait: async () => {
        w.log.push("verification.wait");
        const next = w.waits.shift();
        if (!next) throw new Error("no wait left");
        return next;
      },
    },
    senderDomains: async () => w.domains,
    consentPolicy: async () => w.policy,
    recordConsent: async (notice) => {
      w.log.push(`recordConsent:${notice.kind}`);
      return w.recorded;
    },
  };
}

describe("runOracleSignIn", () => {
  it("keeps the terms, opens the window, then sends the email and types the code, in that order", async () => {
    const w = world();
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({ kind: "signed_in" });
    expect(w.log).toEqual([
      "site.view",
      "site.readTerms",
      "recordConsent:terms",
      "verification.open",
      "site.submitEmail:true",
      "verification.wait",
      "site.enterCode:123456",
    ]);
  });

  it("keeps the form live for manual entry when no employer sender is known", async () => {
    const w = world({ domains: [] });
    const result = await runOracleSignIn(ports(w), {
      ...INPUT,
      manualCode: async () => ({ reveal: () => "123456" }),
    });
    expect(result.kind).toBe("signed_in");
    expect(w.log).toEqual([
      "site.view",
      "site.readTerms",
      "recordConsent:terms",
      "site.submitEmail:true",
      "site.enterCode:123456",
    ]);
  });

  it("opens the window for the company's own domains, sign-in only and no link hosts", async () => {
    const w = world();
    await runOracleSignIn(ports(w), INPUT);
    expect(w.requests).toEqual([
      {
        tenant: "Acme",
        ats: "oracle",
        purpose: "sign_in",
        senderDomains: ["acme.example.com"],
        linkHosts: [],
      },
    ]);
  });

  it("types nothing when Paul entered no mail domain for the company", async () => {
    const w = world({ domains: [] });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "no_sender_domain",
    });
    expect(w.log).toEqual(["site.view"]);
  });

  it("hands a page that isn't the email step to Paul before reading anything else", async () => {
    const w = world({ view: { ok: true, view: "section" } });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "page_changed",
    });
    expect(w.log).toEqual(["site.view"]);
  });

  it("hands a challenge to Paul as that challenge", async () => {
    const w = world({ view: { ok: false, challenge: "captcha" } });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "captcha",
    });
  });

  it("stops under 'ask me per site' without keeping the notice or sending the email", async () => {
    const w = world({ policy: "ask_per_tenant" });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "consent",
    });
    expect(w.log).toEqual(["site.view", "site.readTerms"]);
  });

  it("never ticks the box when the notice couldn't be kept", async () => {
    const w = world({ recorded: false });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "consent",
    });
    expect(w.log).not.toContain("site.submitEmail:true");
  });

  it("never presses Next when no window could open, since nobody could read the code", async () => {
    const w = world({ opened: { ok: false, reason: "not_connected" } });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "verify_email",
    });
    expect(w.log).not.toContain("site.submitEmail:true");
  });

  it("hands a link to Paul and never opens it", async () => {
    const w = world({
      waits: [{ status: "verified", windowId: "w1", kind: "link", secret: CODE }],
    });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "verify_email",
    });
    expect(w.log.some((l) => l.startsWith("site.enterCode"))).toBe(false);
  });

  it("hands a missing email to Paul, since the code page shows no resend", async () => {
    const w = world({ waits: [{ status: "resend", windowId: "w1" }] });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "verify_email",
    });
    expect(w.log.filter((l) => l === "verification.wait")).toHaveLength(1);
  });

  it("rethrows a step's error with its class only, never what the step typed", async () => {
    const w = world();
    const p = ports(w);
    p.site.submitEmail = async () => {
      const error = new Error('locator.fill: fill("SENTINEL-paul@example.com") timed out');
      error.name = "TimeoutError";
      throw error;
    };
    const thrown = await runOracleSignIn(p, INPUT).catch((e: unknown) => e);
    expect(thrown).toBeInstanceOf(OracleStepFailed);
    expect((thrown as OracleStepFailed).errorClass).toBe("TimeoutError");
    expect(String((thrown as Error).message)).not.toContain("SENTINEL");
  });

  it.each([
    ["no registered site", null, "not_registered"],
    [
      "a site Paul marked his own",
      { status: "needs_human", email: INPUT.email, paulOwned: true },
      "pauls_own_account",
    ],
    [
      "a site registered under another address",
      { status: "none", email: "other@example.com", paulOwned: false },
      "account_changed",
    ],
    [
      "a site that needs Paul",
      { status: "needs_human", email: INPUT.email, paulOwned: false },
      "account_needs_you",
    ],
    [
      "a locked site",
      { status: "locked", email: INPUT.email, paulOwned: false },
      "account_needs_you",
    ],
  ] as const)("touches nothing on %s", async (_name, tenant, reason) => {
    const w = world({ tenant: tenant as OracleTenant | null });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({ kind: "needs_human", reason });
    expect(w.log).toEqual([]);
  });

  it("hands an email the port gave up on to Paul without typing anything", async () => {
    const w = world({ waits: [{ status: "needs_human", windowId: "w1", reason: "no_email" }] });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "verify_email",
    });
    expect(w.log.some((l) => l.startsWith("site.enterCode"))).toBe(false);
  });

  it("hands a challenge after the code to Paul as that challenge", async () => {
    const w = world({ entered: { ok: false, challenge: "captcha" } });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "captcha",
    });
  });

  it("keeps no consent when the notice couldn't be read", async () => {
    const w = world({ terms: { ok: false, unknown: true } });
    expect(await runOracleSignIn(ports(w), INPUT)).toEqual({
      kind: "needs_human",
      reason: "page_changed",
    });
    expect(w.log).toEqual(["site.view", "site.readTerms"]);
  });
});
