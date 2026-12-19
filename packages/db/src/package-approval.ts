import {
  type ApplicationPackage,
  adapterKindOf,
  answerFactual,
  askedAs,
  type CandidateId,
  decodeGreenhouseSelection,
  embeddedGreenhouseJob,
  fieldAnswerId,
  genericChoiceAnswerId,
  greenhouseCheckboxes,
  greenhouseSelectionId,
  greenhouseSourceOf,
  isBrandedGreenhouseSource,
  isDisguisedLabel,
  isSafeCompany,
  isTaggableAddress,
  knownWording,
  labelReuse,
  type PackageFacts,
  packageSha256,
  packageSubject,
  parsePackage,
  profileSiteOf,
  taggedAddress,
  usableChoiceLabels,
  weakerReuse,
  yesNoOption,
} from "@northstar/domain";
import { and, eq, inArray } from "drizzle-orm";
import { bankAnswer } from "./answer-schema.js";
import { extraFileFields } from "./application-file-write.js";
import { applicationPackage } from "./application-package-schema.js";
import { approvalDecision } from "./approval-schema.js";
import {
  type RequestError,
  type RequestResult,
  requestApprovalWithFacts,
} from "./approval-write.js";
import type { Db } from "./db.js";
import type { JobFormQuestion } from "./job-form-schema.js";
import { readApplicationTag } from "./mail-link-write.js";
import { type PackageInputs, readPackageInputs } from "./package-read.js";
import { refuseRequeuedRound } from "./transition-application.js";

// The Gate's entry point for an application package (NS-213 slice 1, APR-004, ADR-0002): it
// derives the package's policy facts from stored records instead of trusting its producer, so a
// confused producer can't make a package match one of Paul's auto-approve rules.

// A producer's claim that one filled field reuses a banked answer, with its own reading of how
// closely the form's question matched. Since NS-249 slice 3 the Gate checks both itself: code's
// match of the stored form label must be the banked answer's own question, and the claim counts
// no more than the Gate's own reading of that label (labelReuse, packages/domain).
export type BankClaim = {
  fieldName: string;
  answerId: string;
  version: number;
  variant: "long" | "short";
  source: "bank_exact" | "bank_high_confidence";
};

// A producer's word that one filled field is Paul's own approved answer for this application's
// question (`this_application`, NS-374 item 10). The Gate reads it again from storage
// (readFieldAnswers), as the general filler's Gate does, and refuses the package when it doesn't
// match: such an answer still counts `new`, so this only keeps a producer from naming one wrongly.
export type OwnAnswer = { fieldName: string; answerId: string };

