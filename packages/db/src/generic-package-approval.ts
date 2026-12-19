import {
  ASHBY_HOST,
  accountTenantOf,
  adapterKindOf,
  answerFactual,
  ashbyCityPickerValue,
  ashbyPageOf,
  askedAs,
  asksLatestSchool,
  type CandidateId,
  contactFieldOf,
  contactValue,
  coverLetterFileName,
  embeddedGreenhouseJob,
  fieldAnswerId,
  type GenericApplicationPackage,
  genericApplyUrlOf,
  genericChoiceAnswerId,
  genericHost,
  genericPackageSha256,
  genericSelectionId,
  hostedApplyUrlOf,
  hostedFormHost,
  isBrandedGreenhouseSource,
  isCoverLetterLabel,
  isDisguisedLabel,
  isNegatedQuestion,
  isOracleCareersHost,
  isOracleSource,
  isResumeLabel,
  knownWording,
  labelReuse,
  laterValueNeedsTick,
  officeAttendance,
  oracleApplyUrlOf,
  oracleSettingAllowed,
  oracleTenantOf,
  type PackageFacts,
  parseGenericPackage,
  portalTenant,
  postalAddressFieldOf,
  postalAddressOption,
  profileSiteOf,
  schoolOption,
  selectionIndexes,
  takesOwnChoice,
  takesSeveralChoices,
  type ValueKey,
  workdayApplication,
  yesNoOption,
} from "@northstar/domain";
import {
  type RequestError,
  type RequestResult,
  requestApprovalWithFacts,
} from "./approval-write.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { readApplicationTag, readTenantTag } from "./mail-link-write.js";
import { fill, ruleBankedAnswerIds, sameContact } from "./package-approval.js";
import { type PackageInputs, readPackageInputs } from "./package-read.js";
import { isQualifiedField } from "./settings-write.js";
import { deriveAccount } from "./tenant-write.js";
import { refuseRequeuedRound } from "./transition-application.js";

// The Gate's entry point for a general form filler package (NS-316 slice 5, ADR-0034 items 5 and
// 9). As for the deterministic package (requestPackageApproval), nothing its producer says is
// trusted: every value is resolved again from Paul's stored records and must be exactly what the
// package says, the map is checked against the page again (by parsing), and the policy facts are
// derived here. A generic package never auto-approves: its adapter is `generic`, which fails every
// policy (evaluatePolicies), and its form is never "seen before".

// Kinds whose value is one of the field's own options: no free text to count.
const CHOICE_KINDS: ReadonlySet<string> = new Set([
  "select",
  "radio_group",
  "checkbox_group",
  "combobox",
]);
const words = (text: string) => text.split(/\s+/).filter((w) => w.length > 0).length;
// A setting's stored value against a value on the form, case and spacing aside: "yes" is the
// option "Yes". Nothing looser (assemblePackage's pickChoice rule), so "onsite" never fits "On-site".
const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

