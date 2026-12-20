import { randomUUID } from "node:crypto";
import {
  CandidateId,
  type GenericApplicationPackage,
  type GenericFormPage,
  genericPackageSha256,
  ORACLE_EMAIL_LOCATOR,
  oracleEmailPage,
  SITE_ANSWERS,
  type SiteAnswer,
} from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { ACCOUNT_STEPS_TIMEOUT_MS, GENERIC_RUN_BUDGET_MS } from "./generic.js";
import type { GenericPageState } from "./generic-driver.js";
import { genericDependency } from "./guard.js";
import { NotApprovedError, submitApplication } from "./submit.js";
import { type FakeWorld, fakeWorld } from "./test/fakes.js";
import { COVER, RESUME, sha } from "./test/fixtures.js";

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

// A handoff's reason, or null for any other result.
const reasonOf = (r: Awaited<ReturnType<typeof submitApplication>>) =>
  r.ok && r.value.outcome === "needs_human" ? r.value.reason : null;

describe("submitApplication with a general filler package", () => {
  it("records proof and submits when a generic site shows a new receipt after the press", async () => {
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: async () => ({
        kind: "page",
        url: `https://${HOST}/jobs/42/thanks`,
        shown: {
          html: "<main>Application received</main>",
          visibleText: "Thank you for applying. We received your application.",
          wordsBefore: "First name\nSubmit application",
          formGone: true,
        },
      }),
    });
    const p = pkg();
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect([result.ok && result.value.outcome, world.status(), world.proofs.length]).toEqual([
      "submitted",
      "submitted",
      1,
    ]);
    expect(world.driverCalls.submit).toBe(1);
  });

  it("hands the driver every box Paul ticked in a group of several (NS-498)", async () => {
    const langs = {
      locator: "langs",
      kind: "checkbox_group" as const,
      required: true,
      label: "Languages (check all that apply)",
      options: ["English", "French", "German"],
      maxLength: null,
    };
    const page = { ...PAGE, fields: [...PAGE.fields, langs] };
    const world = fakeWorld({
      genericOpen: async () => ({ ...(await form()), page }),
      genericSubmit: thanks,
    });
    const base = pkg();
    const p = pkg({
      firstPage: {
        page,
        fields: [
          ...base.firstPage.fields,
          {
            locator: "langs",
            key: { source: "this_application" },
            optionIndex: null,
            optionIndexes: [0, 2],
            value: "English\nGerman",
          },
        ],
      },
    });
    await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(world.generic.fills.at(-1)).toEqual({
      locator: "langs",
      kind: "checkbox_group",
      value: "English\nGerman",
      optionIndex: null,
      optionIndexes: [0, 2],
    });
  });

  it("checks the form, fills exactly the approved map and hands off on a page it can't confirm", async () => {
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

  it("keeps a hosted CAPTCHA actionable after approval without a second press", async () => {
    const host = "jobs.lever.co";
    const p = pkg({
      applyUrl: `https://${host}/globex/00000000-0000-4000-8000-000000000011/apply`,
      firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: host } },
    });
    const world = fakeWorld({
      genericOpen: async () => ({ kind: "form", url: p.applyUrl, page: p.firstPage.page }),
      genericSubmit: async () => ({ kind: "challenge", challenge: "captcha" }),
    });
    const input = { candidateId, decisionId: world.approveGeneric(p), package: p };
    expect(reasonOf(await submitApplication(world.ports, input))).toBe("captcha");
    expect(world.status()).toBe("needs_human");
    expect(reasonOf(await submitApplication(world.ports, input))).toBe("captcha");
    expect(world.driverCalls.submit).toBe(1);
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

  it("refuses a career site's package before asking the Gate while headless sending is frozen (NS-477)", async () => {
    const world = fakeWorld({ genericOpen: form });
    // The freeze itself: the port unbound, as the worker binds it.
    const { headlessAllowed: _lifted, ...frozen } = world.ports;
    const result = await submitApplication(frozen, {
      candidateId,
      decisionId: randomUUID(),
      package: pkg(),
    });
    expect([result.ok ? "ok" : result.error.kind, world.submissions.length, world.checks]).toEqual([
      "HostNotAllowed",
      0,
      [],
    ]);
  });

  it("lets Ashby and a hosted Lever posting past the freeze, on to the Gate (NS-477)", async () => {
    const world = fakeWorld({ genericOpen: form });
    const { headlessAllowed: _lifted, ...frozen } = world.ports;
    const id = "00000000-0000-4000-8000-000000000011";
    const kinds = await Promise.all(
      [
        `https://jobs.ashbyhq.com/globex/${id}/application`,
        `https://jobs.lever.co/globex/${id}/apply`,
      ].map((applyUrl) => {
        const host = new URL(applyUrl).hostname;
        const p = pkg({
          applyUrl,
          firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: host } },
        });
        // No approval: the Gate refuses it, which only a package past the freeze ever reaches.
        return submitApplication(frozen, {
          candidateId,
          decisionId: randomUUID(),
          package: p,
        }).then(
          (r) => (r.ok ? "ok" : r.error.kind),
          (e: unknown) => (e instanceof NotApprovedError ? "NotApproved" : "threw"),
        );
      }),
    );
    expect(kinds).toEqual(["NotApproved", "NotApproved"]);
  });

  it("refuses a package for a site Paul applies to himself before asking the Gate (NS-393)", async () => {
    const world = fakeWorld({ genericOpen: form });
    const host = "apply.deloitte.com";
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: randomUUID(),
      package: pkg({
        applyUrl: `https://${host}/careers/JobDetail/x/1`,
        firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: host } },
      }),
    });
    expect(result.ok ? "ok" : result.error.kind).toBe("HostNotAllowed");
    expect(world.driverCalls.open).toBe(0);
  });

  it.each([
    "https://careers.americanexpress.com/en/sites/CX_1/job/1001",
    "https://careers.americanexpress.com/en/sites/CX_2/job/1001",
    "https://jpmc.fa.oraclecloud.com/jobs/1001",
    "https://www.databricks.com/company/careers/open-positions/job?gh_jid=1001",
    "https://www.mongodb.com/careers/jobs/1001?gh_jid=1002",
    "https://boards.greenhouse.io/databricks/jobs/1001",
    "https://job-boards.greenhouse.io/embed/job_app?for=databricks&token=1001",
  ])("refuses a legacy general filler approval for %s before claiming", async (applyUrl) => {
    const world = fakeWorld({ genericOpen: form });
    const p = pkg({
      applyUrl,
      firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: new URL(applyUrl).hostname } },
    });
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(result).toEqual({ ok: false, error: { kind: "HostNotAllowed" } });
    expect([world.submissions, world.generic.hosts, world.driverCalls.open]).toEqual([[], [], 0]);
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

  it("holds an Ashby package back with nothing claimed while Ashby is paused", async () => {
    const ashbyHost = "jobs.ashbyhq.com";
    const world = fakeWorld({ genericOpen: form, switchesOff: ["adapter:ashby"] });
    const p = pkg({
      applyUrl: `https://${ashbyHost}/globex/00000000-0000-4000-8000-000000000001/application`,
      firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: ashbyHost } },
    });
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect([
      result.ok ? null : result.error,
      world.submissions.length,
      world.driverCalls.open,
    ]).toEqual([
      { kind: "HeldBack", by: "kill_switch", what: "adapter:ashby", retryAt: null },
      0,
      0,
    ]);
  });

  describe("Ashby's confirmation (NS-401 slice 3)", () => {
    const ashbyHost = "jobs.ashbyhq.com";
    const applyUrl = `https://${ashbyHost}/examplecorp/00000000-0000-4000-8000-000000000001/application`;
    const ashbyPkg = () =>
      pkg({
        applyUrl,
        firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: ashbyHost } },
      });
    const ashbyForm = async () => ({
      kind: "form" as const,
      url: applyUrl,
      page: { ...PAGE, actionHost: ashbyHost },
    });
    it.each(["locator", "required", "options"] as const)(
      "only tolerates a regenerated blank recording consent locator, checking %s",
      async (change) => {
        const consent = {
          locator: "00000000-0000-4000-8000-000000000001__systemfield_recording_consent",
          kind: "radio_group" as const,
          label: "Interview Recording Consent",
          required: false,
          options: ["Yes, I consent to be recorded", "Opt out of recording"],
          maxLength: null,
        };
        const base = ashbyPkg();
        const approved = { ...base.firstPage.page, fields: [...PAGE.fields, consent] };
        const live = {
          ...consent,
          locator: "00000000-0000-4000-8000-000000000002__systemfield_recording_consent",
          required: change === "required",
          options: change === "options" ? [...consent.options].reverse() : consent.options,
        };
        const p = { ...base, firstPage: { ...base.firstPage, page: approved } };
        const world = fakeWorld({
          genericOpen: async () => ({
            kind: "form",
            url: applyUrl,
            page: { ...approved, fields: [...PAGE.fields, live] },
          }),
          genericSubmit: async () => ({ kind: "page", url: applyUrl }),
        });
        const result = await submitApplication(world.ports, {
          candidateId,
          decisionId: world.approveGeneric(p),
          package: p,
        });
        expect(result.ok && result.value.outcome === "needs_human" && result.value.reason).toBe(
          change === "locator" ? "no_confirmation" : "form_changed",
        );
        expect(world.driverCalls.submit).toBe(change === "locator" ? 1 : 0);
        expect(
          world.generic.fills.some(
            (fill) => fill.locator === consent.locator || fill.locator === live.locator,
          ),
        ).toBe(false);
      },
    );
    const shownAfter =
      (over: { url?: string; formGone?: boolean; visibleText?: string } = {}) =>
      async () => ({
        kind: "page" as const,
        url: over.url ?? applyUrl,
        shown: {
          html: "<html>success</html>",
          visibleText:
            over.visibleText ??
            "Application\nSuccess\nYour application was successfully submitted. We'll contact you if there are next steps.",
          wordsBefore: "Application\nSubmit Application",
          formGone: over.formGone ?? true,
        },
      });
    const run = async (after: () => Promise<GenericPageState>) => {
      const world = fakeWorld({ genericOpen: ashbyForm, genericSubmit: after });
      const p = ashbyPkg();
      const result = await submitApplication(world.ports, {
        candidateId,
        decisionId: world.approveGeneric(p),
        package: p,
      });
      return { world, result, p };
    };

    // NS-562 (ADR-0094): the site's answer is kept for the page and decides nothing.
    const answered = async (after: () => Promise<GenericPageState>, answer: SiteAnswer | null) => {
      const world = fakeWorld({
        genericOpen: ashbyForm,
        genericSubmit: after,
        genericSiteAnswer: async () => answer,
      });
      const p = ashbyPkg();
      const result = await submitApplication(world.ports, {
        candidateId,
        decisionId: world.approveGeneric(p),
        package: p,
      });
      return {
        outcome: [reasonOf(result), world.status(), world.proofs.length, world.driverCalls.submit],
        recorded: world.siteAnswers,
      };
    };

    it.each([...SITE_ANSWERS, null])(
      "hands off a page without Ashby's receipt the same way when the site answered %s",
      async (answer) => {
        const { outcome, recorded } = await answered(shownAfter({ formGone: false }), answer);
        expect([outcome, recorded]).toEqual([["no_confirmation", "needs_human", 0, 1], [answer]]);
      },
    );

    it.each(["ashby_refused", "ashby_error", "ashby_no_answer_seen"] as const)(
      "still records Ashby's own receipt as sent when the site answered %s",
      async (answer) => {
        const { outcome } = await answered(shownAfter(), answer);
        expect(outcome).toEqual([null, "submitted", 1, 1]);
      },
    );

    it("keeps an expired Ashby challenge in the handoff queue without a screenshot", async () => {
      const { world } = await run(async () => ({ kind: "challenge", challenge: "captcha" }));
      expect(world.status()).toBe("needs_human");
      expect(world.diagnostics.map((d) => d.screenshotPng)).toEqual([null]);
    });

    it("records an application the built-in 'Your profile only' rule approved as sent by a rule (NS-423)", async () => {
      const world = fakeWorld({
        genericOpen: ashbyForm,
        genericSubmit: shownAfter(),
        decidedBy: "policy",
        ruleName: "Your profile only",
      });
      const p = ashbyPkg();
      await submitApplication(world.ports, {
        candidateId,
        decisionId: world.approveGeneric(p),
        package: p,
      });
      expect([world.status(), world.submittedVia]).toEqual(["submitted", ["auto"]]);
    });

    it("records the submission with its proof once Ashby's page confirms it", async () => {
      const { world, result, p } = await run(shownAfter());
      expect(result.ok && result.value.outcome).toBe("submitted");
      expect([world.status(), world.submittedVia, world.submissions[0]?.status]).toEqual([
        "submitted",
        ["approved"],
        "submitted",
      ]);
      expect(
        world.proofs.map((proof) => [
          proof.confirmationHtml,
          proof.fieldValues,
          proof.resumeSha256,
        ]),
      ).toEqual([
        [
          "<html>success</html>",
          { first_name: "Ada", authorized: "Yes", cv: "Ada-Example-resume.pdf" },
          p.resume.sha256,
        ],
      ]);
    });

    it("answers a repeat call with the same submission, pressing nothing again", async () => {
      const world = fakeWorld({ genericOpen: ashbyForm, genericSubmit: shownAfter() });
      const p = ashbyPkg();
      const decisionId = world.approveGeneric(p);
      const first = await submitApplication(world.ports, { candidateId, decisionId, package: p });
      const again = await submitApplication(world.ports, { candidateId, decisionId, package: p });
      const proofId = (r: typeof first) =>
        r.ok && r.value.outcome === "submitted" ? [r.value.proofId, r.value.replayed] : null;
      expect([
        proofId(first),
        proofId(again),
        world.submissions.length,
        world.driverCalls.submit,
      ]).toEqual([[world.proofs[0]?.proofId, false], [world.proofs[0]?.proofId, true], 1, 1]);
    });

    it("hands off when the submit button is still on the page", async () => {
      const { world, result } = await run(shownAfter({ formGone: false }));
      expect([reasonOf(result), world.status(), world.proofs.length]).toEqual([
        "no_confirmation",
        "needs_human",
        0,
      ]);
    });

    it("hands off when the page ends somewhere other than the approved application page", async () => {
      const { world, result } = await run(
        shownAfter({ url: applyUrl.replace("/application", "/thanks") }),
      );
      expect([reasonOf(result), world.proofs.length]).toEqual(["no_confirmation", 0]);
    });

    it("hands off when the page doesn't show the success words", async () => {
      const { world, result } = await run(
        shownAfter({ visibleText: "Application\nSubmit Application" }),
      );
      expect([reasonOf(result), world.proofs.length]).toEqual(["no_confirmation", 0]);
    });
  });

  it("hands off a page on another site that shows Ashby's words, since only Ashby's page is read", async () => {
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: async () => ({
        kind: "page" as const,
        url: `https://${HOST}/jobs/42/apply`,
        shown: {
          html: "",
          visibleText: "Your application was successfully submitted.",
          wordsBefore: "",
          formGone: true,
        },
      }),
    });
    const p = pkg();
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect([reasonOf(result), world.proofs.length]).toEqual(["no_confirmation", 0]);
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