// The same slot syntax as adaptAnswer (packages/profile): only {company} may be filled. If the two
// ever drift, a claim fails to verify and counts as new, which only sends more to Paul.
const SLOT = /\{([^{}]*)\}/g;
const CHOICE_KINDS: ReadonlySet<string> = new Set(["select", "multi_select"]);
// A banked text cannot stand in for a checkbox selection, a hidden value or a file.
const ANSWERABLE_KINDS: ReadonlySet<string> = new Set(["text", "textarea", "select"]);
const OWN_ANSWER_KINDS: ReadonlySet<string> = new Set(["text", "textarea"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const words = (text: string) => text.split(/\s+/).filter((w) => w.length > 0).length;

// A checkbox selection belongs to the exact question, including every option
// the candidate saw. Never use a text answer or a subset of the saved choices.
function ownAnswerMatches(
  ats: ApplicationPackage["ats"],
  question: JobFormQuestion,
  row: PackageInputs["fieldAnswers"][number],
  value: string | string[] | undefined,
  company: string,
): boolean {
  if (isDisguisedLabel(question.label) || row.question !== askedAs(question.label)) return false;
  const options = question.choices?.map((c) => c.label);
  if (question.kind === "multi_select") {
    if (
      ats !== "greenhouse" ||
      !Array.isArray(value) ||
      row.question !== question.label.trim() ||
      !options ||
      !greenhouseCheckboxes(question.fieldName, options) ||
      row.canonicalId !== greenhouseSelectionId(question.fieldName, row.question, options)
    )
      return false;
    const selected = decodeGreenhouseSelection(options, row.text);
    return (
      selected !== null &&
      selected.length === value.length &&
      selected.every((v, i) => v === value[i])
    );
  }
  if (typeof value !== "string") return false;
  return question.kind === "select" && options
    ? usableChoiceLabels(options) &&
        row.canonicalId === genericChoiceAnswerId(question.fieldName, row.question, options) &&
        options.includes(value) &&
        row.text === value
    : OWN_ANSWER_KINDS.has(question.kind) &&
        row.canonicalId === fieldAnswerId(question.fieldName, row.question) &&
        fill(row.text, company) === value;
}

// A banked template with its company slot filled, or null when it has another slot, or the
// company is missing or not a plain short name (job data is untrusted: isSafeCompany). Shared with
// the generic package's filing (generic-package-approval.ts).
export function fill(template: string, company: string): string | null {
  for (const [, slot] of template.matchAll(SLOT)) {
    if (slot !== "company" || company === "" || !isSafeCompany(company)) return null;
  }
  return template.replace(SLOT, () => company);
}

// What the Gate files for a package: the parsed package, its hash and the facts it derived.
export type DerivedPackage = {
  pkg: ApplicationPackage;
  sha: string;
  facts: PackageFacts;
};

export async function requestPackageApproval(
  db: Db,
  input: {
    candidateId: CandidateId;
    package: unknown;
    claims: readonly BankClaim[];
    // The fields filled from Paul's own answer for this application; absent means none.
    ownAnswers?: readonly OwnAnswer[];
    actor: string;
    idempotencyKey: string;
  },
): Promise<{ ok: true; value: RequestResult } | { ok: false; error: RequestError }> {
  // One transaction (NS-192): the request and the package behind it commit together, so an
  // approved request always has the exact package to fill from (the Gate's own transaction nests
  // as a savepoint). The package is checked against storage inside it too (NS-390 slice 2b), as
  // an edit's is, so what it is checked against and what is filed are read together.
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    const derived = await derivePackage(
      scoped,
      input.candidateId,
      input.package,
      input.claims,
      input.ownAnswers ?? [],
    );
    if (!derived.ok) return derived;
    const { pkg, sha, facts } = derived.value;
    // A round sent back to be prepared again never files (NS-374 finding 4).
    if (await refuseRequeuedRound(tx, input.candidateId, pkg.applicationId, pkg.packageId)) {
      return { ok: false, error: { kind: "InvalidRequest", fields: ["package.packageId"] } };
    }
    const filed = await requestApprovalWithFacts(
      scoped,
      {
        candidateId: input.candidateId,
        kind: "application_package",
        subject: packageSubject(pkg),
        contentSha256: sha,
        facts,
        actor: input.actor,
        idempotencyKey: input.idempotencyKey,
      },
      // Its own application: an earlier round Paul turned down keeps this one waiting for him.
      pkg.applicationId,
      pkg.resume.sha256,
    );
    if (!filed.ok) return filed;
    await storePackage(scoped, input.candidateId, filed.value.requestId, pkg);
    return filed;
  });
}

