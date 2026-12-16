import {
  type ApplicationPackage,
  type CandidateId,
  type GenericApplicationPackage,
  genericPackageSha256,
  packageSha256,
  parseGenericPackage,
  parsePackage,
} from "@northstar/domain";
import { and, desc, eq } from "drizzle-orm";
import { applicationPackage } from "./application-package-schema.js";
import type { Db } from "./db.js";
import { genericApplicationPackage } from "./generic-package-schema.js";
import { readPipelineState } from "./pipeline-state-read.js";

// The newest round's stored package for one application (NS-459), for a fill-only run only: it
// fills a form and never presses, so it needs no approval, but it fills only what a producer filed
// with the Gate (the Gate's own derivation and checks). Read-only, the candidate's own application,
// the round `readPipelineState` names, and only when the stored package still parses and hashes to
// what its row pins. Null otherwise. The package holds Paul's contact details and answers: its one
// caller hands it to the browser on his own computer, never to an event, span, log or error.

export type RoundPackage =
  | { kind: "deterministic"; package: ApplicationPackage }
  | { kind: "generic"; package: GenericApplicationPackage };

export async function readRoundPackage(
  db: Db,
  candidateId: CandidateId,
  applicationId: string,
): Promise<RoundPackage | null> {
  const state = await readPipelineState(db, candidateId, applicationId);
  if (state?.packageSha256 == null) return null;
  if (state.packageKind === "generic") {
    const [row] = await db
      .select({ package: genericApplicationPackage.package })
      .from(genericApplicationPackage)
      .where(
        and(
          eq(genericApplicationPackage.candidateId, candidateId),
          eq(genericApplicationPackage.applicationId, applicationId),
          eq(genericApplicationPackage.contentSha256, state.packageSha256),
        ),
      )
      .orderBy(desc(genericApplicationPackage.createdAt), desc(genericApplicationPackage.id))
      .limit(1);
    const parsed = row ? parseGenericPackage(row.package) : null;
    return parsed?.ok &&
      parsed.value.applicationId === applicationId &&
      genericPackageSha256(parsed.value) === state.packageSha256
      ? { kind: "generic", package: parsed.value }
      : null;
  }
  const [row] = await db
    .select({ package: applicationPackage.package })
    .from(applicationPackage)
    .where(
      and(
        eq(applicationPackage.candidateId, candidateId),
        eq(applicationPackage.applicationId, applicationId),
        eq(applicationPackage.contentSha256, state.packageSha256),
      ),
    )
    .orderBy(desc(applicationPackage.createdAt), desc(applicationPackage.id))
    .limit(1);
  const parsed = row ? parsePackage(row.package) : null;
  return parsed?.ok &&
    parsed.value.applicationId === applicationId &&
    packageSha256(parsed.value) === state.packageSha256
    ? { kind: "deterministic", package: parsed.value }
    : null;
}
