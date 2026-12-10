import type { PackageInputs } from "@northstar/db";
import { genericApplyUrlOf } from "@northstar/domain";

// Which page the general filler would open for a job (NS-316 slice 8b, ADR-0034): only for a job
// none of whose sources a deterministic adapter covers (no source has an ATS), the first source
// URL the filler may ever open (genericHost: https, default port, a dotted public name); since
// NS-401 also an Ashby-only job's own application page. The Gate asks the same of the package
// (requestGenericPackageApproval: every source on the apply host has no ATS, or that exact page). Null for any other job, which stays on the deterministic path. Since NS-380 the rule
// lives in packages/domain (`preparableKind`), which the queueing rule asks too.
export function genericApplyUrl(sources: PackageInputs["sources"]): string | null {
  return genericApplyUrlOf(sources);
}