// Checks a package against the candidate's stored records and derives its policy facts from them
// (NS-213), never from its producer. Shared by a first filing and Paul's edit (NS-203 slice 4),
// which passes no claims, so every field of an edited package counts as `new`.
export async function derivePackage(
  db: Db,
  candidateId: CandidateId,
  input: unknown,
  inputClaims: readonly BankClaim[],
  // An edit passes none: Paul's own words in the edited field are new anyway.
  ownAnswers: readonly OwnAnswer[] = [],
): Promise<{ ok: true; value: DerivedPackage } | { ok: false; error: RequestError }> {
  const parsed = parsePackage(input);
  if (!parsed.ok) {
    return { ok: false, error: { kind: "InvalidRequest", fields: parsed.error.fields } };
  }
  const pkg = parsed.value;
  // The candidate's own application only: anything else names nothing the Gate can read.
  const inputs = await readPackageInputs(db, candidateId, pkg.applicationId);
  if (!inputs) {
    return { ok: false, error: { kind: "InvalidRequest", fields: ["package.applicationId"] } };
  }
  // The package must be for this application's own job, contact details and resume file: fit and
  // form-seen-before are read for that job, and an auto-approved package goes out unseen. Its
  // email may carry this application's own tag (VER-007, NS-248), never another one's.
  const tag = await readApplicationTag(db, candidateId, pkg.applicationId);
  const branded =
    pkg.ats === "greenhouse" &&
    (isBrandedGreenhouseSource(pkg.applyUrl) ||
      embeddedGreenhouseJob(pkg.applyUrl) ||
      inputs.sources.some((s) => isBrandedGreenhouseSource(s.url) || embeddedGreenhouseJob(s.url)));
  const board = branded ? greenhouseSourceOf(inputs.sources) : null;
  const mismatched = [
    // The posting is one of the job's stored sources, compared as the Apply Gateway does.
    (
      branded
        ? board?.url === pkg.applyUrl && board.postingId === pkg.postingId
        : inputs.sources.some(
            (s) => s.ats === pkg.ats && s.postingId?.toLowerCase() === pkg.postingId.toLowerCase(),
          )
    )
      ? null
      : "package.postingId",
    sameContact(inputs.contact, pkg.contact, tag) ? null : "package.contact",
    inputs.resume?.pdfSha256 === pkg.resume.sha256 &&
    pkg.resume.fileName.endsWith(inputs.resume.format === "docx" ? ".docx" : ".pdf")
      ? null
      : "package.resume",
    // A cover letter only when it is Paul's own current one (NS-390 slice 2b), the file he added
    // in Settings: never a file the producer chose, and never his previous letter.
    pkg.coverLetter === null || pkg.coverLetter.sha256 === inputs.coverLetterSha256
      ? null
      : "package.coverLetter",
    // Each extra file only for an upload field of this job's stored form, and only the file Paul
    // added for that field on this application (#794 item 11): never one the producer chose.
    extraFilesMatch(pkg, inputs) ? null : "package.extraFiles",
  ].filter((f): f is string => f !== null);
  if (mismatched.length > 0) {
    return { ok: false, error: { kind: "InvalidRequest", fields: mismatched } };
  }
  // Two claims for one field would leave which one counts to chance: refuse them, and any claim
  // not shaped as one (the Gate checks its input, never the database's error).
  const claims = new Map<string, BankClaim>();
  for (const claim of inputClaims) {
    if (claims.has(claim.fieldName) || !wellFormed(claim)) {
      return { ok: false, error: { kind: "InvalidRequest", fields: ["claims"] } };
    }
    claims.set(claim.fieldName, claim);
  }

  // The stored form says which fields exist and which are choices; a form on another ATS isn't
  // this package's form.
  const form = inputs.form?.ats === pkg.ats ? inputs.form : null;
  if (form?.questions.some((q) => q.disclosureReview))
    return { ok: false, error: { kind: "InvalidRequest", fields: ["package.disclosure"] } };
  const kinds = new Map(form?.questions.map((q) => [q.fieldName, q.kind]) ?? []);
  const labels = new Map(form?.questions.map((q) => [q.fieldName, q.label]) ?? []);
  const company = inputs.companyName?.trim() ?? "";
  // Recheck the field kind, wording and options independently of the producer.
  const ownFields = new Set<string>();
  for (const own of ownAnswers) {
    const value = pkg.fields[own.fieldName];
    const named = form?.questions.filter((q) => q.fieldName === own.fieldName);
    const question = named?.length === 1 ? named[0] : undefined;
    const row = inputs.fieldAnswers.find(
      (a) => a.fieldName === own.fieldName && a.answerId === own.answerId,
    );
    const ok =
      typeof own.fieldName === "string" &&
      typeof own.answerId === "string" &&
      UUID.test(own.answerId) &&
      !ownFields.has(own.fieldName) &&
      !claims.has(own.fieldName) &&
      question !== undefined &&
      row !== undefined &&
      (question.kind !== "multi_select" || pkg.selectionIds?.[own.fieldName] === row.canonicalId) &&
      ownAnswerMatches(pkg.ats, question, row, value, company);
    if (!ok) return { ok: false, error: { kind: "InvalidRequest", fields: ["ownAnswers"] } };
    ownFields.add(own.fieldName);
  }
  if (
    Object.keys(pkg.selectionIds ?? {}).some(
      (name) => !ownFields.has(name) || kinds.get(name) !== "multi_select",
    )
  )
    return { ok: false, error: { kind: "InvalidRequest", fields: ["ownAnswers"] } };
  // A rule-banked draft is approved for storage, but its words have never been reviewed by Paul.
  // Read the immutable decision behind each bank row; even an exact form label earns no reuse
  // credit for a policy-origin answer (ADR-0043 item 7).
  const policyAnswers = await ruleBankedAnswerIds(
    db,
    candidateId,
    inputs.bank.map((b) => b.answerId),
  );

  // A claim counts only when the field's value is exactly Paul's approved text for it, in the
  // newest version of that answer (inputs.bank holds only the newest per canonical question), and
  // only as far as the stored label earns that answer's question (NS-249 slice 3): the weaker of
  // the producer's reading and the Gate's own. Anything else is `new`.
  const claimSource = (fieldName: string, value: string | string[], claim: BankClaim) => {
    // A banked answer is one text: a list of picked choices is never one.
    if (typeof value !== "string" || !ANSWERABLE_KINDS.has(kinds.get(fieldName) ?? ""))
      return "new";
    const row = inputs.bank.find(
      (b) => b.answerId === claim.answerId && b.version === claim.version,
    );
    if (policyAnswers.has(claim.answerId)) return "new";
    const template = claim.variant === "long" ? row?.longText : row?.shortText;
    if (row === undefined || typeof template !== "string" || fill(template, company) !== value)
      return "new";
    return weakerReuse(
      claim.source,
      labelReuse(labels.get(fieldName) ?? "", row.canonicalId, company),
    );
  };

  const answers: PackageFacts["answers"] = [];
  // A cover letter is Paul's own file but never counts as reuse: it is new for every policy.
  if (pkg.coverLetter !== null) answers.push({ source: "new", freeTextWords: 0 });
  // So is each extra file Paul added (#794 item 11).
  for (const _ of pkg.extraFiles ?? []) answers.push({ source: "new", freeTextWords: 0 });
  // ADR-0050: whether every filled field is Paul's own details. Three kinds count: a verified
  // claim of an answer he banked himself (claimSource leaves a rule-banked one `new`), his own
  // answer for this application's question, and (NS-416) a value the Gate itself reads from his
  // stored settings for the stored label (settingIsPauls). Anything else keeps it waiting for him.
  const settingIsPauls = (fieldName: string, value: string | string[]): boolean => {
    // Exactly one question of that name: a form naming a field twice leaves which label the page
    // shows under it to chance, so nothing there goes out unseen (NS-416 security review).
    const named = form?.questions.filter((q) => q.fieldName === fieldName) ?? [];
    const question = named.length === 1 ? named[0] : undefined;
    if (question === undefined || typeof value !== "string") return false;
    if (!ANSWERABLE_KINDS.has(question.kind)) return false;
    // A label that can hide a "not" is never answered from settings (the producer's own rule).
    if (isDisguisedLabel(question.label)) return false;
    const read = answerFactual(question.label, inputs.settings);
    if (read.status !== "answered") return false;
    // Every word of the label must be that question's own wording (NS-277): "Will your spouse
    // require visa sponsorship?" reads as the sponsorship question but asks about someone else.
    if (!knownWording(question.label, read.canonical.id, "", read.setting.qualifier)) return false;
    if (question.choices === null) return value === read.answer;
    // A choice: the one the form offers equal to the answer (case and spacing aside), else the one
    // yesNoOption picks for a Yes or No (NS-388), exactly as assemblePackage fills it.
    const labels = question.choices.map((c) => c.label);
    const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
    // Exactly one equal choice: two that read alike ("Yes", "yes ") leave the pick to chance.
    const equal = labels.filter((l) => norm(l) === norm(read.answer));
    if (equal.length > 1) return false;
    if (equal.length === 1) return value === equal[0];
    const index = yesNoOption(read.answer, labels);
    return index !== null && value === labels[index];
  };
  let everyFieldPauls = true;
  for (const [fieldName, value] of Object.entries(pkg.fields)) {
    const claim = claims.get(fieldName);
    const source = claim ? claimSource(fieldName, value, claim) : "new";
    if (source === "new" && !ownFields.has(fieldName) && !settingIsPauls(fieldName, value))
      everyFieldPauls = false;
    answers.push({
      source,
      // A choice (or a list of picked choices) is no free text; any other field, or one the form
      // doesn't list, counts its words. A factual setting's value counts too: it is `new` for Paul's
      // own rules, so they never auto-approve it either way.
      freeTextWords:
        typeof value !== "string" || CHOICE_KINDS.has(kinds.get(fieldName) ?? "")
          ? 0
          : words(value),
    });
  }
  const facts: PackageFacts = {
    fit: inputs.fit,
    // From the stored package's ATS through a fixed list, never the producer's word (ADR-0034
    // item 9): anything but a deterministic adapter reads as `generic` and fails closed.
    adapter: adapterKindOf(pkg.ats),
    // Only stored shapes and the ledger count (APPLY-003), and only for this package's ATS.
    formSeenBefore: form !== null && inputs.formSeenBefore,
    answers,
    // ADR-0050 item 1, from storage only: a job in the queue band, every field Paul's own words,
    // and a cover letter only when it is his own (never one Northstar drafted). His contact,
    // resume and extra files were checked against storage above.
    profileOnly:
      inputs.fitBand === "queue" &&
      everyFieldPauls &&
      (pkg.coverLetter === null || inputs.coverLetterIsPauls),
    // ADR-0093 item 3: the site the built-in rule would send on, from the stored package only.
    site: profileSiteOf(pkg.ats, pkg.applyUrl),
  };
  // These reads run before the Gate's own transaction: a fit or form stored in between
  // only shows on the next package, and the request still pins this package's content.
  return { ok: true, value: { pkg, sha: packageSha256(pkg), facts } };
}

