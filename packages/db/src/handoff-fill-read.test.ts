import { randomUUID } from "node:crypto";
import {
  CandidateId,
  type GenericApplicationPackage,
  genericPackageSha256,
  UNDO_WINDOW_MS,
} from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handoffFillTarget, readHandoffFill } from "./application-package-read.js";
import { applySubmission, applySubmissionPress } from "./apply-schema.js";
import { decideApprovals, requestApproval } from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { applyHandoff, applyHandoffDone } from "./handoff-schema.js";
import { createTestDb, seedApplication, setGateClock } from "./test/pglite.js";

// The pre-fill read for a general filler handoff (NS-411, ADR-0051) on PGlite: the approved
// package's labelled first-page values, served only under readHandoffPackage's own checks.
// Synthetic people, companies and example.com addresses.

const NOW = new Date("2026-12-10T12:00:00Z");
const APPLY_URL = "https://careers.example.com/jobs/42/apply";
const CONTACT = {
  firstName: "Ada",
  lastName: "Example",
  email: "ada@example.com",
  phone: "+1 555 0100",
};

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "needs_human");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, NOW);
});

afterEach(async () => {
  await close();
});

// A first page with one field of each kind, and the map Paul approved for it.
function genericPackage(applyUrl = APPLY_URL): GenericApplicationPackage {
  return {
    packageId: randomUUID(),
    applicationId,
    ats: "generic",
    applyUrl,
    contact: CONTACT,
    resume: { fileName: "Ada-Example-resume.pdf", sha256: "a".repeat(64) },
    firstPage: {
      page: {
        actionHost: new URL(applyUrl).hostname,
        method: "post",
        fields: [
          {
            locator: "first",
            kind: "text",
            required: true,
            label: "First name",
            options: [],
            maxLength: 100,
          },
          {
            locator: "why",
            kind: "textarea",
            required: true,
            label: "Why this role?",
            options: [],
            maxLength: 500,
          },
          {
            locator: "auth",
            kind: "select",
            required: true,
            label: "Are you authorized to work here?",
            options: ["Yes", "No"],
            maxLength: null,
          },
          {
            locator: "move",
            kind: "radio_group",
            required: true,
            label: "Willing to relocate?",
            options: ["Yes", "No"],
            maxLength: null,
          },
          {
            locator: "cv",
            kind: "file",
            required: true,
            label: "Resume",
            options: [],
            maxLength: null,
          },
          {
            locator: "nolabel",
            kind: "text",
            required: false,
            label: null,
            options: [],
            maxLength: null,
          },
          {
            locator: "where",
            kind: "combobox",
            required: false,
            label: "Location",
            options: [],
            maxLength: null,
          },
          {
            locator: "sites",
            kind: "checkbox_group",
            required: false,
            label: "Where did you hear?",
            options: ["Friend"],
            maxLength: null,
          },
        ],
      },
      fields: [
        {
          locator: "first",
          key: { source: "contact", field: "firstName" },
          optionIndex: null,
          value: "Ada",
        },
        {
          locator: "why",
          key: { source: "answer", code: "why-this-role" },
          optionIndex: null,
          value: "I build tools.",
        },
        {
          locator: "auth",
          key: { source: "setting", field: "work_authorization", qualifier: "United States" },
          optionIndex: 0,
          value: "Yes",
        },
        {
          locator: "move",
          key: { source: "setting", field: "willing_to_relocate", qualifier: null },
          optionIndex: 1,
          value: "No",
        },
        {
          locator: "cv",
          key: { source: "file", file: "resume" },
          optionIndex: null,
          value: "Ada-Example-resume.pdf",
        },
        {
          locator: "nolabel",
          key: { source: "contact", field: "email" },
          optionIndex: null,
          value: "ada@example.com",
        },
        {
          locator: "where",
          key: { source: "setting", field: "current_location", qualifier: null },
          optionIndex: null,
          value: "Springfield",
        },
        {
          locator: "sites",
          key: { source: "setting", field: "referral_source", qualifier: null },
          optionIndex: 0,
          value: "Friend",
        },
      ],
    },
    laterPageValues: [
      {
        key: { source: "setting", field: "notice_period", qualifier: null },
        value: "Two weeks",
        maxUses: 1,
      },
    ],
  };
}

