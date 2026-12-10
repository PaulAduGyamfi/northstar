import type { OracleField } from "../browser/oracle-collect.js";
import {
  type KeyForQuestion,
  type OracleAction,
  type OracleApproved,
  planOracleSection,
} from "../browser/oracle-plan.js";
import type { Challenge, SiteStep } from "./run.js";

// Filling Oracle Recruiting Cloud's sections after the sign-in (NS-391 slice 3c), as plain code
// over the page's port. Each section is read, planned from the approved values only
// (`planOracleSection`), filled and read back before its Next. The last section is filled but its
// Submit is never pressed here: the caller (3d) presses it under the Apply Gateway's claim and
// pacing. A required field nothing approved fills stops the run on that section, before Submit,
// with the draft left on the site for Paul (decision 1).

// The most sections a run walks: the recording shows four; more is a form it doesn't know.
export const MAX_ORACLE_SECTIONS = 8;

// The page's side (`createOracleSite`'s section methods).
export type OracleSectionSite = {
  // The section the page shows now, with its fields as `checkOracleView` checked them.
  section(): Promise<SiteStep<{ last: boolean; fields: OracleField[] }>>;
  // Carries out a plan and reads every value back; `unknown` when any didn't take.
  fill(actions: readonly OracleAction[]): Promise<SiteStep<"filled">>;
  // Reads the section again (the same fields, every value still there, the honeypot empty),
  // presses Next and waits for the next section.
  next(actions: readonly OracleAction[]): Promise<SiteStep<"next">>;
};

export type OracleSectionsOutcome =
  // Every section filled; the last one's Submit waits for the caller.
  | { kind: "ready_to_submit"; sections: number }
  // A required field nothing approved fills: by locator only, never a label or value.
  | { kind: "unmapped_required"; missing: string[] }
  | { kind: "challenge"; challenge: Challenge }
  // A page the recording doesn't show, a value that didn't take, or more sections than it knows.
  | { kind: "unknown" };

export async function fillOracleSections(
  site: OracleSectionSite,
  approved: OracleApproved,
  keyForQuestion: KeyForQuestion,
): Promise<OracleSectionsOutcome> {
  let uses: ReadonlyMap<number, number> = new Map();
  for (let n = 1; n <= MAX_ORACLE_SECTIONS; n++) {
    const read = await site.section();
    if (!read.ok) return failed(read);
    const plan = planOracleSection(read.value.fields, approved, keyForQuestion, uses);
    if (plan.kind === "stop") return { kind: "unmapped_required", missing: plan.missing };
    uses = plan.uses;
    const filled = await site.fill(plan.actions);
    if (!filled.ok) return failed(filled);
    if (read.value.last) return { kind: "ready_to_submit", sections: n };
    const moved = await site.next(plan.actions);
    if (!moved.ok) return failed(moved);
  }
  return { kind: "unknown" };
}

function failed(step: Exclude<SiteStep<unknown>, { ok: true }>): OracleSectionsOutcome {
  return "challenge" in step
    ? { kind: "challenge", challenge: step.challenge }
    : { kind: "unknown" };
}
