import { randomUUID } from "node:crypto";
import {
  CandidateId,
  type GenericApplicationPackage,
  type GenericFormPage,
  genericPackageSha256,
} from "@northstar/domain";
import { describe, expect, it } from "vitest";
import { genericDependency } from "./guard.js";
import { NotApprovedError, submitApplication } from "./submit.js";
import { fakeWorld } from "./test/fakes.js";
import { RESUME, sha } from "./test/fixtures.js";

// The Apply Gateway's path for a general filler package (NS-316 slice 6): every check before the
// claim, the claim's requisition, the form's hash before anything is typed, and every ending a
// handoff until confirmations are recognized. Synthetic data only.

const candidateId = CandidateId.parse(randomUUID());
const HOST = "careers.example.com";

const PAGE: GenericFormPage = {
  actionHost: HOST,
  method: "post",
  fields: [
    {
      locator: "first_name",
      kind: "text",
      required: true,
      label: "First name",
      options: [],
      maxLength: 100,
    },
    {
      locator: "authorized",
      kind: "select",
      required: true,
      label: "Are you authorized to work in the United States?",
      options: ["Yes", "No"],
      maxLength: null,
    },
    { locator: "cv", kind: "file", required: true, label: "Resume", options: [], maxLength: null },
  ],
};

const pkg = (over: Partial<GenericApplicationPackage> = {}): GenericApplicationPackage => ({
  packageId: randomUUID(),
  applicationId: randomUUID(),
  ats: "generic",
  applyUrl: `https://${HOST}/jobs/42/apply?ref=board`,
  contact: { firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: null },
  // A name the producer chose: never the one uploaded.
  resume: { fileName: "anything.pdf", sha256: sha(RESUME) },
  firstPage: {
    page: PAGE,
    fields: [
      {
        locator: "first_name",
        key: { source: "contact", field: "firstName" },
        optionIndex: null,
        value: "Ada",
      },
      {
        locator: "authorized",
        key: { source: "setting", field: "work_authorization", qualifier: "United States" },
        optionIndex: 0,
        value: "Yes",
      },
      { locator: "cv", key: { source: "file", file: "resume" }, optionIndex: null, value: "x.pdf" },
    ],
  },
  laterPageValues: [],
  ...over,
});

const form = async () => ({
  kind: "form" as const,
  url: `https://${HOST}/jobs/42/apply`,
  page: PAGE,
});
const thanks = async () => ({ kind: "page" as const, url: `https://${HOST}/thanks` });

