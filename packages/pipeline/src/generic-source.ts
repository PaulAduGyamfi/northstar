import type { PackageInputs } from "@northstar/db";
import { genericHost } from "@northstar/domain";

// Which page the general filler would open for a job (NS-316 slice 8b, ADR-0034): only for a job
// none of whose sources a deterministic adapter covers (no source has an ATS), the first source
// URL the filler may ever open (genericHost: https, default port, a dotted public name). The Gate
// asks the same of the package (requestGenericPackageApproval: every source on the apply host has
// no ATS). Null for any other job, which stays on the deterministic path.
export function genericApplyUrl(sources: PackageInputs["sources"]): string | null {
  if (sources.length === 0 || sources.some((s) => s.ats !== null)) return null;
  return sources.find((s) => genericHost(s.url) !== null)?.url ?? null;
}
