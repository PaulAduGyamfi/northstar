import {
  type Db,
  readAccountTenant,
  readConsentPolicy,
  readLinkCandidates,
  recordConsent,
  registerTenant,
} from "@northstar/db";
import type { KeyForQuestion } from "../browser/oracle-plan.js";
import type { ApplyPorts } from "../ports.js";
import type { VerificationPort } from "./verification.js";

// An Oracle package's steps on the real write paths (NS-391 slice 3d-2), bound by the worker: the
// tenant registry, the company's own mail domains Paul entered, his consent policy and the notice
// record, each through its own write path, so each check stays where it is. The verification wait
// and the question reader come from the caller (the worker's mail reads and the pipeline's rule).

export function dbOracleSteps(
  db: Db,
  deps: {
    verification: VerificationPort;
    keyForQuestion: (input: {
      candidateId: string;
      applicationId: string;
    }) => Promise<KeyForQuestion>;
  },
): NonNullable<ApplyPorts["oracleSteps"]> {
  return {
    signIn: async ({ candidateId, applicationId, tenantKey, siteUrl, email }) => {
      // Registered under the package's own email the first time (spec 3b): `recordConsent` keeps a
      // notice against a registered tenant. A tenant registered earlier keeps its address, and the
      // sign-in's registry check stops on another one (`account_changed`). A refused registration
      // leaves none, and the run stops as `not_registered`.
      await registerTenant(db, { candidateId, tenantKey, tenantUrl: siteUrl, accountEmail: email });
      return {
        readTenant: async () => {
          const tenant = await readAccountTenant(db, candidateId, tenantKey);
          return tenant === null
            ? null
            : { status: tenant.status, email: tenant.email, paulOwned: tenant.paulOwned };
        },
        verification: deps.verification,
        // The application's own company's domains, as Paul entered them (decision 2); none, and
        // the code step is his.
        senderDomains: async () => {
          const open = await readLinkCandidates(db, candidateId);
          return open.find((a) => a.applicationId === applicationId)?.companyDomains ?? [];
        },
        consentPolicy: () => readConsentPolicy(db, candidateId),
        recordConsent: async (notice) =>
          (
            await recordConsent(db, {
              candidateId,
              tenantKey,
              kind: notice.kind,
              noticeUrl: notice.url,
              text: notice.text,
            })
          ).ok,
      };
    },
    keyForQuestion: ({ candidateId, applicationId }) =>
      deps.keyForQuestion({ candidateId, applicationId }),
  };
}
