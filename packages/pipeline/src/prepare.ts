import { createHash } from "node:crypto";
import {
  type ApplicationFile,
  assignTag,
  type Db,
  extraFileFields,
  type JobFormQuestion,
  type PackageInputs,
  type RequestError,
  type RequestResult,
  readPackageInputs,
  readPackageRounds,
  readPipelineState,
  readPlainEmail,
  recordPackageNeedsHuman,
  transitionApplication,
} from "@northstar/db";
import {
  ApplicationId,
  type ApplicationPackage,
  type ApplicationStatus,
  BY_HAND_REASON,
  type CandidateId,
  type ContactDetails,
  classifyQuestion,
  coverLetterFileName,
  extraFileName,
  generateMailTag,
  greenhouseSourceOf,
  handApplyUrlOf,
  isTaggableAddress,
  oracleApplyUrlOf,
  type PackageFile,
  type Result,
  resumeFileName,
  taggedAddress,
} from "@northstar/domain";
import type { ConfirmedMatch } from "@northstar/profile";
import {
  type AssemblyInput,
  assemblePackage,
  type BankEntry,
  type DraftableQuestion,
  draftableQuestions,
  manualQuestions,
  type Unanswered,
} from "./assemble.js";
import { type ConfirmPort, confirmedFor, worthConfirming } from "./confirm.js";
import { filePackage } from "./file.js";
import { type FormQuestions, formQuestions } from "./form.js";
import { genericDraftable, genericMissingSettings, type MapContext } from "./generic.js";
import { GENERIC_FORM_ATS, storedPage } from "./generic-form-store.js";
import { genericApplyUrl } from "./generic-source.js";

// The caller that turns one queued application into a filed package (NS-227 slice 6,
// APPLY-001/006, ADR-0023): plain code, no model or network. It reads every input from storage,
// assembles, and either files with the Gate and moves the application to awaiting_approval, or
// records why Paul is needed. It never submits: only the Apply Gateway does, after the Gate.

export type PrepareResult =
  | { kind: "refused"; reason: "not_found" | "not_queued" }
  // The job site asked for a CAPTCHA, so Northstar withdrew the application cleanly.
  | { kind: "skipped"; reason: "captcha" }
  // A job with no job-site source but a page the general filler may open (NS-316 slice 8b): the
  // caller prepares it with prepareGenericPackage instead, in the browser pool. Nothing recorded.
  | { kind: "generic" }
  // An Oracle Recruiting Cloud posting (NS-391 slice 4b): `prepareApplication` hands it to
  // prepareOraclePackage, which opens nothing. Nothing recorded.
  | { kind: "oracle" }
  // The general filler's read was held back by the apply host's breaker: try again later.
  | { kind: "held"; retryAt: Date | null }
  | { kind: "needs_human"; reasons: Record<string, number>; recorded: boolean }
  | {
      kind: "filed";
      packageId: string;
      // The filed package's hash (packageSha256), the one the Gate request pins: its submission
      // round is named by it (NS-280 slice 2).
      packageSha256: string;
      requestId: string;
      // A policy Paul set approved it as it was filed (APPLY-004); otherwise it waits in his queue.
      autoApproved: boolean;
      // A rerun after a crash found the request already decided: Paul's own approval or rejection.
      decision: "approved" | "rejected" | null;
      replayed: boolean;
    }
  // A crashed round whose inputs changed since had already filed its package (NS-374 finding 4):
  // the application moved on to awaiting_approval with that round's stored package, and its
  // waiting request is the one Paul decides. Nothing new was filed.
  // A crashed round's own stored package, of whichever kind was filed (the round's, not this run's).
  | {
      kind: "resumed";
      packageId: string;
      packageSha256: string;
      packageKind: "deterministic" | "generic";
    }
  // The Gate refused the request, or a status move was refused: the error's kind only. The caller
  // (the worker, #230) turns these into a dead letter, so they are never silently dropped.
  | { kind: "file_refused" | "move_refused"; reason: string };

