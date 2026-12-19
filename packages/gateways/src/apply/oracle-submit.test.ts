import { randomUUID } from "node:crypto";
import {
  CandidateId,
  type GenericApplicationPackage,
  ORACLE_EMAIL_LOCATOR,
  oracleEmailPage,
} from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { OracleSignInPorts, OracleSignInSite } from "./accounts/oracle-run.js";
import type { OracleSectionSite } from "./accounts/oracle-sections.js";
import type { OracleField } from "./browser/oracle-collect.js";
import { GENERIC_RUN_BUDGET_MS } from "./generic.js";
import type { ApplyPorts } from "./ports.js";
import { NotApprovedError, submitApplication } from "./submit.js";
import { fakeWorld } from "./test/fakes.js";
import { RESUME, sha } from "./test/fixtures.js";

// An Oracle Recruiting Cloud package through the Apply Gateway (NS-391 slice 3d), on fakes: the
// order of the run (the press recorded, the code sign-in, the sections, Submit once) and every
// ending as Paul's handoff. Invented people and a made-up tenant only.

const candidateId = CandidateId.parse(randomUUID());
const HOST = "acme.fa.us2.oraclecloud.com";
const APPLY_URL = `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001`;
const EMAIL = "ada@example.com";

const oraclePkg = (over: Partial<GenericApplicationPackage> = {}): GenericApplicationPackage => ({
  packageId: randomUUID(),
  applicationId: randomUUID(),
  ats: "generic",
  applyUrl: APPLY_URL,
  contact: { firstName: "Ada", lastName: "Example", email: EMAIL, phone: null },
  resume: { fileName: "anything.pdf", sha256: sha(RESUME) },
  firstPage: {
    page: oracleEmailPage(HOST),
    fields: [
      {
        locator: ORACLE_EMAIL_LOCATOR,
        key: { source: "contact", field: "email" },
        optionIndex: null,
        value: EMAIL,
      },
    ],
  },
  laterPageValues: [
    { key: { source: "contact", field: "firstName" }, value: "Ada", maxUses: 1 },
    { key: { source: "contact", field: "lastName" }, value: "Example", maxUses: 1 },
    { key: { source: "file", file: "resume" }, value: "x.pdf", maxUses: 1 },
  ],
  oracle: { tenantKey: "oracle:acme", signature: "Ada Example" },
  ...over,
});

const text = (block: OracleField["block"], locator: string): OracleField => ({
  block,
  locator,
  kind: "text",
  required: true,
  label: locator,
  options: [],
  maxLength: null,
  filled: false,
});
const CONTACT = [
  text("personal-information-basic", "firstName"),
  text("personal-information-basic", "lastName"),
];
const SIGNATURE = [text("apply-flow-e-signature", "fullName")];

type Script = {
  sections: { last: boolean; fields: OracleField[]; savedItems?: number }[];
  entered?: Awaited<ReturnType<OracleSignInSite["enterCode"]>>;
  submitted?: Awaited<ReturnType<OracleSectionSite["submit"]>>;
  // How the press store behaves (NS-389), as the fake world's.
  pressStore?: "keep" | "throw" | "refuse";
  // Called when the fake fills a section, to move the clock or fail the step.
  onFill?: () => void;
  onSubmit?: () => void;
  // Called when the fake sends the email, to move the clock.
  onEmail?: () => void;
  // The code's wait, when not the default verified answer.
  wait?: OracleSignInPorts["verification"]["wait"];
  // What the confirmation page shows after Submit (NS-549); absent, the site reads no receipt.
  receipt?: string | null;
};

// A fake Oracle site and the sign-in's stored reads; `log` keeps the order of what it did, and
// the press record's count when the email went out.
function oracleWorld(script: Script) {
  const world = fakeWorld({
    genericOpen: async () => {
      throw new Error("the general driver must never open an Oracle page");
    },
    ...(script.pressStore === undefined ? {} : { pressStore: script.pressStore }),
  });
  const log: string[] = [];
  let at = 0;
  const site: OracleSignInSite & OracleSectionSite = {
    view: async () => ({ ok: true, view: "email" }),
    readTerms: async () => ({ ok: true, value: { text: "Made-up terms.", url: APPLY_URL } }),
    submitEmail: async () => {
      script.onEmail?.();
      log.push(`email:${world.presses.length}`);
      return { ok: true, value: "sent" };
    },
    enterCode: async () => {
      log.push("code");
      return script.entered ?? { ok: true, value: "signed_in" };
    },
    section: async () => {
      const s = script.sections[at];
      if (!s) return { ok: false, unknown: true };
      return { ok: true, value: { savedItems: 0, ...s } };
    },
    fill: async (actions) => {
      script.onFill?.();
      log.push(`fill:${actions.map((a) => a.locator).join(",")}`);
      return { ok: true, value: "filled" };
    },
    next: async () => {
      log.push("next");
      at++;
      return { ok: true, value: "next" };
    },
    submit: async () => {
      script.onSubmit?.();
      log.push("submit");
      return script.submitted ?? { ok: true, value: "left" };
    },
    ...(script.receipt === undefined ? {} : { receipt: async () => script.receipt ?? null }),
  };
  const signIn: Omit<OracleSignInPorts, "site"> = {
    readTenant: async () => ({ status: "none", email: EMAIL, paulOwned: false }),
    verification: {
      open: async () => ({ ok: true, windowId: "w1" }),
      wait:
        script.wait ??
        (async () => ({
          status: "verified",
          windowId: "w1",
          kind: "code",
          secret: { reveal: () => "123456" },
        })),
    },
    senderDomains: async () => ["acme.example.com"],
    consentPolicy: async () => "auto",
    recordConsent: async () => true,
  };
  const signInCalls: unknown[] = [];
  const ports: ApplyPorts = {
    ...world.ports,
    openGenericDriver: (host) => {
      const driver = world.ports.openGenericDriver?.(host);
      if (!driver) throw new Error("no generic driver");
      return { ...driver, oracleSite: async () => site };
    },
    oracleSteps: {
      signIn: async (input) => {
        signInCalls.push(input);
        return signIn;
      },
      keyForQuestion: async () => () => null,
    },
  };
  return { world, ports, log, signInCalls };
}