// Files and stores the package, approves it (past the undo window unless told not to) and opens a
// handoff for a submission under that decision, as the Apply Gateway records one.
async function handoffFor(
  p: GenericApplicationPackage,
  opts: {
    reason?: string;
    pressed?: boolean;
    pastUndo?: boolean;
    // The body stored behind the request, when a test needs it to differ from what was approved.
    stored?: GenericApplicationPackage;
    stage?: "form" | "account";
  } = {},
): Promise<string> {
  const sha = genericPackageSha256(p);
  const requested = await requestApproval(db, {
    candidateId,
    kind: "application_package",
    subject: `application_package:${p.packageId}`,
    contentSha256: sha,
    facts: null,
    actor: "system",
    idempotencyKey: randomUUID(),
  });
  if (!requested.ok) throw new Error(requested.error.kind);
  await db.insert(genericApplicationPackage).values({
    candidateId,
    requestId: requested.value.requestId,
    applicationId,
    contentSha256: sha,
    package: (opts.stored ?? p) as never,
  });
  const decided = await decideApprovals(db, {
    candidateId,
    requestIds: [requested.value.requestId],
    decision: "approve",
  });
  const outcome = decided.ok ? decided.value[0]?.result : undefined;
  if (!outcome?.ok) throw new Error("not approved");
  if (opts.pastUndo !== false) await setGateClock(db, new Date(NOW.getTime() + UNDO_WINDOW_MS));
  const [sub] = await db
    .insert(applySubmission)
    .values({
      candidateId,
      applicationId,
      decisionId: outcome.value.decisionId,
      ats: "generic",
      requisitionKey: `generic:${randomUUID()}`,
      idempotencyKey: `application:${applicationId}:submit:${randomUUID()}`,
      status: "needs_human",
      reason: opts.reason ?? "captcha",
      startedAt: NOW,
      finishedAt: NOW,
    })
    .returning({ id: applySubmission.id });
  if (opts.pressed) {
    await db
      .insert(applySubmissionPress)
      .values({ submissionId: sub?.id ?? "", candidateId, pressedAt: NOW });
  }
  const [h] = await db
    .insert(applyHandoff)
    .values({
      candidateId,
      submissionId: sub?.id ?? "",
      applyUrl: p.applyUrl,
      createdAt: NOW,
      stage: opts.stage ?? "form",
    })
    .returning({ id: applyHandoff.id });
  return h?.id ?? "";
}