// The package's hash covers its own id, so the id can't come from a hash that contains it: the
// content is hashed once under this fixed stand-in (a version 4 UUID), and the id derived from that.
export const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

// The package's id from its application, its round and its content: a version 8 (custom) UUID from
// the hash, so the same inputs in the same round give the same id and a rerun replays the first
// Gate request. A new round (after Paul rejected a package) gets a new id even for the same content.
export function packageIdFor(applicationId: string, round: number, contentSha256: string): string {
  const hex = sha256(`${applicationId}:${round}:${contentSha256}`).slice(0, 32).split("");
  hex[12] = "8";
  // RFC 9562 variant: the top two bits of this digit are 10.
  hex[16] = ((Number.parseInt(hex[16] ?? "0", 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// Why a package has no resume to send (NS-403): the job's newest tailoring was refused because
// the page failed its own check (`invalid_resume`), or there is no usable version yet.
export function resumeStop(inputs: Pick<PackageInputs, "resumeRefused">): string {
  return inputs.resumeRefused ? "invalid_resume" : "no_resume_file";
}

// What the resume is called on the form: in packages/domain since NS-316 slice 6, so the Apply
// Gateway names a generic upload the same way; re-exported under its old name.
export { resumeFileName };

// Statuses the caller works from: queued, or package_ready left by a run that crashed after filing.
export const READY_TO_PREPARE: readonly string[] = ["queued", "package_ready"];

export async function preparePackage(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
  // Told the questions an answer drafter may draft for when assembly stops for Paul (NS-281 slice
  // 3c). Called in this process only; each carries the canonical wording, never the label.
  onDraftable?: (questions: DraftableQuestion[]) => void,
  // The question-confirm step (NS-374 item 10): the model's pick for a required question code
  // left new. Unbound (no Claude key, or a test), every question is matched by code alone.
  options: { confirm?: ConfirmPort } = {},
): Promise<PrepareResult> {
  const inputs = await readPackageInputs(db, input.candidateId, input.applicationId);
  if (!inputs) return { kind: "refused", reason: "not_found" };
  if (!READY_TO_PREPARE.includes(inputs.application.status))
    return { kind: "refused", reason: "not_queued" };
  // Only when the resume is no longer usable: otherwise the round replays as it always has.
  if (!inputs.resume?.pdfSha256) {
    const filedRound = await resumeFiledRound(db, input, inputs);
    if (filedRound !== null) return filedRound;
  }

  // A site Paul applies to himself (NS-393), or since NS-477 a Copilot page (headless sending is
  // frozen to Greenhouse, Ashby and Lever): Northstar never opens it, so no form is read and
  // nothing is filed with the Gate. Once his contact and this job's resume are ready, it stops
  // for him with `apply_by_hand`, and the extension fills the form. The same rule the queue asks
  // (`preparableKind`).
  if (handApplyUrlOf(inputs.sources) !== null) {
    // A round a crash left at package_ready, filed for a site frozen since (NS-477): a stored
    // package moves on to wait for Paul as before (the gateway refuses to send it headless), and a
    // round never filed goes back to queued, so the stop below leaves "I applied" a move to make.
    if (inputs.application.status === "package_ready") {
      const resumed = await resumeFiledRound(db, input, inputs);
      if (resumed !== null) return resumed;
      const rounds = await readPackageRounds(db, input.candidateId, inputs.application.id);
      if (rounds.lastPackageId !== null) {
        const requeued = await transitionApplication(db, {
          candidateId: input.candidateId,
          applicationId: ApplicationId.parse(inputs.application.id),
          from: "package_ready",
          to: "queued",
          actor: "system",
          reason: "",
          inputsSummary: "",
          links: [],
          reasonCode: "inputs_changed",
          // fileRound's own key for that round's requeue, so either path makes it once.
          idempotencyKey: `application:${inputs.application.id}:package:${rounds.lastPackageId}:requeued`,
        });
        if (!requeued.ok) return { kind: "move_refused", reason: requeued.error.kind };
      }
    }
    const reasons: Record<string, number> = {};
    if (!inputs.contact) reasons.no_contact = 1;
    if (!inputs.resume?.pdfSha256) reasons[resumeStop(inputs)] = 1;
    if (Object.keys(reasons).length === 0) reasons[BY_HAND_REASON] = 1;
    const recorded = await recordPackageNeedsHuman(db, {
      candidateId: input.candidateId,
      applicationId: inputs.application.id,
      reasons,
      basis: basisOf(inputs, reasons),
    });
    if (!recorded.ok) throw new Error("package needs-human event refused");
    return { kind: "needs_human", reasons, recorded: recorded.value.recorded };
  }

  // An Oracle posting: its own producer, from Paul's stored data alone (NS-391 slice 4b). The same
  // rule the queue asks (`preparableKind`).
  if (oracleApplyUrlOf(inputs.sources) !== null) return { kind: "oracle" };

  // No job-site source but a page the general filler may open: its own producer (slice 8b).
  if (genericApplyUrl(inputs.sources) !== null) return { kind: "generic" };

  const reasons: Record<string, number> = {};
  const add = (code: string, n = 1) => {
    reasons[code] = (reasons[code] ?? 0) + n;
  };

  // Only Greenhouse has stored forms (slice 1), so the package goes through its Greenhouse source.
  // The same rule the queue asks (NS-380, `preparableKind`), so they never disagree.
  const source = greenhouseSourceOf(inputs.sources);
  const form = inputs.form?.ats === "greenhouse" ? inputs.form : null;
  const contact = inputs.contact;
  const pdf = inputs.resume?.pdfSha256 ?? null;
  if (!source) add("no_ats_source");
  if (!form) add("no_form");
  if (!contact) add("no_contact");
  if (!pdf) add(resumeStop(inputs));
  const disclosureReview = form?.questions.some((q) => q.disclosureReview);
  if (disclosureReview) add("required_disclosure");
  const fields = form && !disclosureReview ? formQuestions(form.questions) : null;
  // assemblePackage doesn't see these two: they must stop the package here (slice 4).
  if (fields?.phoneRequired && contact && contact.phone === null) add("no_phone");
  // A required upload stops the package until Paul adds its file (#794 item 11).
  const attached = new Set(
    form
      ? (
          extraFilesFor(form.questions, inputs, contact ?? PLACEHOLDER_CONTACT).extraFiles ?? []
        ).map((f) => f.field)
      : [],
  );
  const missingFiles = fields?.unsupported.filter((u) => !attached.has(u.fieldName)) ?? [];
  if (missingFiles.length > 0) add("file_upload", missingFiles.length);

  // The form gets the application's tagged address (VER-007), so its mail links by tag first,
  // unless Paul chose his plain address (NS-479), when `withTag` gives it back untagged. The tag
  // is assigned once the package's inputs are complete (even if assembly then stops for Paul) and
  // kept for good, so a rerun builds the same package; a stored address with its own `+` part
  // goes out as it is (tags never stack).
  const buildable = Boolean(source?.postingId && form && contact && pdf && fields);
  const formContact =
    buildable && contact
      ? await withTag(
          db,
          { candidateId: input.candidateId, applicationId: inputs.application.id },
          contact,
        )
      : contact;

  const bank = bankByCanonical(inputs);
  const build = (
    packageId: string,
    confirmed?: ReadonlyMap<string, ConfirmedMatch>,
  ): AssemblyInput | null =>
    source?.postingId && form && formContact && pdf && fields
      ? {
          packageId,
          applicationId: inputs.application.id,
          ats: "greenhouse",
          postingId: source.postingId,
          applyUrl: source.url,
          company: inputs.companyName,
          contact: formContact,
          resume: { fileName: resumeFileName(formContact, inputs.resume?.format), sha256: pdf },
          coverLetter: letterFor(fields, inputs, formContact),
          coverLetterRequired: fields.coverLetterRequired,
          ...extraFilesFor(form.questions, inputs, formContact),
          questions: fields.questions,
          settings: inputs.settings,
          bank,
          fieldAnswers: fieldAnswersOf(inputs),
          fit: inputs.fit,
          formSeenBefore: inputs.formSeenBefore,
          ...(confirmed === undefined ? {} : { confirmed }),
        }
      : null;

  // The model's picks (NS-374 item 10), asked once for this run so both builds of the round agree,
  // and only when they could let the package go to Paul: nothing else stops it, and every question
  // code left unanswered is one the confirm step may place. Otherwise no call is paid for.
  const confirmed = await picksFor(build(PLACEHOLDER_ID), reasons, bank, options.confirm);

  const draftInput = build(PLACEHOLDER_ID, confirmed);
  const draft = draftInput ? assemblePackage(draftInput) : null;
  if (draft && !draft.ok) {
    if (draft.error.kind === "NeedsHuman") {
      for (const u of draft.error.unanswered) add(u.reason);
      if (onDraftable && draftInput) {
        const draftable = draftableQuestions(draftInput, draft.error.unanswered, {
          unmatched: true,
        });
        if (draftable.length > 0) onDraftable(draftable);
      }
    } else add("invalid_package", Math.max(1, draft.error.fields.length));
  }
  const needsYou = async (): Promise<PrepareResult> => {
    const recorded = await recordPackageNeedsHuman(db, {
      candidateId: input.candidateId,
      applicationId: inputs.application.id,
      reasons,
      basis: basisOf(inputs, reasons),
    });
    if (!recorded.ok) throw new Error("package needs-human event refused");
    return { kind: "needs_human", reasons, recorded: recorded.value.recorded };
  };
  if (!draft?.ok) {
    // Only an unbuilt input can leave no draft, and each one added its reason above.
    if (Object.keys(reasons).length === 0) add("invalid_package");
    return needsYou();
  }
  if (Object.keys(reasons).length > 0) return needsYou();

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
      // The same package under its own id: the content is unchanged, so this can't fail.
      const finalInput = build(packageId, confirmed);
      const assembled = finalInput ? assemblePackage(finalInput) : null;
      if (!assembled?.ok) throw new Error("package changed between its two builds");
      const filed = await filePackage(db, input.candidateId, assembled.value);
      return { sha256: assembled.value.sha256, filed };
    },
  );
}

// The confirm step's picks, or nothing: called only when every question assembly left unanswered
// is `not_matched` and worth confirming, and no other reason already stops the package.
async function picksFor(
  plain: AssemblyInput | null,
  reasons: Record<string, number>,
  bank: ReadonlyMap<string, BankEntry>,
  confirm: ConfirmPort | undefined,
): Promise<ReadonlyMap<string, ConfirmedMatch> | undefined> {
  if (!confirm || plain === null || Object.keys(reasons).length > 0) return undefined;
  const assembled = assemblePackage(plain);
  if (assembled.ok || assembled.error.kind !== "NeedsHuman") return undefined;
  const byField = new Map(plain.questions.map((q) => [q.fieldName, q]));
  const placeable = assembled.error.unanswered.every((u) => {
    const q = byField.get(u.fieldName);
    return u.reason === "not_matched" && q !== undefined && worthConfirming(q, bank);
  });
  if (!placeable) return undefined;
  return (await confirmedFor(plain.questions, bank, confirm)).confirmed;
}

// A crashed round whose package is already filed moves on to awaiting_approval before any stop
// (NS-403): its inputs may no longer build a package (a resume refused or from an older import),
// but the filed request is waiting in To approve, and the pipeline never tailors past queued, so a
// stop here would leave the application at package_ready for good. Null when there is no such round.
export async function resumeFiledRound(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
  inputs: PackageInputs,
): Promise<PrepareResult | null> {
  if (inputs.application.status !== "package_ready") return null;
  const rounds = await readPackageRounds(db, input.candidateId, inputs.application.id);
  if (rounds.lastPackageId === null) return null;
  const state = await readPipelineState(db, input.candidateId, inputs.application.id);
  if (!state?.packageSha256) return null;
  const onward = await transitionApplication(db, {
    candidateId: input.candidateId,
    applicationId: ApplicationId.parse(inputs.application.id),
    from: "package_ready",
    to: "awaiting_approval",
    actor: "system",
    reason: "",
    inputsSummary: "",
    links: [],
    // fileRound's own key for that round's move, so either path makes it once.
    idempotencyKey: `application:${inputs.application.id}:package:${rounds.lastPackageId}:awaiting_approval`,
  });
  if (!onward.ok) return { kind: "move_refused", reason: onward.error.kind };
  return {
    kind: "resumed",
    packageId: rounds.lastPackageId,
    packageSha256: state.packageSha256,
    packageKind: state.packageKind === "generic" ? "generic" : "deterministic",
  };
}

// One package round, the same for every producer (NS-227 slice 6; NS-316 slice 8b reuses it):
// the round opens with its queued -> package_ready move, made before filing and keyed by the
// package id, so a run that crashed after it resumes with that round's id; then the package is
// filed with the Gate and the application moves to awaiting_approval. `draftSha256` is the
// package's hash under PLACEHOLDER_ID, from which the id is derived; `file` files the same package
// under that id.
export async function fileRound(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
  inputs: PackageInputs,
  draftSha256: string,
  needsYou: (code: string) => Promise<PrepareResult>,
  file: (
    packageId: string,
  ) => Promise<{ sha256: string; filed: Result<RequestResult, RequestError> }>,
): Promise<PrepareResult> {
  const rounds = await readPackageRounds(db, input.candidateId, inputs.application.id);
  const resuming = inputs.application.status === "package_ready";
  if (resuming && rounds.lastPackageId === null) return { kind: "refused", reason: "not_queued" };
  const packageId = packageIdFor(
    inputs.application.id,
    resuming ? rounds.rounds - 1 : rounds.rounds,
    draftSha256,
  );
  const moveFor = (id: string) => (from: ApplicationStatus, to: ApplicationStatus) =>
    transitionApplication(db, {
      candidateId: input.candidateId,
      applicationId: ApplicationId.parse(inputs.application.id),
      from,
      to,
      actor: "system",
      reason: "",
      inputsSummary: "",
      links: [],
      idempotencyKey: `application:${inputs.application.id}:package:${id}:${to}`,
    });
  const move = moveFor(packageId);
  // A crashed round whose inputs changed since (NS-374 finding 4): its package id is fixed, so a
  // second package is never filed beside the first. Filed already, the round moves on as it is;
  // never filed, the application goes back to queued and a fresh round opens with the new inputs.
  if (resuming && rounds.lastPackageId !== null && packageId !== rounds.lastPackageId) {
    const stuck = rounds.lastPackageId;
    const state = await readPipelineState(db, input.candidateId, inputs.application.id);
    if (state?.packageSha256) {
      const onward = await moveFor(stuck)("package_ready", "awaiting_approval");
      if (!onward.ok) return { kind: "move_refused", reason: onward.error.kind };
      return {
        kind: "resumed",
        packageId: stuck,
        packageSha256: state.packageSha256,
        packageKind: state.packageKind === "generic" ? "generic" : "deterministic",
      };
    }
    const requeued = await transitionApplication(db, {
      candidateId: input.candidateId,
      applicationId: ApplicationId.parse(inputs.application.id),
      from: "package_ready",
      to: "queued",
      actor: "system",
      reason: "",
      inputsSummary: "",
      links: [],
      reasonCode: "inputs_changed",
      idempotencyKey: `application:${inputs.application.id}:package:${stuck}:requeued`,
    });
    if (!requeued.ok) return { kind: "move_refused", reason: requeued.error.kind };
    const queued = { ...inputs, application: { ...inputs.application, status: "queued" as const } };
    return fileRound(db, input, queued, draftSha256, needsYou, file);
  }
  if (!resuming) {
    const opened = await move("queued", "package_ready");
    if (!opened.ok) return { kind: "move_refused", reason: opened.error.kind };
  }

  const { sha256, filed } = await file(packageId);
  if (!filed.ok) return { kind: "file_refused", reason: filed.error.kind };

  const moved = await move("package_ready", "awaiting_approval");
  if (!moved.ok) return { kind: "move_refused", reason: moved.error.kind };
  const decision = filed.value.decision;
  return {
    kind: "filed",
    packageId,
    packageSha256: sha256,
    requestId: filed.value.requestId,
    // Only a policy's approval made as this request was filed; a replay's decision is reported
    // as it is (Paul may have approved or rejected it while the run was down).
    autoApproved:
      !filed.value.replayed && decision?.decidedBy === "policy" && decision.decision === "approved",
    decision: decision?.decision ?? null,
    replayed: filed.value.replayed,
  };
}

// The questions an answer drafter may draft for, for one queued application whose package stops
// for Paul (NS-281 slice 3c-2): read-only, the same inputs and assembly as preparePackage, with no
// tag assigned, event recorded or status moved. Empty when the package would build, or can't be
// built for another reason (no form, contact, resume file or source). Labels stay in this process.
export async function draftableForApplication(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
  options: { manual?: boolean } = {},
): Promise<DraftableQuestion[]> {
  const inputs = await readPackageInputs(db, input.candidateId, input.applicationId);
  return questionsForInputs(inputs, options);
}

// Re-evaluate the exact same form with and without a proposed profile answer.
// No external reads, drafts, transitions or submissions.
export function questionsForInputs(
  inputs: PackageInputs | null,
  options: { manual?: boolean } = {},
): DraftableQuestion[] {
  // A general filler job (NS-374 item 10): its stored page, mapped again as the producer maps it.
  if (inputs?.application.status === "queued" && inputs.form?.ats === GENERIC_FORM_ATS) {
    return genericDraftableFor(inputs, options.manual === true);
  }
  const stopped = storedStop(inputs, options.manual);
  if (stopped === null) return [];
  return options.manual
    ? manualQuestions(stopped.assembly, stopped.unanswered)
    : draftableQuestions(stopped.assembly, stopped.unanswered, { unmatched: true });
}

// Why a required factual question has no answer: no answer for it is stored, none for the
// country, skill or company it names, or the stored one doesn't fit its form.
export type MissingSettingReason = "no_setting" | "no_qualifier" | "form_mismatch";
const SETTING_REASONS = new Set<string>(["no_setting", "no_qualifier", "form_mismatch"]);

// Which "Answers for application forms" answers one queued application's package waits on (#794):
// each factual setting's catalog key once, with why, read-only like draftableForApplication.
// Never a label, value or qualifier: the key is Northstar's own word, and the page names it in its
// own words. Empty when the package would build or can't be built for another reason.
export async function missingSettingsForApplication(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
): Promise<{ field: string; reason: MissingSettingReason }[]> {
  const inputs = await readPackageInputs(db, input.candidateId, input.applicationId);
  // A general filler job (NS-463): its stored page, mapped again as the producer maps it.
  if (inputs?.application.status === "queued" && inputs.form?.ats === GENERIC_FORM_ATS) {
    const mapped = genericPageAndContext(inputs);
    return mapped === null ? [] : genericMissingSettings(mapped.page, mapped.ctx);
  }
  const stopped = storedStop(inputs);
  if (stopped === null) return [];
  const labels = new Map(stopped.assembly.questions.map((q) => [q.fieldName, q.label]));
  const out = new Map<string, MissingSettingReason>();
  for (const u of stopped.unanswered) {
    if (!SETTING_REASONS.has(u.reason)) continue;
    const label = labels.get(u.fieldName);
    if (label === undefined) continue;
    // The same classifier answerFactual used to give this reason.
    const field = classifyQuestion(label).factualField;
    if (field === null || out.has(field)) continue;
    out.set(field, u.reason as MissingSettingReason);
  }
  return [...out].map(([field, reason]) => ({ field, reason }));
}

// The assembly a queued application's package stops at, from storage: the same inputs and
// assembly as preparePackage, with no tag assigned, event recorded or status moved. Null when the
// package would build, or can't be built for another reason (no form, contact, resume file or
// source). Labels stay in this process.
function storedStop(
  inputs: PackageInputs | null,
  manual = false,
): { assembly: AssemblyInput; unanswered: Unanswered[] } | null {
  if (
    !inputs ||
    (inputs.application.status !== "queued" &&
      !(manual && inputs.application.status === "package_ready"))
  )
    return null;
  // The same rule the queue asks (NS-380, `preparableKind`), so they never disagree.
  const source = greenhouseSourceOf(inputs.sources);
  const form = inputs.form?.ats === "greenhouse" ? inputs.form : null;
  const contact = inputs.contact;
  const pdf = inputs.resume?.pdfSha256 ?? null;
  if (
    !source?.postingId ||
    !form ||
    !contact ||
    !pdf ||
    form.questions.some((q) => q.disclosureReview)
  )
    return null;
  const fields = formQuestions(form.questions);
  const assembly: AssemblyInput = {
    packageId: PLACEHOLDER_ID,
    applicationId: inputs.application.id,
    ats: "greenhouse",
    postingId: source.postingId,
    applyUrl: source.url,
    company: inputs.companyName,
    // The questions don't depend on the address, so the stored one stands in for the tagged one.
    contact,
    resume: { fileName: resumeFileName(contact, inputs.resume?.format), sha256: pdf },
    coverLetter: letterFor(fields, inputs, contact),
    coverLetterRequired: fields.coverLetterRequired,
    questions: fields.questions,
    settings: inputs.settings,
    bank: bankByCanonical(inputs),
    fieldAnswers: fieldAnswersOf(inputs),
    fit: inputs.fit,
    formSeenBefore: inputs.formSeenBefore,
  };
  const assembled = assemblePackage(assembly);
  if (assembled.ok || assembled.error.kind !== "NeedsHuman") return null;
  return { assembly, unanswered: assembled.error.unanswered };
}

// The questions a general filler job's stored page leaves for Paul, when its package could
// otherwise be built from what he stored (the producer's own checks: an apply page, his contact and
// the tailored PDF). The resume and letter names don't change which questions are left.
function genericDraftableFor(inputs: PackageInputs, manual: boolean): DraftableQuestion[] {
  const mapped = genericPageAndContext(inputs);
  return mapped === null ? [] : genericDraftable(mapped.page, mapped.ctx, manual);
}

// A general filler job's stored page and the map context the producer would use, when its
// package could otherwise be built from what Paul stored. Null otherwise.
function genericPageAndContext(
  inputs: PackageInputs,
): { page: NonNullable<ReturnType<typeof storedPage>>; ctx: MapContext } | null {
  const page = inputs.form === null ? null : storedPage(inputs.form.questions);
  const contact = inputs.contact;
  const pdf = inputs.resume?.pdfSha256 ?? null;
  if (page === null || genericApplyUrl(inputs.sources) === null || !contact || !pdf) return null;
  return {
    page,
    ctx: {
      contact,
      address: inputs.address,
      resume: { fileName: resumeFileName(contact, inputs.resume?.format), sha256: pdf },
      coverLetter:
        inputs.coverLetterSha256 === null
          ? null
          : { fileName: coverLetterFileName(contact), sha256: inputs.coverLetterSha256 },
      school: inputs.school,
      settings: inputs.settings,
      bank: bankByCanonical(inputs),
      company: inputs.companyName,
      fieldAnswers: fieldAnswersOf(inputs),
    },
  };
}

// Paul's contact details with the application's own tag on his address, unless he chose to apply
// with his plain address (NS-479): then the stored address goes as it is, which the Gate accepts.
export async function withTag(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
  contact: ContactDetails,
): Promise<ContactDetails> {
  if (!isTaggableAddress(contact.email)) return contact;
  if (await readPlainEmail(db, input.candidateId)) return contact;
  const { tag } = await assignTag(db, {
    candidateId: input.candidateId,
    target: { applicationId: input.applicationId },
    newTag: generateMailTag,
  });
  return { ...contact, email: taggedAddress(contact.email, tag) };
}

// This application's approved answers to its unmatched questions (NS-374 item 10), by field
// name (a generic page's locator), as assemblePackage and the general filler take them.
export function fieldAnswersOf(
  inputs: PackageInputs,
): ReadonlyMap<string, PackageInputs["fieldAnswers"][number]> {
  return new Map(inputs.fieldAnswers.map((a) => [a.fieldName, a]));
}

// The newest approved answer per canonical question, as assemblePackage takes it.
export function bankByCanonical(inputs: PackageInputs): Map<string, BankEntry> {
  return new Map(
    inputs.bank.map((b) => [
      b.canonicalId,
      { shortText: b.shortText, longText: b.longText, answerId: b.answerId, version: b.version },
    ]),
  );
}

// What the package was assembled from, hashed: the same inputs and reasons record the needs-you
// line once. Only the hash leaves this function (it becomes part of an idempotency key).
export function basisOf(inputs: PackageInputs, reasons: Record<string, number>): string {
  return sha256(
    JSON.stringify({
      application: inputs.application.id,
      form: inputs.form?.sha256 ?? null,
      resume: inputs.resume?.pdfSha256 ?? null,
      sources: inputs.sources.map((s) => [s.ats, s.postingId]),
      contact: inputs.contact,
      settings: inputs.settings.map((s) => [s.field, s.qualifier, s.value]),
      bank: inputs.bank.map((b) => [b.canonicalId, b.version]),
      ...(inputs.fieldAnswers.length > 0
        ? { fieldAnswers: inputs.fieldAnswers.map((a) => [a.fieldName, a.answerId]) }
        : {}),
      // Only when Paul added any, so a stop recorded before #794 item 11 keeps its basis.
      ...(inputs.extraFiles.size > 0
        ? { files: [...inputs.extraFiles].map(([field, f]) => [field, f.sha256]) }
        : {}),
      reasons: Object.entries(reasons).sort(([a], [b]) => (a < b ? -1 : 1)),
    }),
  );
}

// Paul's own cover letter (NS-390 slice 2b), only for a form that requires one and has an upload
// for it: an optional cover letter field stays empty, so his letter never goes where it wasn't
// asked for. With no letter stored, or only a paste-in box, the form's requirement stops the
// package for him (`cover_letter`), as before. The Gate checks again that this is his current
// letter.
export function letterFor(
  fields: Pick<FormQuestions, "coverLetterRequired" | "coverLetterUpload">,
  inputs: PackageInputs,
  contact: ContactDetails,
): PackageFile | null {
  if (!fields.coverLetterRequired || !fields.coverLetterUpload) return null;
  if (inputs.coverLetterSha256 === null) return null;
  return { fileName: coverLetterFileName(contact), sha256: inputs.coverLetterSha256 };
}

// The files Paul added for this application's upload fields (#794 item 11), required ones first,
// then in the form's order: each goes in the field he added it for, named by number, never by the
// employer's label. An
// optional field he added one for gets it too: he chose to. The Gate checks each is his.
export function extraFilesFor(
  questions: readonly JobFormQuestion[],
  inputs: PackageInputs,
  contact: ContactDetails,
): { extraFiles?: NonNullable<ApplicationPackage["extraFiles"]> } {
  const fields = extraFileFields(questions);
  // Required uploads first, so the package's limit never leaves one out while an optional one goes.
  const ordered = [...fields.filter((f) => f.required), ...fields.filter((f) => !f.required)];
  const files = ordered
    .map((f) => ({ field: f.fieldName, added: inputs.extraFiles.get(f.fieldName) }))
    .filter((f): f is { field: string; added: ApplicationFile } => f.added !== undefined)
    .slice(0, MAX_EXTRA_FILES)
    .map((f, i) => ({
      field: f.field,
      file: { fileName: extraFileName(contact, i + 1), sha256: f.added.sha256 },
    }));
  return files.length === 0 ? {} : { extraFiles: files };
}

// The package schema's limit.
const MAX_EXTRA_FILES = 5;
// Which fields get a file doesn't depend on the contact: a stand-in when there is none yet.
const PLACEHOLDER_CONTACT: ContactDetails = {
  firstName: "x",
  lastName: "x",
  email: "x@example.com",
  phone: null,
};
