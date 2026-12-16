import type { PackageInputs } from "@northstar/db";
import { genericApplyUrlOf } from "@northstar/domain";

// Queueing, preparation and the Gate share the domain rule for generic pages and
// typed postings on a supported shared host (NS-380, ADR-0034).
export function genericApplyUrl(sources: PackageInputs["sources"]): string | null {
  return genericApplyUrlOf(sources);
}
