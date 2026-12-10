import {
  type ContactDetails,
  contactValue,
  type GenericApplicationPackage,
  genericPackageSha256,
  isDisguisedLabel,
  isNegatedQuestion,
  type LaterPageValue,
  ORACLE_EMAIL_LOCATOR,
  oracleEmailPage,
  oracleSettingAllowed,
  oracleTenantOf,
  type PackageFile,
  POSTAL_ADDRESS_FIELDS,
  type PostalAddress,
  parseGenericPackage,
  type ValueKey,
} from "@northstar/domain";
import { answerFactual, QUALIFIED_FIELDS, type Setting } from "@northstar/profile";
import { isFactualField, knownWording } from "./generic.js";

// An Oracle Recruiting Cloud package (NS-391 slice 4), plain code with no I/O. Nothing on the site
// is read before Paul approves: its sections are behind an emailed code, and the email step's Next
// sends that email. So the package is the recorded email step plus the values the sections may take,
// from Paul's stored records only (his decision 1 on #817, "approve known parts").
//
// The producer lists only what needs no tick (ADR-0034 item 6, NS-162 slice 3): his contact details,
// his postal address (slice 4b: section 1 requires it, decision 5) and the resume. The settings section 3's Yes/No questions take (work authorization, sponsorship,
// the NS-397 eligibility answers, "worked here before") need Paul's own tick in To approve, and the
// Gate keeps those to `oracleSettingAllowed` (decision 3). A required question nothing fills stops
// before Submit.

// The Oracle posting a job applies through is `oracleApplyUrlOf` (`packages/domain`, NS-391 slice
// 4b), the rule the queue and the package step share.
export { oracleApplyUrlOf } from "@northstar/domain";

export type OracleBuildInput = {
  packageId: string;
  applicationId: string;
  applyUrl: string;
  // The contact the package sends: Paul's, its email the application's tagged address.
  contact: ContactDetails;
  // Paul's stored postal address: each part he gave is listed once (an empty optional part none).
  address: PostalAddress;
  resume: PackageFile;
};

export type OracleBuilt = { package: GenericApplicationPackage; sha256: string };
export type OracleBuildError = { kind: "NotOracle" } | { kind: "InvalidPackage"; fields: string[] };

export function buildOraclePackage(
  input: OracleBuildInput,
): { ok: true; value: OracleBuilt } | { ok: false; error: OracleBuildError } {
  const tenant = oracleTenantOf(input.applyUrl);
  if (tenant === null) return { ok: false, error: { kind: "NotOracle" } };
  const host = new URL(input.applyUrl).hostname.replace(/\.+$/, "");
  const { contact } = input;

  const later: LaterPageValue[] = [
    { key: { source: "contact", field: "firstName" }, value: contact.firstName, maxUses: 1 },
    { key: { source: "contact", field: "lastName" }, value: contact.lastName, maxUses: 1 },
  ];
  if (contact.phone !== null) {
    later.push({ key: { source: "contact", field: "phone" }, value: contact.phone, maxUses: 1 });
  }
  for (const field of POSTAL_ADDRESS_FIELDS) {
    const value = input.address[field];
    if (value !== null) later.push({ key: { source: "address", field }, value, maxUses: 1 });
  }
  later.push({ key: { source: "file", file: "resume" }, value: input.resume.fileName, maxUses: 1 });

  const pkg: GenericApplicationPackage = {
    packageId: input.packageId,
    applicationId: input.applicationId,
    ats: "generic",
    applyUrl: input.applyUrl,
    contact,
    resume: input.resume,
    firstPage: {
      page: oracleEmailPage(host),
      fields: [
        {
          locator: ORACLE_EMAIL_LOCATOR,
          key: { source: "contact", field: "email" },
          optionIndex: null,
          value: contact.email,
        },
      ],
    },
    // Never Paul's full name: those are the e-signature's words, which only the `oracle` part types
    // ("Preferred Full Name" waits for a recorded mapping of its own).
    laterPageValues: later,
    // The e-signature takes Paul's name as he stored it (decision 4); the Gate makes it again.
    oracle: { tenantKey: tenant.tenantKey, signature: contactValue(contact, "fullName") },
  };
  const parsed = parseGenericPackage(pkg);
  if (!parsed.ok) {
    return { ok: false, error: { kind: "InvalidPackage", fields: parsed.error.fields } };
  }
  return { ok: true, value: { package: parsed.value, sha256: genericPackageSha256(parsed.value) } };
}

// The setting an Oracle section's Yes/No question asks for (NS-391 slice 4b), by code alone: the
// gateway's `KeyForQuestion` port (`planOracleSection`), which the worker binds per run with Paul's
// settings read then and the job's stored company. The same reading the general filler gives a
// label (`checkFieldMap`'s setting rule): never a negated or disguised question, only one
// `answerFactual` answers from a stored setting, every word of it the canonical question's own
// wording (so "Will your spouse require sponsorship?" asks for nothing), the answer a plain Yes or
// No, and only a setting an Oracle package may carry (`oracleSettingAllowed`). Null otherwise: the
// question stays unanswered, and a required one stops the run before Submit. The key only names a
// setting; the value typed is still the approved package's own.
export function keyForOracleQuestion(
  settings: readonly Setting[],
  company: string | null,
): (label: string) => ValueKey | null {
  return (label) => {
    if (isNegatedQuestion(label) || isDisguisedLabel(label)) return null;
    const found = answerFactual(label, settings);
    if (found.status !== "answered") return null;
    const field = found.setting.field;
    if (!isFactualField(field)) return null;
    // Belt and braces: every setting `oracleSettingAllowed` names is a Yes/No one today, and the
    // gateway types only an exact Yes or No. This keeps it so if that list grows.
    if (found.answer !== "Yes" && found.answer !== "No") return null;
    if (!knownWording(label, found.canonical.id, "", found.setting.qualifier)) return null;
    // An unkeyed field's stored qualifier is empty; the key says null (`codeKey`'s form).
    const qualifier = QUALIFIED_FIELDS.has(field) ? found.setting.qualifier : null;
    if (!oracleSettingAllowed(field, qualifier, company)) return null;
    return { source: "setting", field, qualifier };
  };
}
