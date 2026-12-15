import {
  assignTag,
  type Db,
  readPackageInputs,
  recordPackageNeedsHuman,
  requestGenericPackageApproval,
} from "@northstar/db";
import {
  CandidateId,
  generateMailTag,
  isTaggableAddress,
  oracleApplyUrlOf,
  oracleTenantOf,
  resumeFileName,
  taggedAddress,
  type ValueKey,
} from "@northstar/domain";
import { buildOraclePackage, keyForOracleQuestion, type OracleBuildInput } from "./oracle.js";
import {
  basisOf,
  fileRound,
  PLACEHOLDER_ID,
  type PrepareResult,
  READY_TO_PREPARE,
  resumeFiledRound,
  resumeStop,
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
  if (!pdf) add(resumeStop(inputs));
  if (applyUrl === null || !contact || !address || !pdf) return needsYou();

  // Oracle uses the email itself as the account id. Giving the next job a
  // different alias conflicts with the first job's registry entry.
  const tenant = oracleTenantOf(applyUrl);
  if (!tenant) return { kind: "refused", reason: "not_found" };
  const formContact = { ...contact };
  if (isTaggableAddress(contact.email)) {
    const { tag } = await assignTag(db, {
      candidateId: input.candidateId,
      target: { tenantKey: tenant.tenantKey },
      newTag: generateMailTag,
    });
    formContact.email = taggedAddress(contact.email, tag);
  }
  const build = (packageId: string) => {
    const buildInput: OracleBuildInput = {
      packageId,
      applicationId: inputs.application.id,
      applyUrl,
      contact: formContact,
      address,
      resume: { fileName: resumeFileName(formContact, inputs.resume?.format), sha256: pdf },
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

// The question rule an Oracle run answers its employer's Yes/No questions with (NS-391 slice 4b):
// `keyForOracleQuestion` over Paul's settings and the job's stored company, read from storage when
// the run starts, never from the package or the page. The worker binds it as `oracleStepsPorts`'
// `keyForQuestion`. An application it can't read answers nothing, so a required question stops the
// run before Submit.
export function oracleQuestionRule(
  db: Db,
): (input: {
  candidateId: string;
  applicationId: string;
}) => Promise<(label: string) => ValueKey | null> {
  return async ({ candidateId, applicationId }) => {
    const inputs = await readPackageInputs(db, CandidateId.parse(candidateId), applicationId);
    if (inputs === null) return () => null;
    return keyForOracleQuestion(inputs.settings, inputs.companyName);
  };
}
