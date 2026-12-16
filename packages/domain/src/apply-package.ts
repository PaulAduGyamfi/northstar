import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "./canonical-json.js";
import { err, ok, type Result } from "./result.js";

// An application package as the Apply Gateway sends it (APPLY-001, NS-120). Paul approves its
// SHA-256 (ADR-0017), and the gateway recomputes the hash from exactly what it is about to send,
// so an approval of one version never lets another version out.

// The ATSs with a deterministic adapter today (APPLY-002, P1).
// SmartRecruiters since NS-173 (APPLY-002 P2).
export const APPLY_ATS = ["greenhouse", "lever", "ashby", "smartrecruiters"] as const;
export const ApplyAts = z.enum(APPLY_ATS);
export type ApplyAts = z.infer<typeof ApplyAts>;
// What the submission ledger records a claim under (NS-316 slice 6): a deterministic adapter's
// ATS, or `generic` for the general filler (ADR-0034).
export const SUBMISSION_ATS = [...APPLY_ATS, "generic"] as const;
export type SubmissionAts = (typeof SUBMISSION_ATS)[number];

// The Gate's `adapter` fact, derived from the stored package's ATS through this fixed list, never
// from the producer (ADR-0034 item 9). Only an ATS with a deterministic adapter reads as `known`;
// anything else, the general filler's packages included, reads as `generic`, so it fails closed:
// `evaluatePolicies` never auto-approves a generic form (APPLY-003).
// Its own literal, not `APPLY_ATS`: widening the package schema for a new ATS must never make that
// ATS `known` by accident. A test pins it, and the gateway's parity test checks every name here has
// a deterministic adapter.
export const DETERMINISTIC_ADAPTER_ATS = [
  "greenhouse",
  "lever",
  "ashby",
  "smartrecruiters",
] as const;
// A Set, not an object: `__proto__` or `constructor` is never a key it holds.
const KNOWN_ADAPTER_ATS: ReadonlySet<string> = new Set<string>(DETERMINISTIC_ADAPTER_ATS);
export const adapterKindOf = (ats: string): "known" | "generic" =>
  KNOWN_ADAPTER_ATS.has(ats) ? "known" : "generic";

const Sha256 = z.string().regex(/^[0-9a-f]{64}$/);

// A file the gateway uploads, named by its content hash so the bytes can be checked at send time.
export const PackageFile = z
  .object({ fileName: z.string().trim().min(1).max(200), sha256: Sha256 })
  .strict();
export type PackageFile = z.infer<typeof PackageFile>;

// The applicant's contact details, typed into each form's standard fields by the adapters.
// Paul's own data (NS-227 slice 3 stores it in packages/db with this same schema).
export const ContactDetails = z
  .object({
    firstName: z.string().trim().min(1).max(100),
    lastName: z.string().trim().min(1).max(100),
    email: z.email(),
    phone: z.string().trim().min(1).max(40).nullable(),
  })
  .strict();
export type ContactDetails = z.infer<typeof ContactDetails>;

export const ApplicationPackage = z
  .object({
    packageId: z.uuid(),
    applicationId: z.uuid(),
    ats: ApplyAts,
    // The ATS's own id for the posting: with the ATS it names the requisition (APPLY-009).
    postingId: z.string().trim().min(1).max(200),
    // Checked against the adapter's own hosts by the gateway; https only here.
    applyUrl: z.url({ protocol: /^https$/ }),
    contact: ContactDetails,
    resume: PackageFile,
    coverLetter: PackageFile.nullable(),
    // Files Paul added for this application's other upload fields (#794 item 11: a transcript, a
    // work sample), keyed by the form's own field name. Absent when there are none, so a package
    // without them hashes as it always did.
    extraFiles: z
      .array(z.object({ field: z.string().min(1).max(200), file: PackageFile }).strict())
      .min(1)
      .max(5)
      .refine((files) => new Set(files.map((f) => f.field)).size === files.length, {
        message: "one file per field",
      })
      .optional(),
    // Only for confirmed Greenhouse checkbox groups. Binds the wording and
    // the entire ordered list, including options the applicant did not pick.
    selectionIds: z
      .record(
        z
          .string()
          .regex(/^question_\d+\[\]$/)
          .max(200),
        z.string().regex(/^field-[0-9a-f]{16}$/),
      )
      .refine((ids) => Object.keys(ids).length <= 200)
      .optional(),
    // The field map: one value per form field the package fills beyond the standard ones, keyed
    // by the form's own field name (`question_123`, `cards[…]`, an Ashby field id).
    fields: z
      .record(
        z.string().min(1).max(200),
        z.union([z.string().max(10_000), z.array(z.string().max(500)).max(50)]),
      )
      .refine((f) => Object.keys(f).length <= 200, { message: "too many fields" }),
  })
  .strict();
