import { createHash } from "node:crypto";
import {
  type CandidateId,
  err,
  hostedAdapter,
  isOracleHost,
  ok,
  type Result,
  type SubmissionAts,
} from "@northstar/domain";
import type { Span } from "@opentelemetry/api";
import type { ApplyPorts } from "./ports.js";
import type { HeldBack } from "./submit.js";

// The Apply Gateway's kill switches and breaker (NS-206, RES-002, RES-008, ADR-0007). The
// switch and breaker names follow packages/db's patterns: `auto_apply` and `adapter:<ats>`
// switches, one `ats:<ats>` breaker per ATS.

export const AUTO_APPLY_SWITCH = "auto_apply";
// An adapter's switch: a submission ATS's own, or a site the general filler drives with its own
// steps (`ashby`, `oracle`), which Paul can pause on its own.
export const adapterSwitch = (adapter: SubmissionAts | ExtraAdapter) => `adapter:${adapter}`;
export type ExtraAdapter = "ashby" | "oracle" | "lever" | "workable";
export const atsDependency = (ats: SubmissionAts) => `ats:${ats}`;
// The general filler's breaker is per apply host (NS-316 slice 6, ADR-0034 item 5): one site that
// fails never pauses the others. Named by the first 16 hex of the host's SHA-256, not the host:
// a host may hold "--" (every punycode name does), which the breaker's name rule refuses, and a
// hash also keeps the site's name out of the breaker table and Status.
export const genericDependency = (host: string) =>
  `ats:generic:${createHash("sha256").update(host).digest("hex").slice(0, 16)}`;

// Ashby's application page is filled by the general filler (NS-373), but it is still Ashby's own
// site: pausing Ashby (`adapter:ashby`) pauses it too, on the read before approval and the send.
export const ASHBY_APPLY_HOST = "jobs.ashbyhq.com";
// An Oracle Recruiting Cloud tenant (NS-391 slice 3d) is driven by its own steps: pausing Oracle
// (`adapter:oracle`) pauses every employer's Oracle site, on the send.
export function genericExtraSwitches(host: string): readonly ExtraAdapter[] {
  if (host === ASHBY_APPLY_HOST) return ["ashby"];
  const adapter = hostedAdapter(host);
  if (adapter) return [adapter];
  return isOracleHost(host) ? ["oracle"] : [];
}

type GuardPorts = Pick<ApplyPorts, "isSubsystemOn" | "acquireCall">;

// Asks auto_apply, then the adapter's switch, then the ATS's breaker, at the moment the gateway
// acts. Allowed: the probe's token (null for an ordinary call), which goes back with the report.
// A check that throws holds the submission back (fail safe: no unguarded submission).
export async function admit(
  ports: GuardPorts,
  candidateId: CandidateId,
  ats: SubmissionAts,
  span: Span,
  // The breaker to ask: the ATS's own, or a generic apply host's (genericDependency).
  dependency: string = atsDependency(ats),
  // More adapters' switches to ask after this one's (genericExtraSwitches).
  extra: readonly ExtraAdapter[] = [],
  // Whole switch names to ask last: the built-in rule's own and its site's (NS-552,
  // `profileRuleSwitches`), so pausing either holds an approved send back.
  switches: readonly string[] = [],
): Promise<Result<string | null, HeldBack>> {
  const held = (by: HeldBack["by"], what: string, retryAt: Date | null = null) => {
    span.setAttribute("northstar.apply.held_by", by);
    return err({ kind: "HeldBack" as const, by, what, retryAt });
  };
  try {
    for (const subsystem of [
      AUTO_APPLY_SWITCH,
      adapterSwitch(ats),
      ...extra.map(adapterSwitch),
      ...switches,
    ]) {
      if (!(await ports.isSubsystemOn(candidateId, subsystem))) {
        return held("kill_switch", subsystem);
      }
    }
    const decision = await ports.acquireCall(candidateId, dependency);
    if (!decision.allowed) return held("breaker", dependency, decision.retryAt);
    return ok(decision.probe ? decision.probeToken : null);
  } catch (error) {
    // The error's name only: a database error's message can quote a row or a host.
    span.setAttribute("northstar.apply.guard_error", error instanceof Error ? error.name : "Error");
    return held("guard_error", dependency);
  }
}