describe("a general filler package with a cover letter (NS-390)", () => {
  const LETTER_PAGE: GenericFormPage = {
    ...PAGE,
    fields: [
      ...PAGE.fields,
      {
        locator: "cl",
        kind: "file",
        required: true,
        label: "Cover letter",
        options: [],
        maxLength: null,
      },
    ],
  };
  const withLetter = (bytes: Uint8Array): GenericApplicationPackage => {
    const base = pkg();
    return {
      ...base,
      // A name the producer chose: never the one uploaded.
      coverLetter: { fileName: "letter.pdf", sha256: sha(bytes) },
      firstPage: {
        page: LETTER_PAGE,
        fields: [
          ...base.firstPage.fields,
          {
            locator: "cl",
            key: { source: "file", file: "cover_letter" },
            optionIndex: null,
            value: "letter.pdf",
          },
        ],
      },
    };
  };
  const letterForm = async () => ({
    kind: "form" as const,
    url: `https://${HOST}/jobs/42/apply`,
    page: LETTER_PAGE,
  });

  it("uploads the approved letter by its stored bytes, named from Paul's name", async () => {
    const world = fakeWorld({ genericOpen: letterForm, genericSubmit: thanks });
    const p = withLetter(COVER);
    await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(world.generic.uploads).toEqual([
      { locator: "cv", fileName: "Ada-Example-resume.pdf", bytes: RESUME },
      { locator: "cl", fileName: "Ada-Example-cover-letter.pdf", bytes: COVER },
    ]);
  });

  it("refuses a letter whose stored bytes are gone, before claiming or opening anything", async () => {
    const world = fakeWorld({ genericOpen: letterForm, genericSubmit: thanks });
    const p = withLetter(new TextEncoder().encode("%PDF-1.4 a letter no longer stored"));
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect([result, world.submissions.length, world.generic.hosts]).toEqual([
      { ok: false, error: { kind: "FileChanged", file: "coverLetter" } },
      0,
      [],
    ]);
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

  // NS-552 (ADR-0093): the rule sends only on a site Paul switched on, never a company's own career
  // site, so these use an Ashby page (the fakes read every switch as on unless told).
  const ruleAshbyUrl =
    "https://jobs.ashbyhq.com/examplecorp/00000000-0000-4000-8000-000000000001/application";
  const ruleAshbyPage = { ...PAGE, actionHost: "jobs.ashbyhq.com" };
  const byRule = (switchesOff: string[] = []) =>
    fakeWorld({
      genericOpen: async () => ({ kind: "form" as const, url: ruleAshbyUrl, page: ruleAshbyPage }),
      genericSubmit: async () => ({ kind: "page" as const, url: ruleAshbyUrl }),
      decidedBy: "policy",
      ruleName: "Your profile only",
      switchesOff,
    });
  const onAshby = () =>
    pkg({ applyUrl: ruleAshbyUrl, firstPage: { ...pkg().firstPage, page: ruleAshbyPage } });

  it("sends a package the built-in 'Your profile only' rule approved (ADR-0050)", async () => {
    const world = byRule();
    const p = onAshby();
    await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect(world.submissions).toHaveLength(1);
  });

  it("holds back what the rule approved, nothing claimed, once Paul turned Ashby off for it (NS-552)", async () => {
    const world = byRule(["agent:profile-send.ashby"]);
    const p = onAshby();
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    expect([result.ok ? null : result.error, world.submissions]).toEqual([
      { kind: "HeldBack", by: "kill_switch", what: "agent:profile-send.ashby", retryAt: null },
      [],
    ]);
  });

  it("refuses the rule's decision for a company's own career site, claiming nothing (NS-552)", async () => {
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: thanks,
      decidedBy: "policy",
      ruleName: "Your profile only",
    });
    const p = pkg();
    const refused = submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    await expect(refused).rejects.toThrow(new NotApprovedError("PolicyNotAllowed"));
    expect([world.submissions, world.generic.fills]).toEqual([[], []]);
  });

  it("never drives a package with an account step while the account steps aren't bound (NS-316 slice 8c)", async () => {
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

  function oraclePackage() {
    const oracleHost = "acme.fa.us2.oraclecloud.com";
    return pkg({
      applyUrl: `https://${oracleHost}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001`,
      firstPage: {
        page: oracleEmailPage(oracleHost),
        fields: [
          {
            locator: ORACLE_EMAIL_LOCATOR,
            key: { source: "contact", field: "email" },
            optionIndex: null,
            value: "ada@example.com",
          },
        ],
      },
      laterPageValues: [
        { key: { source: "contact", field: "firstName" }, value: "Ada", maxUses: 1 },
        { key: { source: "contact", field: "lastName" }, value: "Example", maxUses: 1 },
        { key: { source: "file", file: "resume" }, value: "x.pdf", maxUses: 1 },
      ],
      oracle: { tenantKey: "oracle:acme", signature: "Ada Example" },
    });
  }

  it("rejects a mismatched Oracle tenant or a later application step before claiming", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const approved = oraclePackage();
    for (const p of [
      { ...approved, oracle: { tenantKey: "oracle:other", signature: "Ada Example" } },
      { ...approved, applyUrl: `${approved.applyUrl}/apply/email` },
      { ...approved, applyUrl: `${approved.applyUrl}?job=2002` },
    ]) {
      const result = await submitApplication(world.ports, {
        candidateId,
        decisionId: world.approveGeneric(p),
        package: p,
      });
      expect(result).toEqual({ ok: false, error: { kind: "PostingMismatch" } });
    }
    expect([world.submissions, world.generic.hosts, world.driverCalls.open]).toEqual([[], [], 0]);
  });

  it("never drives an Oracle site's package before its steps are wired: it would send a code email (NS-391 slice 4)", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const p = oraclePackage();
    const refused = submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    await expect(refused).rejects.toThrow(new NotApprovedError("OracleNotBuilt"));
    expect([world.submissions, world.generic.fills]).toEqual([[], []]);
  });

  it("never drives a package for an Oracle site that left the Oracle part off (NS-391 slice 4)", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const oracleHost = "acme.fa.us2.oraclecloud.com";
    const p = pkg({
      applyUrl: `https://${oracleHost}/hcmUI/CandidateExperience/en/sites/CX_1/job/1001`,
      firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: oracleHost } },
    });
    const refused = submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    await expect(refused).rejects.toThrow(new NotApprovedError("OracleNotBuilt"));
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
              { step: "submit", outcome: "failed" },
            ],
          },
          SHOT,
        ],
      ],
      ["screenshot", "close"],
    ]);
  });
});

