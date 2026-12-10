import {
  type ContactDetails,
  contactValue,
  FACTUAL_FIELDS,
  type GenericApplicationPackage,
  genericPackageSha256,
  type LaterPageValue,
  MAX_LATER_PAGE_VALUES,
  ORACLE_EMAIL_LOCATOR,
  oracleEmailPage,
  oracleSettingAllowed,
  oracleTenantOf,
  type PackageFile,
  type PreparableSource,
  parseGenericPackage,
} from "@northstar/domain";

// An Oracle Recruiting Cloud package (NS-391 slice 4), plain code with no I/O. Nothing on the site
// is read before Paul approves: its sections are behind an emailed code, and the email step's Next
// sends that email. So the package is the recorded email step plus every value the sections may
// take, from Paul's stored records only (his decision 1 on #817, "approve known parts"). Which
// section field takes which value is decided at fill time through the canon, and a required one
// that takes nothing stops before Submit (decision 3).

// The Oracle posting Northstar applies through: only for a job none of whose sources has an ATS
// (a job site's own host is never this path's), the first source `oracleTenantOf` reads, as it was
// saved. Null for any other job.
export function oracleApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  if (sources.length === 0 || sources.some((s) => s.ats !== null)) return null;
  return sources.find((s) => oracleTenantOf(s.url) !== null)?.url ?? null;
}

export type OracleSetting = { field: string; qualifier: string; value: string };

export type OracleBuildInput = {
  packageId: string;
  applicationId: string;
  applyUrl: string;
  // The contact the package sends: Paul's, its email the application's tagged address.
  contact: ContactDetails;
  resume: PackageFile;
  settings: readonly OracleSetting[];
  // The job's company as stored, for "worked here before"; null when unknown.
  company: string | null;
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

  const later: LaterPageValue[] = [];
  const add = (value: LaterPageValue) => {
    if (later.length < MAX_LATER_PAGE_VALUES) later.push(value);
  };
  add({ key: { source: "contact", field: "firstName" }, value: contact.firstName, maxUses: 1 });
  add({ key: { source: "contact", field: "lastName" }, value: contact.lastName, maxUses: 1 });
  // Never Paul's full name: those are the e-signature's words, which only the `oracle` part types
  // ("Preferred Full Name" waits for a recorded mapping of its own).
  const fullName = contactValue(contact, "fullName");
  if (contact.phone !== null) {
    add({ key: { source: "contact", field: "phone" }, value: contact.phone, maxUses: 1 });
  }
  add({ key: { source: "file", file: "resume" }, value: input.resume.fileName, maxUses: 1 });
  for (const setting of sectionSettings(input.settings, input.company)) add(setting);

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
    laterPageValues: later,
    // The e-signature takes Paul's name as he stored it (decision 4); the Gate makes it again.
    oracle: { tenantKey: tenant.tenantKey, signature: fullName },
  };
  const parsed = parseGenericPackage(pkg);
  if (!parsed.ok) {
    return { ok: false, error: { kind: "InvalidPackage", fields: parsed.error.fields } };
  }
  return { ok: true, value: { package: parsed.value, sha256: genericPackageSha256(parsed.value) } };
}

// The stored settings section 3 may take, in the catalog's order then the qualifier's, so the same
// records always build the same package. "Worked here before" only for this job's company, by its
// stored name (case aside): an answer about another employer never rides along.
function sectionSettings(
  settings: readonly OracleSetting[],
  company: string | null,
): LaterPageValue[] {
  const kept = settings.filter((s) =>
    oracleSettingAllowed(s.field, s.qualifier === "" ? null : s.qualifier, company),
  );
  const order = (field: string) => FACTUAL_FIELDS.indexOf(field as (typeof FACTUAL_FIELDS)[number]);
  kept.sort(
    (a, b) => order(a.field) - order(b.field) || a.qualifier.localeCompare(b.qualifier, "en"),
  );
  return kept.map((s) => ({
    key: {
      source: "setting",
      field: s.field as (typeof FACTUAL_FIELDS)[number],
      qualifier: s.qualifier === "" ? null : s.qualifier,
    },
    value: s.value,
    maxUses: 1,
  }));
}