export async function requestGenericPackageApproval(
  db: Db,
  input: {
    candidateId: CandidateId;
    package: unknown;
    actor: string;
    idempotencyKey: string;
  },
): Promise<{ ok: true; value: RequestResult } | { ok: false; error: RequestError }> {
  // One transaction: the request and the package behind it commit together (as NS-192's). The
  // package is derived inside it too (NS-423), as requestPackageApproval does, so what a rule
  // approves on is read in the filing transaction, never by an earlier, separate read.
  return db.transaction(async (tx) => {
    const scoped = tx as unknown as Db;
    const derived = await deriveGenericPackage(scoped, input.candidateId, input.package);
    if (!derived.ok) return derived;
    const { pkg, sha, facts } = derived.value;
    if (await refuseRequeuedRound(tx, input.candidateId, pkg.applicationId, pkg.packageId)) {
      return { ok: false, error: { kind: "InvalidRequest", fields: ["package.packageId"] } };
    }
    // A site behind an account wall (ADR-0039 item 1): the Gate checks the account part against
    // the stored tenant under its row lock, here in the filing transaction, and the facts say
    // whether the run may create an account (never by policy: `new_account`).
    let filedFacts = facts;
    if (pkg.account !== undefined) {
      const account = await deriveAccount(tx, input.candidateId, pkg.account, pkg.applyUrl);
      if (!account.ok) {
        return { ok: false, error: { kind: "InvalidRequest", fields: account.error.fields } };
      }
      filedFacts = { ...facts, newAccount: account.value.newAccount };
    }
    const filed = await requestApprovalWithFacts(
      scoped,
      {
        candidateId: input.candidateId,
        kind: "application_package",
        // The deterministic package's subject shape: one live request per package id.
        subject: `application_package:${pkg.packageId}`,
        contentSha256: sha,
        facts: filedFacts,
        actor: input.actor,
        idempotencyKey: input.idempotencyKey,
      },
      pkg.applicationId,
      pkg.resume.sha256,
    );
    if (!filed.ok) return filed;
    await storeGenericPackage(scoped, input.candidateId, filed.value.requestId, pkg);
    return filed;
  });
}

type Derived = { pkg: GenericApplicationPackage; sha: string; facts: PackageFacts };