// NS-322 slice 3d-2a: the account steps inside the submission, over fakes. The engine itself is
// tested in accounts/run.test.ts and on the real write paths in accounts/run-db.test.ts.
describe("submitApplication with an account step", () => {
  const ACCOUNT = {
    tenantKey: "generic:careers.example.com",
    mode: "create" as const,
    email: "test@example.com",
    noticeSha256: null,
  };
  type Steps = NonNullable<ReturnType<typeof fakeWorld>["ports"]["accountSteps"]>;
  type Run = Parameters<Steps["run"]>[0];
  const withSteps = (
    world: ReturnType<typeof fakeWorld>,
    steps: Partial<Steps>,
    seen: Run[] = [],
  ) => ({
    ...world.ports,
    accountSteps: {
      precheck: steps.precheck ?? (async () => "go" as const),
      run: async (input: Run) => {
        seen.push(input);
        return (steps.run ?? (async () => ({ kind: "ready" as const })))(input);
      },
    },
  });
  const submitWith = async (world: ReturnType<typeof fakeWorld>, steps: Partial<Steps>) => {
    const p = { ...pkg(), account: ACCOUNT };
    const seen: Run[] = [];
    const result = await submitApplication(withSteps(world, steps, seen), {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    return { result, seen };
  };
  const reason = (r: Awaited<ReturnType<typeof submitWith>>["result"]) =>
    r.ok && r.value.outcome === "needs_human" ? r.value.reason : null;

  it("maps the first authenticated application page from approved values only", async () => {
    const host = "acme.wd5.myworkdayjobs.com";
    const applyUrl = `https://${host}/Jobs/job/Town/Engineer_123/apply`;
    const p = pkg({
      applyUrl,
      account: { ...ACCOUNT, tenantKey: "workday:acme" },
      firstPage: { page: { actionHost: host, method: "post", fields: [] }, fields: [] },
      laterPageValues: [
        { key: { source: "contact", field: "firstName" }, value: "Ada", maxUses: 1 },
        { key: { source: "contact", field: "lastName" }, value: "Example", maxUses: 1 },
        { key: { source: "contact", field: "email" }, value: "ada@example.com", maxUses: 1 },
        { key: { source: "file", file: "resume" }, value: "anything.pdf", maxUses: 1 },
      ],
    });
    const world = fakeWorld({
      genericOpen: async () => ({
        kind: "form",
        url: `${applyUrl}/applyManually`,
        page: { ...PAGE, actionHost: host, fields: PAGE.fields.slice(0, 1) },
      }),
      genericSubmit: thanks,
    });
    const result = await submitApplication(
      {
        ...withSteps(world, {}),
        mapLaterPage: async () => ({ fields: pkg().firstPage.fields.slice(0, 1), missing: [] }),
      },
      { candidateId, decisionId: world.approveGeneric(p), package: p },
    );
    expect(reasonOf(result)).toBe("no_confirmation");
    expect(world.generic.fills).toHaveLength(1);
  });
  it("runs the account steps under this run's claim on the same browser session, then fills the form", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const { result, seen } = await submitWith(world, {});
    expect(reason(result)).toBe("no_confirmation");
    expect(seen.map((s) => [s.claimId, s.account, s.applyUrl])).toEqual([
      [world.submissions[0]?.submissionId, ACCOUNT, `https://${HOST}/jobs/42/apply?ref=board`],
    ]);
    // One browser session for both: the account steps and the form.
    expect(world.generic.hosts).toEqual([HOST]);
    expect(world.generic.fills.length).toBe(2);
  });

  it("claims nothing when another run is creating the account: InProgress", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const { result, seen } = await submitWith(world, { precheck: async () => "wait" });
    expect([result.ok ? null : result.error, world.submissions, seen]).toEqual([
      { kind: "InProgress" },
      [],
      [],
    ]);
  });

  it("claims nothing while account creation is paused: held back by account_create, with no time", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const { result } = await submitWith(world, {
      precheck: async () => ({ heldBack: "paused" }),
    });
    expect([result.ok ? null : result.error, world.submissions]).toEqual([
      { kind: "HeldBack", by: "kill_switch", what: "account_create", retryAt: null },
      [],
    ]);
  });

  it("claims nothing once today's new accounts are used up, and comes back at the next UTC midnight", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const { result } = await submitWith(world, {
      precheck: async () => ({ heldBack: "daily_limit" }),
    });
    const retryAt = !result.ok && result.error.kind === "HeldBack" ? result.error.retryAt : null;
    expect([world.submissions.length, retryAt?.getUTCHours(), retryAt?.getUTCMinutes()]).toEqual([
      0, 0, 0,
    ]);
    expect((retryAt?.getTime() ?? 0) > Date.now()).toBe(true);
  });

  it("skips a CAPTCHA on the account pages cleanly before the form is opened", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const { result } = await submitWith(world, {
      run: async () => ({ kind: "needs_human", reason: "captcha" }),
    });
    expect([reason(result), world.generic.fills, world.status()]).toEqual([
      "captcha",
      [],
      "withdrawn",
    ]);
  });

  it("hands a non-CAPTCHA challenge on the account pages off with its own reason, before the form is opened", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const { result } = await submitWith(world, {
      run: async () => ({ kind: "needs_human", reason: "mfa" }),
    });
    expect([reason(result), world.generic.fills, world.status()]).toEqual([
      "mfa",
      [],
      "needs_human",
    ]);
  });

  it("records an account stop's handoff at the account stage, and a stop on the form at the form stage", async () => {
    const account = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    await submitWith(account, {
      run: async () => ({ kind: "needs_human", reason: "captcha" }),
    });
    const onForm = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    await submitWith(onForm, {});
    expect([account.stages, onForm.stages]).toEqual([["account"], ["form"]]);
  });

  it("hands every other account stop, and a late wait or hold, off as account", async () => {
    const reasons = [];
    for (const outcome of [
      { kind: "needs_human" as const, reason: "sign_in_failed" as const },
      { kind: "wait" as const },
      { kind: "held_back" as const, reason: "daily_limit" as const },
    ]) {
      const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
      const { result } = await submitWith(world, { run: async () => outcome });
      reasons.push([reason(result), world.generic.fills.length]);
    }
    expect(reasons).toEqual([
      ["account", 0],
      ["account", 0],
      ["account", 0],
    ]);
  });

  it("hands a verification email the steps couldn't finish off as the code step, at the account stage (NS-411)", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const { result } = await submitWith(world, {
      run: async () => ({ kind: "needs_human", reason: "verify_email" }),
    });
    expect([reason(result), world.stages, world.generic.fills]).toEqual(["mfa", ["account"], []]);
  });

  it("records the press before the account pages, which press on the employer's site (NS-389)", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    let pressesAtRun = -1;
    await submitWith(world, {
      run: async () => {
        pressesAtRun = world.presses.length;
        return { kind: "needs_human", reason: "captcha" };
      },
    });
    expect([pressesAtRun, world.presses.length]).toEqual([1, 1]);
  });

  it("runs no account step, and hands off as account, when the press can't be recorded (NS-389)", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks, pressStore: "throw" });
    const { result, seen } = await submitWith(world, {});
    expect([reason(result), seen, world.stages, world.driverCalls.submit]).toEqual([
      "account",
      [],
      ["account"],
      0,
    ]);
  });

  it("never asks the account steps anything when the Gate refuses the package", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const p = { ...pkg(), account: ACCOUNT };
    const asked: string[] = [];
    const refused = submitApplication(
      {
        ...world.ports,
        accountSteps: {
          precheck: async () => {
            asked.push("precheck");
            return "go";
          },
          run: async () => {
            asked.push("run");
            return { kind: "ready" };
          },
        },
      },
      { candidateId, decisionId: randomUUID(), package: p },
    );
    await expect(refused).rejects.toThrow(NotApprovedError);
    expect([asked, world.submissions]).toEqual([[], []]);
  });

  it("gives up account steps that hang past their limit as account, with nothing filled", async () => {
    vi.useFakeTimers();
    try {
      const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
      const pending = submitWith(world, { run: () => new Promise(() => {}) });
      await vi.advanceTimersByTimeAsync(ACCOUNT_STEPS_TIMEOUT_MS + 1);
      const { result } = await pending;
      expect([reason(result), world.generic.fills, world.browserOrder]).toEqual([
        "account",
        [],
        ["close"],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands a thrown account step off as account and closes the browser", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    const { result } = await submitWith(world, {
      run: async () => {
        throw new Error("a page said something");
      },
    });
    expect([reason(result), world.generic.fills, world.browserOrder]).toEqual([
      "account",
      [],
      ["close"],
    ]);
  });
});