export type ApplicationPackage = z.infer<typeof ApplicationPackage>;

export type InvalidPackage = { kind: "InvalidPackage"; fields: string[] };

// Checks a package; the error names the bad fields, never their values.
export function parsePackage(input: unknown): Result<ApplicationPackage, InvalidPackage> {
  const parsed = ApplicationPackage.safeParse(input);
  if (parsed.success) return ok(parsed.data);
  const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".")))];
  return err({ kind: "InvalidPackage", fields });
}

// The approval subject for a package: one package is one send (ADR-0017 item 6).
export const packageSubject = (pkg: ApplicationPackage): string =>
  `application_package:${pkg.packageId}`;

// SHA-256 (hex) of the package's canonical JSON: what the producer asks Paul to approve and what
// the gateway presents to verifyApproval.
export function packageSha256(pkg: ApplicationPackage): string {
  return createHash("sha256").update(canonicalJson(pkg)).digest("hex");
}

// Why a submission stopped and waits for Paul's hands (APPLY-006, ADR-0003). Codes only: the feed
// and events carry these, never page text.
export const NEEDS_HUMAN_REASONS = [
  // A challenge the gateway never solves.
  "captcha",
  "login",
  "mfa",
  "account",
  // The form no longer matches the package.
  "unmapped_required",
  "form_changed",
  // Submitted, but no confirmation page was recognized.
  "no_confirmation",
  // The browser failed after the claim: it may or may not have gone out.
  "driver_error",
  // A claim from an earlier run never finished (a crash): never retried blindly.
  "outcome_unknown",
  // The application wasn't awaiting approval when the gateway started.
  "status_conflict",
] as const;
export type NeedsHumanReason = (typeof NEEDS_HUMAN_REASONS)[number];

// What the resume is called on the form: Paul's name in letters, digits and hyphens only.
export function resumeFileName(
  contact: { firstName: string; lastName: string },
  format: "pdf" | "docx" = "pdf",
): string {
  return namedFile(contact, "resume").replace(/\.pdf$/, `.${format}`);
}

// What Paul's own cover letter is called on the form (NS-390 slice 2b), by the same rule.
export function coverLetterFileName(contact: { firstName: string; lastName: string }): string {
  return namedFile(contact, "cover-letter");
}

// What a file Paul added for another upload field is called on the form (#794 item 11): numbered
// in the package's order, since the form's label is the employer's text.
export function extraFileName(contact: { firstName: string; lastName: string }, n: number): string {
  return namedFile(contact, `file-${n}`);
}

function namedFile(contact: { firstName: string; lastName: string }, what: string): string {
  const part = (s: string) =>
    s
      .normalize("NFKD")
      // Accents split off by NFKD go first, so "Renée" reads "Renee", not "Rene-e".
      .replace(/\p{M}/gu, "")
      .replace(/[^A-Za-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      // Each part is cut, never the "-resume.pdf" ending.
      .slice(0, 80)
      .replace(/-+$/, "");
  const first = part(contact.firstName);
  const last = part(contact.lastName);
  return first && last ? `${first}-${last}-${what}.pdf` : `${what}.pdf`;
}