const submit = (ports: ApplyPorts, world: ReturnType<typeof fakeWorld>, p = oraclePkg()) =>
  submitApplication(ports, { candidateId, decisionId: world.approveGeneric(p), package: p });
const reason = (r: Awaited<ReturnType<typeof submit>>) =>
  r.ok && r.value.outcome === "needs_human" ? r.value.reason : null;

describe("submitApplication with an Oracle package (NS-391 slice 3d)", () => {
  it("records the press, signs in, fills each section, presses Submit once and hands it to Paul to check", async () => {
    const { world, ports, log, signInCalls } = oracleWorld({
      sections: [
        { last: false, fields: CONTACT },
        { last: true, fields: SIGNATURE },
      ],
    });
    const result = await submit(ports, world);
    expect([reason(result), log, signInCalls.length]).toEqual([
      "no_confirmation",
      ["email:1", "code", "fill:firstName,lastName", "next", "fill:fullName", "submit"],
      1,
    ]);
  });

  it("registers the site under the package's own email and its site root", async () => {
    const { world, ports, signInCalls } = oracleWorld({
      sections: [{ last: true, fields: SIGNATURE }],
    });
    const p = oraclePkg();
    await submit(ports, world, p);
    expect(signInCalls).toEqual([
      {
        candidateId,
        applicationId: p.applicationId,
        tenantKey: "oracle:acme",
        siteUrl: `https://${HOST}/hcmUI/CandidateExperience/en/sites/CX_1/`,
        email: EMAIL,
      },
    ]);
  });

  it("never opens the general driver's form on an Oracle site", async () => {
    const { world, ports } = oracleWorld({ sections: [{ last: true, fields: SIGNATURE }] });
    await submit(ports, world);
    expect(world.generic.fills).toEqual([]);
  });

  it("stops before Submit on a required field nothing approved fills, naming it", async () => {
    const { world, ports, log } = oracleWorld({
      sections: [{ last: true, fields: [...SIGNATURE, text("personal-information-basic", "ssn")] }],
    });
    const result = await submit(ports, world);
    expect([reason(result), world.missingFields, log.includes("submit")]).toEqual([
      "unmapped_required",
      [["ssn"]],
      false,
    ]);
  });

  it("stops before any section on a sign-in that needs Paul, as the site's account step", async () => {
    const { world, ports, log } = oracleWorld({
      sections: [{ last: true, fields: SIGNATURE }],
      entered: { ok: false, unknown: true },
    });
    const result = await submit(ports, world);
    expect([reason(result), log.some((l) => l.startsWith("fill"))]).toEqual(["account", false]);
  });

  it("passes Paul's items the site kept from an earlier application and presses Submit (slice 4c)", async () => {
    const { world, ports, log } = oracleWorld({
      sections: [{ last: true, fields: SIGNATURE, savedItems: 2 }],
    });
    const result = await submit(ports, world);
    expect([reason(result), log.includes("submit")]).toEqual(["no_confirmation", true]);
  });

  it("hands a challenge on Submit's own check to Paul as that challenge", async () => {
    const { world, ports } = oracleWorld({
      sections: [{ last: true, fields: SIGNATURE }],
      submitted: { ok: false, challenge: "captcha" },
    });
    expect(reason(await submit(ports, world))).toBe("captcha");
  });

  it("claims nothing while Oracle is paused: held back by adapter:oracle", async () => {
    const { world, ports } = oracleWorld({ sections: [{ last: true, fields: SIGNATURE }] });
    const paused: ApplyPorts = {
      ...ports,
      isSubsystemOn: async (_c, subsystem) => subsystem !== "adapter:oracle",
    };
    const result = await submit(paused, world);
    expect([result.ok ? null : result.error, world.submissions]).toEqual([
      { kind: "HeldBack", by: "kill_switch", what: "adapter:oracle", retryAt: null },
      [],
    ]);
  });

  it("refuses an Oracle site's package with no Oracle part, steps bound or not, claiming nothing", async () => {
    const { world, ports } = oracleWorld({ sections: [] });
    const { oracle: _none, ...rest } = oraclePkg();
    // A general filler page on the Oracle host, as a package filed some other way would carry.
    const plain: GenericApplicationPackage = {
      ...rest,
      firstPage: {
        page: {
          actionHost: HOST,
          method: "post",
          fields: [
            {
              locator: "cv",
              kind: "file",
              required: true,
              label: "Resume",
              options: [],
              maxLength: null,
            },
          ],
        },
        fields: [
          {
            locator: "cv",
            key: { source: "file", file: "resume" },
            optionIndex: null,
            value: "x.pdf",
          },
        ],
      },
    };
    await expect(submit(ports, world, plain)).rejects.toThrow(
      new NotApprovedError("OracleNotBuilt"),
    );
    expect([world.submissions, world.generic.fills]).toEqual([[], []]);
  });

  it("still refuses an Oracle package when its steps aren't bound", async () => {
    const { world, ports } = oracleWorld({ sections: [] });
    const { oracleSteps: _unbound, ...unbound } = ports;
    await expect(submit(unbound, world)).rejects.toThrow(new NotApprovedError("OracleNotBuilt"));
    expect(world.submissions).toEqual([]);
  });

  describe("the run's own limits and records (3d-1 review)", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it("presses nothing on the site when the press can't be recorded", async () => {
      const { world, ports, log } = oracleWorld({
        sections: [{ last: true, fields: SIGNATURE }],
        pressStore: "throw",
      });
      expect([reason(await submit(ports, world)), log]).toEqual(["driver_error", []]);
    });

    it("stops before the next step once the run's time is spent, pressing nothing more", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const { world, ports, log } = oracleWorld({
        sections: [
          { last: false, fields: CONTACT },
          { last: true, fields: SIGNATURE },
        ],
        onFill: () => vi.setSystemTime(Date.now() + GENERIC_RUN_BUDGET_MS + 1),
      });
      const result = await submit(ports, world);
      expect([reason(result), log]).toEqual([
        "driver_error",
        ["email:1", "code", "fill:firstName,lastName"],
      ]);
    });

    it("gives up on a code that would come after the run's time, typing none, as the site's account step", async () => {
      vi.useFakeTimers({ toFake: ["Date"] });
      const start = Date.now();
      const { world, ports, log } = oracleWorld({
        sections: [{ last: true, fields: SIGNATURE }],
        // A few real milliseconds of the run's time are left when the email goes out.
        onEmail: () => vi.setSystemTime(start + GENERIC_RUN_BUDGET_MS - 5),
        // The code never comes.
        wait: () => new Promise(() => {}),
      });
      const result = await submit(ports, world);
      expect([reason(result), log]).toEqual(["account", ["email:1"]]);
    });

    it("hands off as driver_error when Submit's step throws", async () => {
      const { world, ports } = oracleWorld({
        sections: [{ last: true, fields: SIGNATURE }],
        onSubmit: () => {
          throw new TypeError("page closed");
        },
      });
      expect(reason(await submit(ports, world))).toBe("driver_error");
    });

    it("tells the host's breaker the site answered, and keeps what the browser saw", async () => {
      const { world, ports } = oracleWorld({ sections: [{ last: true, fields: SIGNATURE }] });
      await submit(ports, world);
      expect([
        world.reports.map((r) => r.outcome),
        world.diagnostics.map((d) => d.trace.steps.map((s) => `${s.step}:${s.outcome}`)),
      ]).toEqual([[{ ok: true }], [["open:done", "fill:done", "submit:done"]]]);
    });
  });
});