// The banked answers among `ids` that a rule banked (ADR-0043 item 7, ADR-0046), read from the
// immutable decision behind each bank row: Paul never reviewed their words, so they earn no reuse
// credit and never count as his own details (ADR-0050). Shared with the generic package's Gate.
export async function ruleBankedAnswerIds(
  db: Db,
  candidateId: CandidateId,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: bankAnswer.id })
    .from(bankAnswer)
    .innerJoin(approvalDecision, eq(approvalDecision.id, bankAnswer.approvalDecisionId))
    .where(
      and(
        eq(bankAnswer.candidateId, candidateId),
        inArray(bankAnswer.id, [...ids]),
        eq(approvalDecision.decidedBy, "policy"),
      ),
    );
  return new Set(rows.map((r) => r.id));
}

// Stores the package behind its Gate request, inside the caller's transaction (NS-192). It hashes
// the package itself, so the stored hash is always the package's own (the foreign key then ties it
// to the request's pinned hash).
export async function storePackage(
  scoped: Db,
  candidateId: CandidateId,
  requestId: string,
  pkg: ApplicationPackage,
): Promise<void> {
  const sha = packageSha256(pkg);
  try {
    await scoped
      .insert(applicationPackage)
      .values({
        candidateId,
        requestId,
        applicationId: pkg.applicationId,
        contentSha256: sha,
        package: pkg,
      })
      // A replay of the same filing returns the same request: it stores nothing new.
      .onConflictDoNothing({ target: applicationPackage.requestId });
  } catch {
    // A fresh error with no cause: the driver's message lists the insert's parameters, which
    // hold Paul's contact details and answers.
    throw new Error("application_package insert failed");
  }
}

