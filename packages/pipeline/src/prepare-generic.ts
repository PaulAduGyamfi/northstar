import { createHash } from "node:crypto";
import {
  type Db,
  readPackageInputs,
  recordPackageNeedsHuman,
  requestGenericPackageApproval,
  saveJobForm,
  transitionApplication,
} from "@northstar/db";
import {
  ApplicationId,
  accountTenantOf,
  type CandidateId,
  coverLetterFileName,
  fieldListSha256,
  type GenericFormPage,
  genericPackageSha256,
  hostedFormHost,
  ok,
  POSTAL_ADDRESS_FIELDS,
  parseGenericPackage,
  resumeFileName,
  workdayApplication,
} from "@northstar/domain";
import { buildGenericPackage, type GenericBuildInput } from "./generic.js";
import { ACCOUNT_NEEDS_YOU, accountPartFor } from "./generic-account.js";
import { GENERIC_FORM_ATS, pageQuestions } from "./generic-form-store.js";
import { genericApplyUrl } from "./generic-source.js";
import { laterPageValuesFor } from "./later-page.js";
import {
  bankByCanonical,
  basisOf,
  fieldAnswersOf,
  fileRound,
  PLACEHOLDER_ID,
  type PrepareResult,
  READY_TO_PREPARE,
  resumeFiledRound,
  resumeStop,
  withTag,
} from "./prepare.js";
import { ACCOUNT_WALL_FORMS_READY } from "./queue.js";

// The general filler's producer (NS-316 slice 8b, ADR-0034 items 4 and 5): for a queued
// application whose job has no job-site source, read its apply page once through the checked
// browser (the caller's `readPage`, the Apply Gateway's readGenericPage), map it in code
// (codePicks, checkFieldMap) from Paul's stored records only, and file the package with the Gate's
// requestGenericPackageApproval, which resolves every value again and lets no policy approve it.
// Anything it can't do is Paul's visible `package.needs_human`, with codes and counts only.
// It never types, presses or submits: the read opens and closes the page, and only the Apply
// Gateway submits, after Paul's approval.

// What the read answered, as the Apply Gateway's GenericRead gives it.
export type GenericPageRead =
  | { kind: "form"; page: GenericFormPage }
  | {
      kind: "challenge";
      portal?: "create" | "login";
      challenge?: "captcha" | "login" | "mfa" | "account";
    }
  | { kind: "not_a_form" }
  | { kind: "bad_url" }
  | { kind: "off"; what: string }
  | { kind: "held"; retryAt: Date | null };

// The read's answers that go to Paul, as `package.needs_human` codes (agreed with the progress
// words, NS-339): no page the filler may open, a challenge on the page, and a page with no form
// the filler can read. An `off` read is worded by its cause (`offCode`).
const READ_CODES = {
  bad_url: "no_apply_page",
  challenge: "page_challenge",
  not_a_form: "not_a_form",
} as const;

// What `off` names that is this machine's browser rather than a setting: no browser bound or
// named, or one that can't hold WebRTC to the checking proxy (a headless shell). The Apply
// Gateway's read and the worker both say `browser` for it.
export const NO_BROWSER_WHAT = "browser";

// An `off` read's code (robustness pass 2026-12-10, finding 9): `no_browser` when this machine
// has no browser the filler may use, so Paul sets one up; `browser_off` when sending applications
// is off or a safety switch is paused, so Paul turns it on. Turning sending on never fixes the
// first, so the two are never worded alike.
export function offCode(what: string): "no_browser" | "browser_off" {
  return what === NO_BROWSER_WHAT ? "no_browser" : "browser_off";
}

