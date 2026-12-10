import {
  type Db,
  readPackageInputs,
  recordPackageNeedsHuman,
  requestGenericPackageApproval,
} from "@northstar/db";
import { type CandidateId, oracleApplyUrlOf, resumeFileName } from "@northstar/domain";
import { buildOraclePackage, type OracleBuildInput } from "./oracle.js";
import {
  basisOf,
  fileRound,
  PLACEHOLDER_ID,
  type PrepareResult,
  READY_TO_PREPARE,
  withTag,
} from "./prepare.js";

// The Oracle Recruiting Cloud producer (NS-391 slice 4): for a queued application whose job's
// posting is on an Oracle candidate site, build the package from Paul's stored records alone
// (buildOraclePackage: nothing on the site is opened) and file it with the Gate's
// requestGenericPackageApproval, which resolves every value again, makes the tenant and the
// e-signature itself, and lets no policy approve it. Anything missing is Paul's visible
// `package.needs_human`, codes and counts only. It never opens a page, types, presses or submits.
export async function prepareOraclePackage(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
): Promise<PrepareResult> {
  const inputs = await readPackageInputs(db, input.candidateId, input.applicationId);
  if (!inputs) return { kind: "refused", reason: "not_found" };
  if (!READY_TO_PREPARE.includes(inputs.application.status)) {
    return { kind: "refused", reason: "not_queued" };
  }

  const reasons: Record<string, number> = {};
  const add = (code: string, n = 1) => {
    reasons[code] = (reasons[code] ?? 0) + n;
  };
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

  const applyUrl = oracleApplyUrlOf(inputs.sources);
  const contact = inputs.contact;
  const pdf = inputs.resume?.pdfSha256 ?? null;
  // The form's first section requires an address (decision 5): without one stored, the run would
  // only stop before Submit, so Paul hears it now, before anything waits for his OK.
  const address = inputs.address;
  if (applyUrl === null) add("no_apply_page");
  if (!contact) add("no_contact");
  if (!address) add("no_address");
  if (!pdf) add("no_resume_file");
  if (applyUrl === null || !contact || !address || !pdf) return needsYou();

  // The application's tagged address, kept for good once assigned, so a rerun builds the same
  // package (NS-248), as the other producers do.
  const formContact = await withTag(
    db,
    { candidateId: input.candidateId, applicationId: inputs.application.id },
    contact,
  );
  const build = (packageId: string) => {
    const buildInput: OracleBuildInput = {
      packageId,
      applicationId: inputs.application.id,
      applyUrl,
      contact: formContact,
      address,
      resume: { fileName: resumeFileName(formContact), sha256: pdf },
    };
    return buildOraclePackage(buildInput);
  };

  const draft = build(PLACEHOLDER_ID);
  if (!draft.ok) {
    add(
      "invalid_package",
      draft.error.kind === "InvalidPackage" ? Math.max(1, draft.error.fields.length) : 1,
    );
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
      // The same records under the package's own id: it can't stop for Paul now.
      const built = build(packageId);
      if (!built.ok) throw new Error("oracle package changed between its two builds");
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