// Checks a generic package against the candidate's stored records and derives its facts. Errors
// name the package's parts by position, never a locator, label or value (employer text and Paul's
// answers stay out of errors).
export async function deriveGenericPackage(
  db: Db,
  candidateId: CandidateId,
  input: unknown,
  // Paul's own edit ticking later-page values (NS-162 slice 3, `tickGenericLaterValues`): only that
  // path may list a key that needs his tick. Every value is still resolved from storage.
  opts: { ticked?: boolean } = {},
): Promise<{ ok: true; value: Derived } | { ok: false; error: RequestError }> {
  // Parsing runs mapProblems on the first page, so a map that doesn't fit its page never files.
  const parsed = parseGenericPackage(input);
  if (!parsed.ok) {
    return {
      ok: false,
      error: { kind: "InvalidRequest", fields: parsed.error.fields.map((f) => `package.${f}`) },
    };
  }
  const pkg = parsed.value;
  const inputs = await readPackageInputs(db, candidateId, pkg.applicationId);
  if (!inputs) {
    return { ok: false, error: { kind: "InvalidRequest", fields: ["package.applicationId"] } };
  }
  const tag = await readApplicationTag(db, candidateId, pkg.applicationId);
  const oracleTenant = oracleTenantOf(pkg.applyUrl);
  const tenantTag =
    oracleTenant && oracleTenant.tenantKey === pkg.oracle?.tenantKey
      ? await readTenantTag(db, candidateId, oracleTenant.tenantKey)
      : null;
  const mismatched = [
    // Re-derive the destination from the job's own sources before approving any data transfer.
    matchesSource(pkg.applyUrl, inputs.sources) &&
    (!pkg.account?.tenantKey.startsWith("portal:") ||
      (portalTenant(pkg.applyUrl)?.tenantKey === pkg.account.tenantKey &&
        genericApplyUrlOf(inputs.sources) === pkg.applyUrl))
      ? null
      : "package.applyUrl",
    // The form posts to the apply URL's own host: a page whose form sends elsewhere would hand
    // Paul's answers to a host the approval never names (ADR-0034 item 7; a fixed per-platform
    // extra host comes with the slice that needs one).
    // Against the URL's exact host (https, the default port, no credentials); a URL with none
    // fails here too. An IP or one-label host is refused as applyUrl above, by genericHost.
    pkg.firstPage.page.actionHost === exactHost(pkg.applyUrl)
      ? null
      : "package.firstPage.page.actionHost",
    sameContact(inputs.contact, pkg.contact, tag) ||
    (tenantTag && sameContact(inputs.contact, pkg.contact, tenantTag))
      ? null
      : "package.contact",
    inputs.resume?.pdfSha256 === pkg.resume.sha256 &&
    pkg.resume.fileName.endsWith(inputs.resume.format === "docx" ? ".docx" : ".pdf")
      ? null
      : "package.resume",
    // A cover letter only when it is the one the inputs give now (NS-390): Paul's current letter,
    // else the application's drafted one, read from storage; never the producer's word.
    // Named from Paul's name, as the gateway uploads it, so no producer text rides in the package.
    pkg.coverLetter === undefined ||
    (pkg.coverLetter.sha256 === inputs.coverLetterSha256 &&
      pkg.coverLetter.fileName === coverLetterFileName(pkg.contact))
      ? null
      : "package.coverLetter",
    ...oracleMismatches(pkg, inputs.companyName),
  ].filter((f): f is string => f !== null);
  if (mismatched.length > 0) {
    return { ok: false, error: { kind: "InvalidRequest", fields: mismatched } };
  }

  const kinds = new Map(pkg.firstPage.page.fields.map((f) => [f.locator, f.kind]));
  const labels = new Map(pkg.firstPage.page.fields.map((f) => [f.locator, f.label]));
  const required = new Map(pkg.firstPage.page.fields.map((f) => [f.locator, f.required]));
  const options = new Map(pkg.firstPage.page.fields.map((f) => [f.locator, f.options]));
  const wrong: string[] = [];
  pkg.firstPage.fields.forEach((mapped, i) => {
    if (
      !resolves(
        mapped.key,
        mapped.value,
        pkg,
        inputs,
        { options: options.get(mapped.locator) ?? [], index: mapped.optionIndex },
        {
          locator: mapped.locator,
          label: labels.get(mapped.locator) ?? null,
          kind: kinds.get(mapped.locator) ?? null,
        },
      ) ||
      !labelTakes(mapped.key, labels.get(mapped.locator) ?? null, required.get(mapped.locator))
    )
      wrong.push(`package.firstPage.fields.${i}`);
  });
  pkg.laterPageValues.forEach((later, i) => {
    // A key that needs Paul's tick (ADR-0034 item 6: an APPLY-012 or other non-plain setting, or a
    // banked answer) is listed only by his own edit (NS-162 slice 3), whoever built the package.
    if (
      (laterValueNeedsTick(later.key) && opts.ticked !== true) ||
      !resolves(later.key, later.value, pkg, inputs)
    ) {
      wrong.push(`package.laterPageValues.${i}`);
    }
  });
  if (wrong.length > 0) return { ok: false, error: { kind: "InvalidRequest", fields: wrong } };

  // Every value counts as new text for Paul: generic fails every policy anyway (item 9), and the
  // counts keep the facts honest for anyone reading them.
  const answers: PackageFacts["answers"] = [
    ...pkg.firstPage.fields.map((mapped) => {
      const kind = kinds.get(mapped.locator) ?? "";
      return {
        source: "new" as const,
        freeTextWords: CHOICE_KINDS.has(kind) || kind === "file" ? 0 : words(mapped.value),
      };
    }),
    ...pkg.laterPageValues.map((later) => ({
      source: "new" as const,
      freeTextWords: later.key.source === "file" ? 0 : words(later.value),
    })),
  ];
  const facts: PackageFacts = {
    fit: inputs.fit,
    // Through the fixed list (ADR-0034 item 9): "generic" is no deterministic adapter.
    adapter: adapterKindOf(pkg.ats),
    // No generic page shape counts as seen: the ledger only knows adapter forms (item 9).
    formSeenBefore: false,
    answers,
    profileOnly: await fromPaulsDetails(db, candidateId, pkg, inputs, labels, kinds, opts),
    // ADR-0093 item 3: Ashby's host or a hosted Lever posting, from the stored package only.
    site: profileSiteOf(pkg.ats, pkg.applyUrl),
  };
  return { ok: true, value: { pkg, sha: genericPackageSha256(pkg), facts } };
}