// Paul's stored details exactly, except that the email may be his stored address tagged with
// the application's own tag (the package caller puts it there; a plain address still counts).
export function sameContact(
  stored: { firstName: string; lastName: string; email: string; phone: string | null } | null,
  given: { firstName: string; lastName: string; email: string; phone: string | null },
  tag: string | null,
): boolean {
  if (stored === null) return false;
  const emails = [stored.email];
  if (tag !== null && isTaggableAddress(stored.email))
    emails.push(taggedAddress(stored.email, tag));
  return (
    stored.firstName === given.firstName &&
    stored.lastName === given.lastName &&
    emails.includes(given.email) &&
    stored.phone === given.phone
  );
}

function wellFormed(claim: BankClaim): boolean {
  return (
    typeof claim.fieldName === "string" &&
    claim.fieldName.length > 0 &&
    UUID.test(claim.answerId) &&
    Number.isInteger(claim.version) &&
    claim.version >= 1 &&
    (claim.variant === "long" || claim.variant === "short") &&
    (claim.source === "bank_exact" || claim.source === "bank_high_confidence")
  );
}

// Every extra file names an upload field of the package's own stored form (not the resume's or
// cover letter's, and not a field the package also fills with text) and is exactly the file Paul
// added for that field on this application.
function extraFilesMatch(pkg: ApplicationPackage, inputs: PackageInputs): boolean {
  const files = pkg.extraFiles ?? [];
  if (files.length === 0) return true;
  const form = inputs.form?.ats === pkg.ats ? inputs.form : null;
  const allowed = new Set(extraFileFields(form?.questions ?? []).map((f) => f.fieldName));
  return files.every(
    (f) =>
      allowed.has(f.field) &&
      !Object.hasOwn(pkg.fields, f.field) &&
      inputs.extraFiles.get(f.field)?.sha256 === f.file.sha256,
  );
}