describe("submitApplication with a general filler package", () => {
  it("checks the form, fills exactly the approved map and hands off, since no confirmation is recognized yet", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const p = pkg();
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(result.ok && result.value.outcome).toBe("needs_human");
    expect(result.ok && result.value.outcome === "needs_human" && result.value.reason).toBe(
      "no_confirmation",
    );
    expect(world.generic.hosts).toEqual([HOST]);
    expect(world.generic.fills).toEqual([
      { locator: "first_name", kind: "text", value: "Ada", optionIndex: null },
      { locator: "authorized", kind: "select", value: "Yes", optionIndex: 0 },
    ]);
    // The resume by its stored bytes, named from Paul's name, never the package's string.
    expect(world.generic.uploads).toEqual([
      { locator: "cv", fileName: "Ada-Example-resume.pdf", bytes: RESUME },
    ]);
    expect(world.status()).toBe("needs_human");
  });

  it("claims under the job's requisition with the apply URL's host and path, no query", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const p = pkg();
    await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(world.submissions.map((s) => s.ats)).toEqual(["generic"]);
    expect(world.checks).toEqual(["auto_apply", "adapter:generic", genericDependency(HOST)]);
  });

  it("hands off as form_changed before typing anything when the form isn't the approved one", async () => {
    const changed = {
      ...PAGE,
      fields: PAGE.fields.map((f) =>
        f.locator === "first_name" ? { ...f, label: "Given name" } : f,
      ),
    };
    const world = fakeWorld({
      genericOpen: async () => ({
        kind: "form",
        url: `https://${HOST}/jobs/42/apply`,
        page: changed,
      }),
    });
    const p = pkg();
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(result.ok && result.value.outcome === "needs_human" && result.value.reason).toBe(
      "form_changed",
    );
    expect(world.driverCalls.submit).toBe(0);
  });

  it("hands off as form_changed when the form ended up on another host", async () => {
    const world = fakeWorld({
      genericOpen: async () => ({
        kind: "form",
        url: "https://elsewhere.example.net/a",
        page: PAGE,
      }),
    });
    const p = pkg();
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(result.ok && result.value.outcome === "needs_human" && result.value.reason).toBe(
      "form_changed",
    );
    expect(world.driverCalls.submit).toBe(0);
  });

  it("hands a challenge to Paul, before or after submit", async () => {
    const before = fakeWorld({
      genericOpen: async () => ({ kind: "challenge", challenge: "captcha" }),
    });
    const after = fakeWorld({
      genericOpen: form,
      genericSubmit: async () => ({ kind: "challenge", challenge: "login" }),
    });
    const reasons = [];
    for (const world of [before, after]) {
      const p = pkg();
      const r = await submitApplication(world.ports, {
        candidateId,
        decisionId: world.approveGeneric(p),
        package: p,
      });
      reasons.push(r.ok && r.value.outcome === "needs_human" ? r.value.reason : "other");
    }
    expect(reasons).toEqual(["captcha", "login"]);
  });

  it("throws NotApprovedError without an approval for exactly this package", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const p = pkg();
    const decisionId = world.approveGeneric(p);
    const changed = {
      ...p,
      firstPage: {
        ...p.firstPage,
        fields: p.firstPage.fields.filter((f) => f.locator !== "authorized"),
      },
    };
    await expect(
      submitApplication(world.ports, { candidateId, decisionId, package: changed }),
    ).rejects.toThrow(NotApprovedError);
    await expect(
      submitApplication(world.ports, { candidateId, decisionId: randomUUID(), package: p }),
    ).rejects.toThrow(NotApprovedError);
    expect(world.submissions).toEqual([]);
  });

  it("withdraws the approval when the package changed after it, as for a deterministic package", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const p = pkg();
    const decisionId = world.approveGeneric(p);
    const changed = {
      ...p,
      firstPage: {
        ...p.firstPage,
        fields: p.firstPage.fields.filter((f) => f.locator !== "authorized"),
      },
    };
    await expect(
      submitApplication(world.ports, { candidateId, decisionId, package: changed }),
    ).rejects.toThrow(NotApprovedError);
    expect(world.withdrawals.map((w) => w.newContentSha256)).toEqual([
      genericPackageSha256(changed),
    ]);
  });

  it("refuses a host it may never go to, or a form posting elsewhere, before asking the Gate", async () => {
    const world = fakeWorld({ genericOpen: form });
    const results = [
      pkg({ applyUrl: "https://127.0.0.1/apply" }),
      pkg({ applyUrl: `https://${HOST}:8443/apply` }),
      pkg({
        firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: "collect.example.net" } },
      }),
    ].map((p) =>
      submitApplication(world.ports, { candidateId, decisionId: randomUUID(), package: p }),
    );
    expect((await Promise.all(results)).map((r) => (r.ok ? "ok" : r.error.kind))).toEqual([
      "HostNotAllowed",
      "HostNotAllowed",
      "HostNotAllowed",
    ]);
  });

  it("holds a generic package back with nothing claimed while no generic browser is bound", async () => {
    const world = fakeWorld({});
    const p = pkg();
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(result).toEqual({
      ok: false,
      error: { kind: "HeldBack", by: "kill_switch", what: "adapter:generic", retryAt: null },
    });
    expect(world.submissions).toEqual([]);
  });

  it("holds it back with nothing claimed while adapter:generic is switched off", async () => {
    const world = fakeWorld({ genericOpen: form, switchesOff: ["adapter:generic"] });
    const p = pkg();
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(result.ok ? "ok" : result.error.kind).toBe("HeldBack");
    expect([world.submissions.length, world.driverCalls.open]).toEqual([0, 0]);
  });

  it("refuses a package that only says it is generic", async () => {
    const world = fakeWorld({ genericOpen: form });
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: randomUUID(),
      package: { ats: "generic" },
    });
    expect(result.ok ? "ok" : result.error.kind).toBe("InvalidPackage");
  });

  it("submits a generic package once: a repeat replays the first ending", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const p = pkg();
    const decisionId = world.approveGeneric(p);
    await submitApplication(world.ports, { candidateId, decisionId, package: p });
    const again = await submitApplication(world.ports, { candidateId, decisionId, package: p });
    expect(again.ok && again.value.replayed).toBe(true);
    expect([world.submissions.length, world.driverCalls.submit]).toEqual([1, 1]);
  });

  it("reports a step timeout to the apply host's breaker, and nothing for a crashed browser", async () => {
    const timeout = Object.assign(new Error("slow"), { name: "TimeoutError" });
    const slow = fakeWorld({ genericOpen: async () => Promise.reject(timeout) });
    const crashed = fakeWorld({ genericOpen: async () => Promise.reject(new Error("crash")) });
    for (const world of [slow, crashed]) {
      const p = pkg();
      await submitApplication(world.ports, {
        candidateId,
        decisionId: world.approveGeneric(p),
        package: p,
      });
    }
    expect(slow.reports).toEqual([
      {
        dependency: genericDependency(HOST),
        outcome: { ok: false, error: "Timeout" },
        probeToken: null,
      },
    ]);
    expect(crashed.reports).toEqual([]);
  });
});