// ADR-0050 item 1: whether every value this package sends is one Paul stored or approved, so the
// built-in "Your profile only" rule may send it with no tap. Every value already resolved from
// storage above; here the Gate also reads each first-page label itself, since nobody reviews the
// package: a contact detail only in a box its whole label names, a setting only where its own
// reading of the label is that setting, a banked answer only where its own reading of the label is
// that answer's question and only when Paul banked it himself. No account (accepting a site's
// terms), no Oracle part (its sign-in ticks the site's terms box), no value that needed his tick,
// a cover letter only when it is his own, and a job in the queue band.
async function fromPaulsDetails(
  db: Db,
  candidateId: CandidateId,
  pkg: GenericApplicationPackage,
  inputs: PackageInputs,
  labels: ReadonlyMap<string, string | null>,
  kinds: ReadonlyMap<string, string>,
  opts: { ticked?: boolean },
): Promise<boolean> {
  if (inputs.fitBand !== "queue") return false;
  if (pkg.account !== undefined || pkg.oracle !== undefined || opts.ticked === true) return false;
  if (pkg.coverLetter !== undefined && !inputs.coverLetterIsPauls) return false;
  if (pkg.laterPageValues.some((later) => laterValueNeedsTick(later.key))) return false;
  const ruleBanked = await ruleBankedAnswerIds(
    db,
    candidateId,
    inputs.bank.map((b) => b.answerId),
  );
  const company = inputs.companyName?.trim() ?? "";
  return pkg.firstPage.fields.every((mapped) =>
    labelIsPauls(
      mapped,
      labels.get(mapped.locator) ?? null,
      kinds.get(mapped.locator) ?? null,
      pkg.firstPage.page.fields.find((f) => f.locator === mapped.locator)?.options ?? [],
      inputs,
      ruleBanked,
      company,
    ),
  );
}

// One first-page value against the Gate's own reading of its field's label (ADR-0050 item 1).
function labelIsPauls(
  mapped: GenericApplicationPackage["firstPage"]["fields"][number],
  label: string | null,
  kind: string | null,
  options: readonly string[],
  inputs: PackageInputs,
  ruleBanked: ReadonlySet<string>,
  company: string,
): boolean {
  if (label === null) return false;
  const key = mapped.key;
  switch (key.source) {
    // Only into a text box whose whole label names it, as the producer maps it.
    case "contact":
      return kind === "text" && contactFieldOf(label) === key.field;
    // The Gate's own answer from the settings must use exactly this setting, and every word of the
    // label must be that question's own wording (NS-277): "Will your spouse require visa
    // sponsorship?" reads as the sponsorship question but asks about someone else.
    case "setting": {
      if (key.field === "work_arrangement" && mapped.value.toLowerCase() === "yes")
        return officeAttendance(label, kind, options, inputs.settings);
      const read = answerFactual(label, inputs.settings);
      return (
        read.status === "answered" &&
        read.setting.field === key.field &&
        read.setting.qualifier.toLowerCase() === (key.qualifier ?? "").toLowerCase() &&
        knownWording(label, read.canonical.id, "", read.setting.qualifier)
      );
    }
    case "answer": {
      const row = inputs.bank.find((b) => b.canonicalId === key.code);
      return (
        row !== undefined &&
        !ruleBanked.has(row.answerId) &&
        labelReuse(label, key.code, company) !== "new"
      );
    }
    // A reviewed text answer may count as profile-only. A choice requires package review too,
    // and so does a ticked acknowledgement box (NS-489): only a text box counts.
    // A "not" in the question (NS-497) always gets his package review too.
    case "this_application":
      return (kind === "text" || kind === "textarea") && !isNegatedQuestion(label);
    // Already held to a box labelled for that file (labelTakes); the letter checked above.
    case "file":
      return true;
    // A postal address always requires review, even when it came from the profile, and so does
    // the school (NS-497).
    case "education":
    case "address":
      return false;
  }
}

