import { randomUUID } from "node:crypto";
import {
  CandidateId,
  type GenericApplicationPackage,
  type GenericFormPage,
  ORACLE_EMAIL_LOCATOR,
  oracleEmailPage,
} from "@northstar/domain";
import { describe, expect, it } from "vitest";
import type { PageState } from "./driver.js";
import { type FillOnlyPorts, fillOnlyApplication } from "./fill-only.js";
import type { GenericPageState } from "./generic-driver.js";
import { fillOnlyPress } from "./steps.js";
import { type FakeWorld, fakeWorld } from "./test/fakes.js";
import { APPLY_URLS, FORMS, makePackage, RESUME, sha } from "./test/fixtures.js";

// Fill-only runs (NS-459): the normal path up to the final press and no further. Synthetic data
// only. Each test runs against the fakes' full world, but hands fill-only only the ports its type
// allows, then checks nothing a submission does happened: no Gate, claim, press, move or handoff.

const candidateId = CandidateId.parse(randomUUID());
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]);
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
    { locator: "cv", kind: "file", required: true, label: "Resume", options: [], maxLength: null },
  ],
};

const generic = (over: Partial<GenericApplicationPackage> = {}): GenericApplicationPackage => ({
  packageId: randomUUID(),
  applicationId: randomUUID(),
  ats: "generic",
  applyUrl: `https://${HOST}/jobs/42/apply`,
  contact: { firstName: "Ada", lastName: "Example", email: "ada@example.com", phone: null },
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
      { locator: "cv", key: { source: "file", file: "resume" }, optionIndex: null, value: "x.pdf" },
    ],
  },
  laterPageValues: [],
  ...over,
});

const greenhouseForm = async (): Promise<PageState> => ({
  kind: "form",
  url: APPLY_URLS.greenhouse,
  fields: FORMS.greenhouse,
});
const genericForm = async (): Promise<GenericPageState> => ({
  kind: "form",
  url: `https://${HOST}/jobs/42/apply`,
  page: PAGE,
});
// A submit the drivers would answer with, if they were ever let through to the click.
const thanks = async (): Promise<GenericPageState> => ({ kind: "page", url: `https://${HOST}/x` });

// Only the ports fill-only's type allows: the files and the browser.
const portsOf = (world: FakeWorld): FillOnlyPorts => ({
  readFile: world.ports.readFile,
  openDriver: world.ports.openDriver,
  ...(world.ports.openGenericDriver ? { openGenericDriver: world.ports.openGenericDriver } : {}),
});

// Everything a submission writes or asks, which a fill-only run must leave untouched.
const sideEffects = (world: FakeWorld) => ({
  clicks: world.driverCalls.submit,
  submissions: world.submissions.length,
  presses: world.presses.length,
  proofs: world.proofs.length,
  status: world.status(),
  checks: world.checks,
  reports: world.reports.length,
  stages: world.stages,
});
const UNTOUCHED = {
  clicks: 0,
  submissions: 0,
  presses: 0,
  proofs: 0,
  status: "awaiting_approval",
  checks: [],
  reports: 0,
  stages: [],
};

describe("fillOnlyPress", () => {
  it("always throws, so a drive handed it can never reach a click", async () => {
    await expect(fillOnlyPress()).rejects.toThrow("fill-only: stopped before the press");
  });
});