describe("the generic path's own guards", () => {
  it("names each apply host's breaker by a hash that fits the breaker name rule, punycode hosts too", () => {
    const rule = /^[a-z0-9]+([_.:-][a-z0-9]+)*$/;
    const names = ["xn--bcher-kva.example", "my--co.example.com", HOST].map(genericDependency);
    expect(names.every((n) => rule.test(n))).toBe(true);
    expect(new Set(names).size).toBe(3);
  });

  it("refuses an approval a policy made, at the moment of acting", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks, decidedBy: "policy" });
    const p = pkg();
    await expect(
      submitApplication(world.ports, {
        candidateId,
        decisionId: world.approveGeneric(p),
        package: p,
      }),
    ).rejects.toThrow(NotApprovedError);
    expect(world.submissions).toEqual([]);
  });

  it("never drives a package with an account step, even when approved (NS-316 slice 8c)", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const p = {
      ...pkg(),
      account: {
        tenantKey: "generic:careers.example.com",
        mode: "sign_in" as const,
        email: "test@example.com",
        noticeSha256: null,
      },
    };
    const refused = submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    await expect(refused).rejects.toThrow(new NotApprovedError("AccountStepNotBuilt"));
    expect([world.submissions, world.generic.fills]).toEqual([[], []]);
  });

  it("hands off as form_changed when the form loaded over http or another port", async () => {
    const reasons = [];
    for (const url of [`http://${HOST}/jobs/42/apply`, `https://${HOST}:8443/jobs/42/apply`]) {
      const world = fakeWorld({ genericOpen: async () => ({ kind: "form", url, page: PAGE }) });
      const p = pkg();
      const r = await submitApplication(world.ports, {
        candidateId,
        decisionId: world.approveGeneric(p),
        package: p,
      });
      reasons.push(r.ok && r.value.outcome === "needs_human" ? r.value.reason : "other");
    }
    expect(reasons).toEqual(["form_changed", "form_changed"]);
  });
});

describe("what the browser saw when a general filler submission stopped (NS-358)", () => {
  it("takes no picture after a step timed out, closing the browser at once", async () => {
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: async () => {
        const timeout = new Error("waiting for the page");
        timeout.name = "TimeoutError";
        throw timeout;
      },
      screenshot: async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    });
    const p = pkg();
    await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect([world.diagnostics.map((d) => d.screenshotPng), world.browserOrder]).toEqual([
      [null],
      ["close"],
    ]);
  });

  it("keeps every step reached and the last page's screenshot, never the typed values", async () => {
    const SHOT = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: thanks,
      screenshot: async () => SHOT,
    });
    const p = pkg();
    await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect([world.diagnostics.map((d) => [d.trace, d.screenshotPng]), world.browserOrder]).toEqual([
      [
        [
          {
            reason: "no_confirmation",
            steps: [
              { step: "open", outcome: "done" },
              { step: "fill", outcome: "done" },
              { step: "submit", outcome: "done" },
            ],
          },
          SHOT,
        ],
      ],
      ["screenshot", "close"],
    ]);
  });
});