// Whether a field's label may take a setting or banked answer at all: it must have a label, and
// one with no "not" and nothing that could hide one (the Gate's own rules, NS-249 and NS-273), since
// "Do you NOT need sponsorship?" given the sponsorship setting would answer the opposite. Contact
// details and the resume carry no meaning from the label. Which question the label asks stays the
// producer's check (checkFieldMap); every value here is `new`, so Paul reads each one.
function labelTakes(key: ValueKey, label: string | null, required = false): boolean {
  if (key.source === "contact") return true;
  if (key.source === "address") return label !== null && postalAddressFieldOf(label) === key.field;
  // A file goes only into a box whose label asks for that file, by the producer's own rule
  // (`packages/domain`'s file labels), and the cover letter only into a required one (NS-390): a
  // package can't put Paul's letter into a "Portfolio" box.
  if (key.source === "file") {
    if (label === null) return false;
    return key.file === "cover_letter"
      ? required && isCoverLetterLabel(label)
      : isResumeLabel(label);
  }
  if (label === null || isDisguisedLabel(label)) return false;
  // The school only into the school question, read whole: its "if your school is not listed" is an
  // instruction about the options (NS-497).
  if (key.source === "education") return asksLatestSchool(label);
  // Paul's own answer was written to these very words (resolves compares them), "not" and all
  // (NS-497). A setting or banked answer was not, and could say the opposite.
  if (key.source === "this_application") return true;
  return !isNegatedQuestion(label);
}