describe("fillOnlyApplication", () => {
  it("fills a Greenhouse package and stops before the press, pressing and recording nothing", async () => {
    const world = fakeWorld({
      open: greenhouseForm,
      submit: async () => ({
        kind: "page",
        url: APPLY_URLS.greenhouse,
        html: "",
        visibleText: "",
        screenshotPng: PNG,
      }),
      screenshot: async () => PNG,
    });
    const result = await fillOnlyApplication(portsOf(world), {
      candidateId,
      package: makePackage("greenhouse"),
    });
    expect(result).toEqual({
      ok: true,
      value: {
        outcome: "filled",
        filled: {
          steps: [
            { step: "open", outcome: "done" },
            { step: "fill", outcome: "done" },
            { step: "submit", outcome: "done" },
          ],
          screenshotPng: PNG,
        },
      },
    });
    expect(sideEffects(world)).toEqual(UNTOUCHED);
  });

  it("fills a general filler package and stops before the press, pressing and recording nothing", async () => {
    const world = fakeWorld({ genericOpen: genericForm, genericSubmit: thanks });
    const result = await fillOnlyApplication(portsOf(world), { candidateId, package: generic() });
    expect(result.ok && result.value.outcome).toBe("filled");
    expect(world.generic.hosts).toEqual([HOST]);
    expect(sideEffects(world)).toEqual(UNTOUCHED);
    // The browser is closed whatever happens.
    expect(world.driverCalls.close).toBe(1);
  });

  it("stops where a submission would hand off, with the same reason, before any value is typed", async () => {
    const changed: GenericFormPage = { ...PAGE, fields: PAGE.fields.slice(0, 1) };
    const world = fakeWorld({
      genericOpen: async () => ({
        kind: "form",
        url: `https://${HOST}/jobs/42/apply`,
        page: changed,
      }),
      genericSubmit: thanks,
    });
    const result = await fillOnlyApplication(portsOf(world), { candidateId, package: generic() });
    expect(result.ok && result.value.outcome === "stopped" && result.value.reason).toBe(
      "form_changed",
    );
    expect(sideEffects(world)).toEqual(UNTOUCHED);
  });

  it("reports a challenge on the page as the challenge, with nothing typed or pressed", async () => {
    const world = fakeWorld({
      genericOpen: async () => ({ kind: "challenge", challenge: "captcha" }),
    });
    const result = await fillOnlyApplication(portsOf(world), { candidateId, package: generic() });
    expect(result.ok && result.value.outcome === "stopped" && result.value.reason).toBe("captcha");
    expect(sideEffects(world)).toEqual(UNTOUCHED);
  });

  it("names a driver error's cause by the error's class, never its message", async () => {
    const world = fakeWorld({
      genericOpen: async () => {
        throw new Error("typed value: ada@example.com");
      },
    });
    const result = await fillOnlyApplication(portsOf(world), { candidateId, package: generic() });
    expect(result.ok && result.value.outcome === "stopped" && result.value.cause).toBe("Error");
  });

  it("never opens a package with an account step, which would press on the employer's site", async () => {
    const world = fakeWorld({ genericOpen: genericForm, genericSubmit: thanks });
    const result = await fillOnlyApplication(portsOf(world), {
      candidateId,
      package: generic({
        account: {
          tenantKey: "generic:careers.example.com",
          mode: "create",
          email: "test@example.com",
          noticeSha256: null,
        },
      }),
    });
    expect([result, world.driverCalls.open]).toEqual([
      { ok: false, error: { kind: "AccountStep" } },
      0,
    ]);
  });

  it("never opens an Oracle package, whose email step's Next sends a code email", async () => {
    const oracleHost = "acme.fa.us2.oraclecloud.com";
    const world = fakeWorld({ genericOpen: genericForm, genericSubmit: thanks });
    const result = await fillOnlyApplication(portsOf(world), {
      candidateId,
      package: generic({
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
      }),
    });
    expect([result, world.driverCalls.open]).toEqual([
      { ok: false, error: { kind: "OracleEmailStep" } },
      0,
    ]);
  });

  it("refuses a package whose resume no longer hashes to the one it names, opening nothing", async () => {
    const world = fakeWorld({ genericOpen: genericForm, genericSubmit: thanks });
    const result = await fillOnlyApplication(portsOf(world), {
      candidateId,
      package: generic({ resume: { fileName: "x.pdf", sha256: "0".repeat(64) } }),
    });
    expect([result, world.driverCalls.open]).toEqual([
      { ok: false, error: { kind: "FileChanged", file: "resume" } },
      0,
    ]);
  });

  it("refuses a Greenhouse package whose posting id isn't the apply URL's, opening nothing", async () => {
    const world = fakeWorld({ open: greenhouseForm });
    const result = await fillOnlyApplication(portsOf(world), {
      candidateId,
      package: makePackage("greenhouse", { postingId: "999" }),
    });
    expect([result, world.driverCalls.open]).toEqual([
      { ok: false, error: { kind: "PostingMismatch" } },
      0,
    ]);
  });
});
