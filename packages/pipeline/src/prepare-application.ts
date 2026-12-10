import type { Db } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { type PrepareResult, preparePackage } from "./prepare.js";
import { prepareOraclePackage } from "./prepare-oracle.js";

// One queued application's package step, whichever producer builds it (NS-391 slice 4b): the
// Greenhouse path and the by-hand stop in `preparePackage`, and an Oracle posting through
// `prepareOraclePackage`, which opens nothing and so runs where `preparePackage` runs. A general
// filler job still answers `generic`: its producer opens a page and runs in the browser pool.
// A file of its own because `prepare-oracle.ts` builds on `prepare.ts`.
export async function prepareApplication(
  db: Db,
  input: { candidateId: CandidateId; applicationId: string },
  onDraftable?: Parameters<typeof preparePackage>[2],
  options?: Parameters<typeof preparePackage>[3],
): Promise<PrepareResult> {
  const prepared = await preparePackage(db, input, onDraftable, options);
  if (prepared.kind !== "oracle") return prepared;
  return prepareOraclePackage(db, input);
}