describe("recording the press before a general filler's click (NS-389)", () => {
  const submit = async (world: FakeWorld) => {
    const p = pkg();
    return submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
  };

  it("records the press once, before the driver clicks submit", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks });
    await submit(world);
    expect([world.presses, world.driverCalls.submit]).toEqual([
      [{ submissionId: world.submissions[0]?.submissionId, submitsBefore: 0 }],
      1,
    ]);
  });

  it("records no press when the form isn't the approved one", async () => {
    const world = fakeWorld({
      genericOpen: async () => ({ ...(await form()), page: { ...PAGE, fields: [] } }),
      genericSubmit: thanks,
    });
    await submit(world);
    expect([world.presses, world.driverCalls.submit]).toEqual([[], 0]);
  });

  it("presses nothing, and hands off as a driver error, when the press store throws", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks, pressStore: "throw" });
    const result = await submit(world);
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      world.driverCalls.submit,
    ]).toEqual(["driver_error", 0]);
  });

  it("presses nothing, and hands off as a driver error, when the press can't be recorded", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: thanks, pressStore: "refuse" });
    const result = await submit(world);
    expect([
      result.ok && result.value.outcome === "needs_human" && result.value.reason,
      world.driverCalls.submit,
    ]).toEqual(["driver_error", 0]);
  });
});