describe("readHandoffFill for a general filler handoff", () => {
  it("serves the labelled text, list and radio values Paul approved, with the contact and where to fill", async () => {
    const handoffId = await handoffFor(genericPackage());
    expect(await readHandoffFill(db, candidateId, handoffId)).toEqual({
      ok: true,
      value: {
        kind: "by_label",
        fill: {
          handoffId,
          applicationId,
          fillAt: { host: "careers.example.com", pathPrefix: "" },
          contact: CONTACT,
          entries: [
            { label: "First name", value: "Ada" },
            { label: "Why this role?", value: "I build tools." },
            { label: "Are you authorized to work here?", value: "Yes" },
            { label: "Willing to relocate?", value: "No" },
          ],
          files: {
            resume: { fileName: "Ada-Example-resume.pdf", sha256: "a".repeat(64) },
            coverLetter: null,
          },
        },
      },
    });
  });

  it("names the cover letter Paul approved with the package by its hash (NS-523)", async () => {
    const letter = { fileName: "Ada-Example-cover-letter.pdf", sha256: "c".repeat(64) };
    const base = genericPackage();
    // A first-page field takes the letter, as a package with one must have.
    const withLetter: GenericApplicationPackage = {
      ...base,
      coverLetter: letter,
      firstPage: {
        page: {
          ...base.firstPage.page,
          fields: [
            ...base.firstPage.page.fields,
            {
              locator: "letter",
              kind: "file",
              required: false,
              label: "Cover letter",
              options: [],
              maxLength: null,
            },
          ],
        },
        fields: [
          ...base.firstPage.fields,
          {
            locator: "letter",
            key: { source: "file", file: "cover_letter" },
            optionIndex: null,
            value: letter.fileName,
          },
        ],
      },
    };
    const handoffId = await handoffFor(withLetter);
    const read = await readHandoffFill(db, candidateId, handoffId);
    expect(read.ok && read.value.kind === "by_label" ? read.value.fill.files : null).toEqual({
      resume: { fileName: "Ada-Example-resume.pdf", sha256: "a".repeat(64) },
      coverLetter: letter,
    });
  });

  it("holds an Ashby handoff to the posting's own path, since that host serves every company", async () => {
    const page = "https://jobs.ashbyhq.com/acme/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d/application";
    const handoffId = await handoffFor(genericPackage(page));
    const read = await readHandoffFill(db, candidateId, handoffId);
    expect(read.ok && read.value.kind === "by_label" ? read.value.fill.fillAt : null).toEqual({
      host: "jobs.ashbyhq.com",
      pathPrefix: "/acme/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d",
    });
  });

  it("refuses a stop where the form may have gone out", async () => {
    const handoffId = await handoffFor(genericPackage(), {
      reason: "no_confirmation",
      pressed: true,
    });
    expect(await readHandoffFill(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "MayHaveGone" },
    });
  });

  it("refuses a handoff Paul already closed", async () => {
    const handoffId = await handoffFor(genericPackage());
    await db
      .insert(applyHandoffDone)
      .values({ candidateId, handoffId, outcome: "gave_up", doneAt: NOW });
    expect(await readHandoffFill(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "Closed" },
    });
  });

  it("refuses while the approval isn't effective yet, naming the Gate's reason only", async () => {
    const handoffId = await handoffFor(genericPackage(), { pastUndo: false });
    expect(await readHandoffFill(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "NotApproved", reason: "UndoWindowOpen" },
    });
  });

  it("refuses a stored package that doesn't hash to what the Gate pinned", async () => {
    const p = genericPackage();
    // The request pins this package's hash, but the stored body names another apply page.
    const handoffId = await handoffFor(p, {
      stored: { ...p, applyUrl: "https://careers.example.com/other" },
    });
    expect(await readHandoffFill(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "Changed" },
    });
  });

  // The security review: a general filler run may have sent page 1 before a challenge or a later
  // page's question, so any recorded press refuses the fill, whatever the reason.
  it.each(["captcha", "unmapped_required", "form_changed"])(
    "refuses a %s stop once submit was pressed",
    async (reason) => {
      const handoffId = await handoffFor(genericPackage(), { reason, pressed: true });
      expect(await readHandoffFill(db, candidateId, handoffId)).toEqual({
        ok: false,
        error: { kind: "MayHaveGone" },
      });
    },
  );

  it("refuses an account step's stop: nothing is filled before the form opens", async () => {
    const handoffId = await handoffFor(genericPackage(), { reason: "account", stage: "account" });
    expect(await readHandoffFill(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "AccountStage" },
    });
  });

  it("refuses a package for another application than the handoff's", async () => {
    const handoffId = await handoffFor({ ...genericPackage(), applicationId: randomUUID() });
    expect(await readHandoffFill(db, candidateId, handoffId)).toEqual({
      ok: false,
      error: { kind: "Changed" },
    });
  });

  it("reads another candidate's handoff as not found", async () => {
    const handoffId = await handoffFor(genericPackage());
    const other = await seedApplication(db, "needs_human");
    expect(await readHandoffFill(db, CandidateId.parse(other.candidateId), handoffId)).toEqual({
      ok: false,
      error: { kind: "NotFound" },
    });
  });
});

describe("handoffFillTarget", () => {
  it("gives the host alone off Ashby, the posting's path on it, and nothing for a URL the filler never opens", () => {
    expect([
      handoffFillTarget("https://careers.example.com/jobs/1"),
      handoffFillTarget(
        "https://jobs.ashbyhq.com/acme/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d/application",
      ),
      handoffFillTarget("https://jobs.ashbyhq.com/acme"),
      handoffFillTarget(
        "https://jobs.ashbyhq.com./acme/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d/application",
      ),
      handoffFillTarget("http://careers.example.com/jobs/1"),
      handoffFillTarget("https://127.0.0.1/jobs/1"),
    ]).toEqual([
      { host: "careers.example.com", pathPrefix: "" },
      { host: "jobs.ashbyhq.com", pathPrefix: "/acme/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d" },
      null,
      { host: "jobs.ashbyhq.com", pathPrefix: "/acme/0b9c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d" },
      null,
      null,
    ]);
  });
});