describe("the proof on an Oracle submission's span (NS-549, ADR-0088)", () => {
  // submit.ts takes its tracer when it loads, and the proxy tracer keeps the first provider it
  // delegates to: this file's only provider, reset after each test.
  const exporter = new InMemorySpanExporter();
  beforeAll(() => {
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
    );
  });
  afterEach(() => exporter.reset());
  afterAll(() => trace.disable());
  const proofOnSpan = () =>
    exporter.getFinishedSpans().find((s) => s.name === "apply.submit")?.attributes[
      "northstar.apply.proof"
    ];

  it("records the submission and names the visible receipt as its proof when Oracle's page shows one", async () => {
    const { world, ports } = oracleWorld({
      sections: [{ last: true, fields: SIGNATURE }],
      receipt: "Thank you for your job application.",
    });
    const result = await submit(ports, world);
    expect([result.ok && result.value.outcome, world.status(), proofOnSpan()]).toEqual([
      "submitted",
      "submitted",
      "dom",
    ]);
  });

  it("hands the press to Paul with no proof named when Oracle's page shows no receipt", async () => {
    const { world, ports } = oracleWorld({
      sections: [{ last: true, fields: SIGNATURE }],
      receipt: null,
    });
    const result = await submit(ports, world);
    expect([reason(result), world.presses.length, proofOnSpan()]).toEqual([
      "no_confirmation",
      1,
      undefined,
    ]);
  });
});