describe("a general filler form's later pages (NS-162, ADR-0034 item 6)", () => {
  const PHONE = { source: "contact", field: "phone" } as const;
  const SECOND: GenericFormPage = {
    actionHost: HOST,
    method: "post",
    fields: [
      {
        locator: "phone",
        kind: "text",
        required: true,
        label: "Phone number",
        options: [],
        maxLength: 40,
      },
    ],
  };
  const THIRD: GenericFormPage = {
    actionHost: HOST,
    method: "post",
    fields: [
      {
        locator: "notes",
        kind: "textarea",
        required: false,
        label: "Anything else?",
        options: [],
        maxLength: null,
      },
      { ...SECOND.fields[0], locator: "mobile" } as GenericFormPage["fields"][number],
    ],
  };
  const laterPkg = () =>
    pkg({ laterPageValues: [{ key: PHONE, value: "+1 555 0100", maxUses: 2 }] });
  const asForm = (p: GenericFormPage) => async () => ({
    kind: "form" as const,
    url: `https://${HOST}/jobs/42/apply/next`,
    page: p,
  });
  // The pages each press lands on, in order; the last one repeats.
  const pagesAfter = (
    ...after: (() => Promise<
      Awaited<ReturnType<typeof thanks>> | Awaited<ReturnType<ReturnType<typeof asForm>>>
    >)[]
  ) => {
    let n = 0;
    return () => {
      const next = after[Math.min(n, after.length - 1)];
      n += 1;
      if (next === undefined) throw new Error("no page scripted");
      return next();
    };
  };
  // A stand-in for the worker's mapper: each listed field whose label names a phone takes the
  // listed phone, once a page, within its uses.
  const mapPhone: NonNullable<FakeWorld["ports"]["mapLaterPage"]> = async ({
    page,
    values,
    used,
  }) => {
    const listed = values.find((v) => v.key.source === "contact" && v.key.field === "phone");
    const fields = [];
    const missing: string[] = [];
    let taken = false;
    for (const f of page.fields) {
      const ok =
        listed !== undefined &&
        !taken &&
        /phone/i.test(f.label ?? "") &&
        (used.get("contact:phone") ?? 0) < listed.maxUses;
      if (ok) {
        taken = true;
        fields.push({ locator: f.locator, key: PHONE, optionIndex: null, value: listed.value });
      } else if (f.required) missing.push(f.locator);
    }
    return { fields, missing };
  };
  const run = async (
    world: FakeWorld,
    p: GenericApplicationPackage,
    // null: no mapper bound, as before this slice.
    mapLaterPage: FakeWorld["ports"]["mapLaterPage"] | null = mapPhone,
  ) => {
    const result = await submitApplication(
      { ...world.ports, ...(mapLaterPage === null ? {} : { mapLaterPage }) },
      { candidateId, decisionId: world.approveGeneric(p), package: p },
    );
    return result.ok && result.value.outcome === "needs_human" ? result.value.reason : null;
  };

  it("hands a later page to Paul as before when no mapper is bound", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(SECOND)) });
    const reason = await run(world, laterPkg(), null);
    expect([reason, world.driverCalls.submit]).toEqual(["no_confirmation", 1]);
  });

  it("hands a later page to Paul as before when the package lists no later-page values", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(SECOND)) });
    const reason = await run(world, pkg());
    expect([reason, world.driverCalls.submit]).toEqual(["no_confirmation", 1]);
  });

  it("fills a later page from the approved list and presses it once, recording the press first", async () => {
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: pagesAfter(asForm(SECOND), thanks),
    });
    const reason = await run(world, laterPkg());
    expect([
      reason,
      world.driverCalls.submit,
      world.generic.fills.slice(2),
      world.presses.map((p) => p.submitsBefore),
    ]).toEqual([
      "no_confirmation",
      2,
      [{ locator: "phone", kind: "text", value: "+1 555 0100", optionIndex: null }],
      [0, 1],
    ]);
  });

  it("goes on to a third page while the key has uses left", async () => {
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: pagesAfter(asForm(SECOND), asForm(THIRD), thanks),
    });
    const reason = await run(world, laterPkg());
    expect([reason, world.driverCalls.submit, world.generic.fills.at(-1)?.locator]).toEqual([
      "no_confirmation",
      3,
      "mobile",
    ]);
  });

  it("stops at a required field the list can't fill, naming it, and presses nothing more", async () => {
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: pagesAfter(asForm(SECOND), asForm(THIRD)),
    });
    const reason = await run(
      world,
      pkg({ laterPageValues: [{ key: PHONE, value: "+1 555 0100", maxUses: 1 }] }),
    );
    expect([reason, world.driverCalls.submit, world.missingFields.at(-1)]).toEqual([
      "unmapped_required",
      2,
      ["mobile"],
    ]);
  });

  it("never presses a later page that asks nothing from the list", async () => {
    const optional: GenericFormPage = {
      ...THIRD,
      fields: [THIRD.fields[0] as GenericFormPage["fields"][number]],
    };
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(optional)) });
    const reason = await run(world, laterPkg());
    expect([reason, world.driverCalls.submit]).toEqual(["no_confirmation", 1]);
  });

  it("never presses page 1 again when the site shows it after the press", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(form) });
    const reason = await run(world, laterPkg());
    expect([reason, world.driverCalls.submit]).toEqual(["no_confirmation", 1]);
  });

  it("stops after MAX_GENERIC_PAGES pages, pressing nothing more", async () => {
    // A new page each time (another locator), so only the page limit stops the run.
    let n = 0;
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: () => {
        n += 1;
        return asForm({
          ...SECOND,
          fields: [
            { ...SECOND.fields[0], locator: `phone_${n}` } as GenericFormPage["fields"][number],
          ],
        })();
      },
    });
    const reason = await run(
      world,
      pkg({ laterPageValues: [{ key: PHONE, value: "+1 555 0100", maxUses: 10 }] }),
    );
    expect([reason, world.driverCalls.submit]).toEqual(["no_confirmation", 10]);
  });

  it("hands off as a driver error, pressing nothing more, when the mapper throws", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(SECOND)) });
    const reason = await run(world, laterPkg(), async () => {
      throw new TypeError("store down");
    });
    expect([reason, world.driverCalls.submit]).toEqual(["driver_error", 1]);
  });

  it("presses nothing more once the run's time budget is spent", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const world = fakeWorld({
        genericOpen: form,
        genericSubmit: pagesAfter(asForm(SECOND)),
      });
      const reason = await run(world, laterPkg(), async (input) => {
        vi.setSystemTime(Date.now() + GENERIC_RUN_BUDGET_MS);
        return mapPhone(input);
      });
      expect([
        reason,
        world.driverCalls.submit,
        world.reports,
        world.diagnostics.at(-1)?.trace.steps.at(-1),
      ]).toEqual(["driver_error", 1, [], { step: "submit", outcome: "timed_out" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("presses nothing when the mapper answers a value the list doesn't hold", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(SECOND)) });
    const reason = await run(world, laterPkg(), async () => ({
      fields: [{ locator: "phone", key: PHONE, optionIndex: null, value: "+1 555 9999" }],
      missing: [],
    }));
    expect([reason, world.driverCalls.submit, world.presses.length]).toEqual([
      "driver_error",
      1,
      1,
    ]);
  });

  it("presses nothing when the mapper answers a key the list doesn't hold", async () => {
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(SECOND)) });
    const reason = await run(world, laterPkg(), async () => ({
      fields: [
        {
          locator: "phone",
          key: { source: "contact", field: "email" },
          optionIndex: null,
          value: "ada@example.com",
        },
      ],
      missing: [],
    }));
    expect([reason, world.driverCalls.submit]).toEqual(["driver_error", 1]);
  });

  it("counts page 1's uses too, so a key page 1 filled can't fill a later page past its maxUses", async () => {
    const FIRST_NAME = { source: "contact", field: "firstName" } as const;
    const again: GenericFormPage = {
      ...SECOND,
      fields: [
        {
          ...SECOND.fields[0],
          locator: "given_name",
          label: "First name",
        } as GenericFormPage["fields"][number],
      ],
    };
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(again)) });
    // A mapper that forgets page 1: the gateway's own count must still stop it.
    const reason = await run(
      world,
      pkg({ laterPageValues: [{ key: FIRST_NAME, value: "Ada", maxUses: 1 }] }),
      async () => ({
        fields: [{ locator: "given_name", key: FIRST_NAME, optionIndex: null, value: "Ada" }],
        missing: [],
      }),
    );
    expect([reason, world.driverCalls.submit]).toEqual(["driver_error", 1]);
  });

  it("never fills a later page whose form posts to another host", async () => {
    const elsewhere: GenericFormPage = { ...SECOND, actionHost: "collector.example.net" };
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(elsewhere)) });
    const reason = await run(world, laterPkg());
    expect([reason, world.driverCalls.submit, world.generic.fills.length]).toEqual([
      "no_confirmation",
      1,
      2,
    ]);
  });

  it("never presses page 1 again when the site shows it with a field more", async () => {
    const again: GenericFormPage = {
      ...PAGE,
      fields: [...PAGE.fields, ...SECOND.fields],
    };
    const world = fakeWorld({ genericOpen: form, genericSubmit: pagesAfter(asForm(again)) });
    const reason = await run(world, laterPkg());
    expect([reason, world.driverCalls.submit]).toEqual(["no_confirmation", 1]);
  });

  it("never presses a later page twice when the site shows it again after its press", async () => {
    const world = fakeWorld({
      genericOpen: form,
      genericSubmit: pagesAfter(asForm(SECOND), asForm(SECOND)),
    });
    const reason = await run(world, laterPkg());
    expect([reason, world.driverCalls.submit]).toEqual(["no_confirmation", 2]);
  });
});

