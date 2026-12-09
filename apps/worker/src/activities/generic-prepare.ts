import { CandidateId } from "@northstar/domain";
import type { PrepareResult } from "@northstar/pipeline";
import { ApplicationFailure } from "@temporalio/common";
import type { PackageStep, PipelineInput } from "../workflows/pipeline-plan.js";
import { packageStep, scrubbed } from "./pipeline.js";

// The general filler's producer on the apply-browser pool (NS-316 slice 8b, ADR-0034 item 5):
// it opens the job's apply page once through the checked browser, reads its form, maps it in code
// and files the package with the Gate, or records why Paul is needed. It types, presses and
// submits nothing. It runs where submissions run (the browser pool, only while sending is on),
// since the visit opens an untrusted page. Ids and codes cross Temporal; the page, the map and
// Paul's values stay in this process.

export type GenericPreparePorts = {
  // prepareGenericPackage, bound to the Apply Gateway's readGenericPage for this candidate.
  prepare: (candidateId: CandidateId, applicationId: string) => Promise<PrepareResult>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function createGenericPrepareActivities(ports: GenericPreparePorts) {
  return {
    prepareGenericPackage: scrubbed(async (args: PipelineInput): Promise<PackageStep> => {
      const candidateId = CandidateId.safeParse(args.candidateId);
      if (!candidateId.success || !UUID.test(args.applicationId)) {
        throw ApplicationFailure.nonRetryable("ids are not uuids", "InvalidInput");
      }
      const prepared = await ports.prepare(candidateId.data, args.applicationId);
      return packageStep(prepared, "generic_filed");
    }),
  };
}

export type GenericPrepareActivities = ReturnType<typeof createGenericPrepareActivities>;