// Whether a key, read from storage now, gives exactly this value. The package's contact was
// already checked against Paul's stored details (and the application's own tag).
function resolves(
  key: ValueKey,
  value: string,
  pkg: GenericApplicationPackage,
  inputs: PackageInputs,
  // The field's own options and the one picked, for a first-page choice; none for a later page.
  choice?: { options: readonly string[]; index: number | null },
  // The first-page field the value goes into; none for a later page.
  field?: { locator: string; label: string | null; kind: string | null },
): boolean {
  switch (key.source) {
    case "contact": {
      // The full name is the stored first and last name joined, never a value of its own.
      const stored = contactValue(pkg.contact, key.field);
      return stored !== null && stored === value;
    }
    case "setting": {
      // A keyed field (a country, a skill, a company) needs its qualifier, and only a keyed one
      // takes one: a mismatch names no stored setting.
      if (isQualifiedField(key.field) !== (key.qualifier !== null)) return false;
      const qualifier = (key.qualifier ?? "").toLowerCase();
      const setting = inputs.settings.find(
        (s) => s.field === key.field && s.qualifier.toLowerCase() === qualifier,
      );
      if (setting === undefined) return false;
      if (
        key.field === "work_arrangement" &&
        field &&
        choice &&
        choice.index !== null &&
        officeAttendance(field.label, field.kind, choice.options, inputs.settings)
      )
        return /^yes$/i.test(value) && choice.options[choice.index] === value;
      if (norm(setting.value) === norm(value)) return true;
      if (
        key.field === "current_location" &&
        ashbyCityPickerValue(genericHost(pkg.applyUrl) ?? undefined, field, setting.value) === value
      )
        return true;
      // A Yes or No setting may fill the one option starting with that word (ADR-0047): only the
      // option the producer's own rule picks from this field's options, at that very place.
      if (choice === undefined || choice.index === null) return false;
      return (
        yesNoOption(setting.value, choice.options) === choice.index &&
        choice.options[choice.index] === value
      );
    }
    case "answer": {
      // The newest approved version only (inputs.bank), long or short, with only {company} filled
      // by a plain short name: Paul's approved words, nothing else.
      const row = inputs.bank.find((b) => b.canonicalId === key.code);
      if (row === undefined) return false;
      const company = inputs.companyName?.trim() ?? "";
      return [row.longText, row.shortText].some(
        (template) => typeof template === "string" && fill(template, company) === value,
      );
    }
    case "this_application": {
      // Paul's approved answer to this field's own question (NS-374 item 10), read again from
      // storage (readFieldAnswers: this application's own, past its undo window, not undone or
      // withdrawn): only on the first page and while its question still matches. Text may fill
      // {company}; a choice must still have the exact approved option list and value.
      if (field === undefined || field.label === null) return false;
      // A pick-one field, or a group of one box Paul ticks by choosing its option (NS-489).
      const singleChoice = takesOwnChoice({ kind: field.kind, options: choice?.options ?? [] });
      // Or a group of several he ticks some of (NS-498).
      const group = { kind: field.kind, options: choice?.options ?? [] };
      const several = takesSeveralChoices(group);
      if (field.kind !== "text" && field.kind !== "textarea" && !singleChoice && !several)
        return false;
      const label = field.label;
      const row = inputs.fieldAnswers.find(
        (a) => a.fieldName === field.locator && a.question === askedAs(label),
      );
      if (row === undefined) return false;
      if (several) {
        // The very boxes he ticked, in the list he saw; mapProblems holds the places to the text.
        return (
          row.text === value &&
          selectionIndexes(group, value) !== null &&
          row.canonicalId === genericSelectionId(field.locator, row.question, group.options)
        );
      }
      if (singleChoice) {
        const index = choice?.index ?? null;
        return (
          choice !== undefined &&
          index !== null &&
          choice.options[index] === value &&
          row.text === value &&
          row.canonicalId === genericChoiceAnswerId(field.locator, row.question, choice.options)
        );
      }
      return (
        row.canonicalId === fieldAnswerId(field.locator, row.question) &&
        fill(row.text, inputs.companyName?.trim() ?? "") === value
      );
    }
    case "education": {
      // The school his current resume gives now, typed as it is stored or as the very option the
      // producer's own rule picks from this field's full list. First page only.
      if (field === undefined || inputs.school === null) return false;
      if (field.kind === "text") return inputs.school === value;
      if (choice === undefined || choice.index === null) return false;
      return (
        schoolOption(inputs.school, field.kind, choice.options) === choice.index &&
        choice.options[choice.index] === value
      );
    }
    case "file":
      // The file's own name: the file uploaded is the stored PDF its SHA-256 names, never a value.
      // The cover letter is checked against the inputs above (NS-390).
      return key.file === "cover_letter"
        ? pkg.coverLetter !== undefined && value === pkg.coverLetter.fileName
        : value === pkg.resume.fileName;
    case "address": {
      // Verify fixed country/state choices against the stored address and the full
      // option list, including duplicate checks. Address data still requires review.
      const stored = inputs.address?.[key.field] ?? null;
      if (stored === null) return false;
      if (field && choice && choice.index !== null) {
        return (
          postalAddressOption(key.field, stored, field.kind, choice.options) === choice.index &&
          choice.options[choice.index] === value
        );
      }
      // Oracle and deferred account packages may carry approved later-page values.
      // Other sites can use the remaining address parts only in first-page text boxes.
      if (
        pkg.oracle === undefined &&
        !(
          pkg.account &&
          pkg.firstPage.page.fields.length === 0 &&
          (accountTenantOf(pkg.applyUrl) || portalTenant(pkg.applyUrl))
        ) &&
        field?.kind !== "text"
      )
        return false;
      return stored === value;
    }
  }
}