describe("the apply.submit span for a general filler package (NS-547)", () => {
  const exporter = new InMemorySpanExporter();
  beforeAll(() => {
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
    );
  });
  afterEach(() => exporter.reset());
  afterAll(() => {
    trace.disable();
  });

  it("names the general filler's site code and the fallback tier", async () => {
    const world = fakeWorld({ genericOpen: form });
    const p = pkg();
    await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    const span = exporter.getFinishedSpans().find((s) => s.name === "apply.submit");
    expect([
      span?.attributes["northstar.apply.ats"],
      span?.attributes["northstar.apply.tier"],
    ]).toEqual(["generic", "fallback"]);
  });

  // NS-549 (ADR-0088): the verdict's proof kind goes on the submission's own span.
  const ashbyHost = "jobs.ashbyhq.com";
  const ashbyUrl = `https://${ashbyHost}/examplecorp/00000000-0000-4000-8000-000000000001/application`;
  const ashbyRun = async (visibleText: string) => {
    const world = fakeWorld({
      genericOpen: async () => ({
        kind: "form" as const,
        url: ashbyUrl,
        page: { ...PAGE, actionHost: ashbyHost },
      }),
      genericSubmit: async () => ({
        kind: "page" as const,
        url: ashbyUrl,
        shown: {
          html: "<html>after</html>",
          visibleText,
          wordsBefore: "Application\nSubmit Application",
          formGone: true,
        },
      }),
    });
    const p = pkg({
      applyUrl: ashbyUrl,
      firstPage: { ...pkg().firstPage, page: { ...PAGE, actionHost: ashbyHost } },
    });
    const result = await submitApplication(world.ports, {
      candidateId,
      decisionId: world.approveGeneric(p),
      package: p,
    });
    const proof = exporter.getFinishedSpans().find((s) => s.name === "apply.submit")?.attributes[
      "northstar.apply.proof"
    ];
    return { world, result, proof };
  };

  it("names the visible confirmation as the proof when Ashby's page confirms the submission", async () => {
    const { result, proof } = await ashbyRun(
      "Application\nSuccess\nYour application was successfully submitted.",
    );
    expect([result.ok && result.value.outcome, proof]).toEqual(["submitted", "dom"]);
  });

  it("hands the press to Paul with no proof named when the page moved on without confirming", async () => {
    const { world, result, proof } = await ashbyRun("Application\nSomething went wrong");
    expect([reasonOf(result), world.presses.length, proof]).toEqual([
      "no_confirmation",
      1,
      undefined,
    ]);
  });
});
