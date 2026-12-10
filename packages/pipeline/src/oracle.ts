import {
  type ContactDetails,
  contactValue,
  type GenericApplicationPackage,
  genericPackageSha256,
  type LaterPageValue,
  ORACLE_EMAIL_LOCATOR,
  oracleEmailPage,
  oracleTenantOf,
  type PackageFile,
  type PreparableSource,
  parseGenericPackage,
} from "@northstar/domain";

// An Oracle Recruiting Cloud package (NS-391 slice 4), plain code with no I/O. Nothing on the site
// is read before Paul approves: its sections are behind an emailed code, and the email step's Next
// sends that email. So the package is the recorded email step plus the values the sections may take,
// from Paul's stored records only (his decision 1 on #817, "approve known parts").
//
// The producer lists only what needs no tick (ADR-0034 item 6, NS-162 slice 3): his contact details
// and the resume. The settings section 3's Yes/No questions take (work authorization, sponsorship,
// the NS-397 eligibility answers, "worked here before") need Paul's own tick in To approve, and the
// Gate keeps those to `oracleSettingAllowed` (decision 3). A required question nothing fills stops
// before Submit.

// The Oracle posting Northstar applies through: only for a job none of whose sources has an ATS
// (a job site's own host is never this path's), the first source `oracleTenantOf` reads, as it was
// saved. Null for any other job.
export function oracleApplyUrlOf(sources: readonly PreparableSource[]): string | null {
  if (sources.length === 0 || sources.some((s) => s.ats !== null)) return null;
  return sources.find((s) => oracleTenantOf(s.url) !== null)?.url ?? null;
}

export type OracleBuildInput = {
  packageId: string;
  applicationId: string;
  applyUrl: string;
  // The contact the package sends: Paul's, its email the application's tagged address.
  contact: ContactDetails;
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