export async function prepareGenericPackage(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
  readPage: (applyUrl: string) => Promise<GenericPageRead>,
  // Only a worker with the vault and email reads can prepare deferred account steps.
  options: { accountWallsReady?: boolean; accountStepsReady?: boolean } = {},
): Promise<PrepareResult> {
  const inputs = await readPackageInputs(db, input.candidateId, input.applicationId);
  if (!inputs) return { kind: "refused", reason: "not_found" };
  if (!READY_TO_PREPARE.includes(inputs.application.status)) {
    return { kind: "refused", reason: "not_queued" };
  }
  // A crashed round already filed moves on before any stop (NS-403).
  // Only when the resume is no longer usable: otherwise the round replays as it always has.
  if (!inputs.resume?.pdfSha256) {
    const filedRound = await resumeFiledRound(db, input, inputs);
    if (filedRound !== null) return filedRound;
  }

  const reasons: Record<string, number> = {};
  const add = (code: string, n = 1) => {
    reasons[code] = (reasons[code] ?? 0) + n;
  };
  // The page's own fields join the basis, so a changed page records its needs-you line again.
  let pageSha: string | null = null;
  const needsYou = async (): Promise<PrepareResult> => {
    const basis = createHash("sha256")
      // The page is in the basis by its own hash: its stored copy (job_form, read before this run
      // stored it) is left out, so the same page records its line once.
      .update(`${basisOf({ ...inputs, form: null }, reasons)}:${pageSha ?? "no-page"}`)
      .digest("hex");
    const recorded = await recordPackageNeedsHuman(db, {
      candidateId: input.candidateId,
      applicationId: inputs.application.id,
      reasons,
      basis,
    });
    if (!recorded.ok) throw new Error("package needs-human event refused");
    return { kind: "needs_human", reasons, recorded: recorded.value.recorded };
  };

  const source = genericApplyUrl(inputs.sources);
  const workday = source && options.accountStepsReady ? workdayApplication(source) : null;
  const applyUrl = workday ?? source;
  const contact = inputs.contact;
  const pdf = inputs.resume?.pdfSha256 ?? null;
  if (applyUrl === null) add("no_apply_page");
  if (!contact) add("no_contact");
  if (!pdf) add(resumeStop(inputs));
  // Nothing is opened until the package could be built from what Paul stored.
  if (applyUrl === null || !contact || !pdf) return needsYou();

  // A job site behind an account wall whose forms Northstar can't fill yet (Workday's pages after
  // sign-in aren't recorded): Paul's own "Prepare an application" stops here with its own words,
  // registering nothing and opening nothing (reviewer).
  if (
    !workday &&
    !(options.accountWallsReady ?? ACCOUNT_WALL_FORMS_READY) &&
    accountTenantOf(applyUrl) !== null
  ) {
    add("account_wall_not_ready");
    return needsYou();
  }

  // A job site behind an account wall (ADR-0039 item 1): the tenant is registered with its own
  // address before the page is read, and a tenant Northstar can't use stops here, unopened.
  const publicRead = workday || accountTenantOf(applyUrl) ? null : await readPage(applyUrl);
  const portal =
    options.accountStepsReady &&
    publicRead?.kind === "challenge" &&
    (publicRead.challenge === "account" || publicRead.challenge === "login")
      ? publicRead.portal
      : undefined;
  const accountPart = await accountPartFor(db, {
    candidateId: input.candidateId,
    applyUrl,
    contact,
    ...(portal ? { portal } : {}),
  });
  if (accountPart.kind === "needs_you") {
    add(ACCOUNT_NEEDS_YOU);
    return needsYou();
  }

  // The authenticated application has no public first page. Approval covers
  // account creation/sign-in and the exact values available after that step.
  const read: GenericPageRead =
    (workday || portal) && accountPart.kind === "account"
      ? { kind: "form", page: { actionHost: new URL(applyUrl).host, method: "post", fields: [] } }
      : (publicRead ?? (await readPage(applyUrl)));
  if (read.kind === "held") return { kind: "held", retryAt: read.retryAt };
  // A shared board may present a check on every application page. Keep this
  // posting available for the user instead of withdrawing it on the first read.
  if (
    read.kind === "challenge" &&
    read.challenge === "captcha" &&
    !hostedFormHost(new URL(applyUrl).hostname)
  ) {
    const from = inputs.application.status === "package_ready" ? "package_ready" : "queued";
    const moved = await transitionApplication(db, {
      candidateId: input.candidateId,
      applicationId: ApplicationId.parse(inputs.application.id),
      from,
      to: "withdrawn",
      actor: "agent:apply",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${inputs.application.id}:prepare:captcha_skipped`,
      reasonCode: "captcha_skipped",
    });
    if (!moved.ok) return { kind: "move_refused", reason: moved.error.kind };
    return { kind: "skipped", reason: "captcha" };
  }
  if (read.kind !== "form") {
    add(read.kind === "off" ? offCode(read.what) : READ_CODES[read.kind]);
    return needsYou();
  }
  pageSha = fieldListSha256(read.page);
  // The page is kept with the job (NS-374 item 10), so the draft step and the typed-answer page,
  // which open no browser, find the questions it leaves for Paul. The same page stores nothing. A
  // read page fits the store's bounds (up to 200 fields, 200 characters per label or option, and
  // 5,000 choices for a dropdown, 100 otherwise, NS-496); one it refuses anyway stops here for
  // Paul, never going on as if the page were kept (its questions would never reach him).
  if (!workday && !portal) {
    const saved = await saveJobForm(db, {
      candidateId: input.candidateId,
      jobId: inputs.application.jobId,
      ats: GENERIC_FORM_ATS,
      questions: pageQuestions(read.page),
    });
    if (saved.status === "refused") {
      add("no_form");
      return needsYou();
    }
  }

  // The application's tagged address, kept for good once assigned, so a rerun builds the same
  // package (NS-248), as the deterministic producer does.
  const formContact = await withTag(
    db,
    { candidateId: input.candidateId, applicationId: inputs.application.id },
    contact,
  );
  const build = (packageId: string) => {
    const buildInput: GenericBuildInput = {
      packageId,
      applicationId: inputs.application.id,
      applyUrl,
      page: read.page,
      contact: formContact,
      address: inputs.address,
      resume: { fileName: resumeFileName(formContact, inputs.resume?.format), sha256: pdf },
      // Paul's current letter, else the one drafted for this application (NS-390), as the Gate
      // reads it; a required cover letter upload takes it.
      coverLetter:
        inputs.coverLetterSha256 === null
          ? null
          : { fileName: coverLetterFileName(formContact), sha256: inputs.coverLetterSha256 },
      school: inputs.school,
      settings: inputs.settings,
      bank: bankByCanonical(inputs),
      company: inputs.companyName,
      // This application's approved answers to its own questions (NS-374 item 10).
      fieldAnswers: fieldAnswersOf(inputs),
      account: accountPart.kind === "account" ? accountPart.account : null,
    };
    if ((workday || portal) && buildInput.account) {
      const later = laterPageValuesFor(inputs.settings, []);
      for (const field of ["firstName", "lastName", "email", "phone"] as const) {
        const value = formContact[field];
        if (value) later.push({ key: { source: "contact", field }, value, maxUses: 1 });
      }
      for (const field of POSTAL_ADDRESS_FIELDS) {
        const value = inputs.address?.[field];
        if (value) later.push({ key: { source: "address", field }, value, maxUses: 1 });
      }
      later.push({
        key: { source: "file", file: "resume" },
        value: buildInput.resume.fileName,
        maxUses: 1,
      });
      const parsed = parseGenericPackage({
        packageId,
        applicationId: inputs.application.id,
        ats: "generic",
        applyUrl,
        contact: formContact,
        resume: buildInput.resume,
        account: buildInput.account,
        firstPage: { page: read.page, fields: [] },
        laterPageValues: later,
      });
      if (!parsed.ok) return parsed;
      return ok({ package: parsed.value, sha256: genericPackageSha256(parsed.value) });
    }
    const built = buildGenericPackage(buildInput);
    if (!built.ok) return built;
    // The later-page list (NS-162 slice 2): Paul's plain settings page 1 didn't use, so the same
    // page and records give the same list, and both builds the same hash.
    const later = laterPageValuesFor(inputs.settings, built.value.package.firstPage.fields);
    if (later.length === 0) return built;
    const parsed = parseGenericPackage({ ...built.value.package, laterPageValues: later });
    if (!parsed.ok) return parsed;
    return ok({ package: parsed.value, sha256: genericPackageSha256(parsed.value) });
  };

  const draft = build(PLACEHOLDER_ID);
  if (!draft.ok) {
    if (draft.error.kind === "NeedsHuman") {
      for (const [code, n] of Object.entries(draft.error.reasons)) add(code, n);
    } else add("invalid_package", Math.max(1, draft.error.fields.length));
    return needsYou();
  }

  return fileRound(
    db,
    input,
    inputs,
    draft.value.sha256,
    (code) => {
      add(code);
      return needsYou();
    },
    async (packageId) => {
      // The same page and records under the package's own id: it can't stop for Paul now.
      const built = build(packageId);
      if (!built.ok) throw new Error("generic package changed between its two builds");
      const filed = await requestGenericPackageApproval(db, {
        candidateId: input.candidateId,
        package: built.value.package,
        actor: "system",
        idempotencyKey: `package:${packageId}`,
      });
      return { sha256: built.value.sha256, filed };
    },
  );
}
