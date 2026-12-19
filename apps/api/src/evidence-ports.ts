import { type Db, readFailureEvidenceRows, recordEvidenceExport } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import { evidenceWindow, failureEvidence } from "@northstar/funnel";
import { EvidenceBody, type EvidencePorts } from "./evidence.js";

// The failure-evidence export's wiring (NS-550, ADR-0089), in this order: read the candidate's own
// stops, shape the bundle, check it against the answer's own schema, then record its
// `evidence.exported` event. A bundle the endpoint would refuse is never logged as exported, and
// anything that throws before the record writes no event (the endpoint answers 503).
export function evidenceExportPorts(
  db: Db,
  candidateId: () => Promise<CandidateId>,
  now: () => Date = () => new Date(),
): EvidencePorts {
  return {
    exportBundle: async (days) => {
      const at = now();
      const window = evidenceWindow(at, days);
      const owner = await candidateId();
      const read = await readFailureEvidenceRows(db, owner, window.since);
      const body = EvidenceBody.parse(failureEvidence(read, at, window.days));
      const recorded = await recordEvidenceExport(
        db,
        owner,
        {
          days: body.window.days,
          items: body.items.length,
          capped: body.capped,
          bundleSha256: body.bundleSha256,
        },
        at,
      );
      if (!recorded.ok) throw new Error("evidence export not recorded");
      return body;
    },
  };
}