// An Oracle site's part (NS-391 slice 4), derived again here: its tenant is the one the apply URL
// names (`oracleTenantOf`), and its e-signature is Paul's own name, his stored first and last name
// joined (the package's contact was already checked against them), or null when that can't be
// given whole. Only a name the Gate made itself ever signs the employer's statement. Its settings
// are only those its sections may take, "worked here before" for this job's company alone (Paul's
// decision 3): the producer's choice is never trusted. And a package for an Oracle site always
// carries the part, so the general filler never gets one by leaving it off.
function oracleMismatches(pkg: GenericApplicationPackage, company: string | null): string[] {
  if (pkg.oracle === undefined) {
    return oracleTenantOf(pkg.applyUrl) === null ? [] : ["package.oracle"];
  }
  const wrong: string[] = [];
  if (oracleTenantOf(pkg.applyUrl)?.tenantKey !== pkg.oracle.tenantKey) {
    wrong.push("package.oracle.tenantKey");
  }
  if (pkg.oracle.signature !== contactValue(pkg.contact, "fullName")) {
    wrong.push("package.oracle.signature");
  }
  pkg.laterPageValues.forEach((value, i) => {
    const key = value.key;
    if (key.source === "setting" && !oracleSettingAllowed(key.field, key.qualifier, company)) {
      wrong.push(`package.laterPageValues.${i}`);
    }
  });
  return wrong;
}

// Hosted jobs must match their platform's posting rules. Only a plain careers page
// can use another application path on the original host.
function matchesSource(applyUrl: string, sources: PackageInputs["sources"]): boolean {
  // A host the driver could ever be sent to (genericHost, ADR-0034 item 7), checked early here so
  // Paul is never asked to approve one. The prohibited-site list (packages/sources terms.ts) and
  // the address check stay the driver's: this package can't depend on sources.
  const host = genericHost(applyUrl);
  if (host === null) return false;
  // Older Greenhouse postings can be saved as plain links. A second source
  // or a missing ATS tag must never authorize the generic driver for these.
  if (
    isBrandedGreenhouseSource(applyUrl) ||
    embeddedGreenhouseJob(applyUrl) ||
    sources.some((s) => isBrandedGreenhouseSource(s.url) || embeddedGreenhouseJob(s.url))
  )
    return false;
  if (hostedFormHost(host)) return hostedApplyUrlOf(sources) === applyUrl;
  if (workdayApplication(applyUrl)) {
    const source = genericApplyUrlOf(sources);
    return source !== null && workdayApplication(source) === workdayApplication(applyUrl);
  }
  // Ashby's shared host accepts only this job's own Ashby application page.
  const ashby = ashbyPageOf(sources);
  if (ashby !== null) return applyUrl === ashby;
  if (host === ASHBY_HOST) return false;
  // Oracle's signed package is valid only for the exact employer, site and requisition.
  // A branded board can resolve to another host. Never fall back to a generic form
  // on the branded host or on a second source when the Oracle links disagree.
  if (isOracleCareersHost(host) || sources.some(isOracleSource))
    return oracleApplyUrlOf(sources) === applyUrl;
  const onHost = sources.filter((s) => genericHost(s.url) === host);
  return onHost.length > 0 && onHost.every((s) => s.ats === null);
}

// The URL's host when it is https on the default port with no credentials, else null.
function exactHost(url: string): string | null {
  try {
    const parsed = new URL(url);
    const plain = parsed.port === "" && parsed.username === "" && parsed.password === "";
    return parsed.protocol === "https:" && plain ? parsed.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

// Stores the package behind its Gate request, inside the caller's transaction. It hashes the
// package itself, so the stored hash is always the package's own (the foreign key then ties it to
// the request's pinned hash).
export async function storeGenericPackage(
  scoped: Db,
  candidateId: CandidateId,
  requestId: string,
  pkg: GenericApplicationPackage,
): Promise<void> {
  try {
    await scoped
      .insert(genericApplicationPackage)
      .values({
        candidateId,
        requestId,
        applicationId: pkg.applicationId,
        contentSha256: genericPackageSha256(pkg),
        package: pkg,
      })
      // A replay of the same filing returns the same request: it stores nothing new.
      .onConflictDoNothing({ target: genericApplicationPackage.requestId });
  } catch {
    // A fresh error with no cause: the driver's message lists the insert's parameters, which hold
    // Paul's contact details and answers.
    throw new Error("generic_application_package insert failed");
  }
}
