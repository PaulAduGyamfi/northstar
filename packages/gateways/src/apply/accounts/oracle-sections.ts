import { trace } from "@opentelemetry/api";
import type { OracleField } from "../browser/oracle-collect.js";
import {
  type KeyForQuestion,
  type OracleAction,
  type OracleApproved,
  planOracleSection,
} from "../browser/oracle-plan.js";
import { OracleStepFailed } from "./oracle-run.js";
import type { Challenge, SiteStep } from "./run.js";

// Filling Oracle Recruiting Cloud's sections after the sign-in (NS-391 slice 3c), as plain code
// over the page's port. Each section is read, planned from the approved values only
// (`planOracleSection`), filled and read back before its Next. The last section is filled but its
// Submit is never pressed here: the caller (3d) presses it under the Apply Gateway's claim and
// pacing. A required field nothing approved fills stops the run on that section, before Submit,
// with the draft left on the site for Paul (decision 1).

// The most sections a run walks: the recording shows four; more is a form it doesn't know.
export const MAX_ORACLE_SECTIONS = 8;
// How many times one section is planned and filled: once, then again after a choice (the country)
// changed which boxes it shows (the recording), at most this many times in all.
export const MAX_SECTION_PASSES = 3;

// The page's side (`createOracleSite`'s section methods).
export type OracleSectionSite = {
  // Only explicit receipt words on this posting's confirmation page.
  receipt?(): Promise<string | null>;
  // The section the page shows now, with its fields as `checkOracleView` checked them.
  section(): Promise<SiteStep<{ last: boolean; fields: OracleField[]; savedItems: number }>>;
  // Carries out a plan on the section `section` last read (another one is unknown) and reads
  // every value back; `unknown` when any didn't take.
  fill(actions: readonly OracleAction[]): Promise<SiteStep<"filled">>;
  // Reads the section again (the same fields, every value still there, the honeypot empty),
  // presses Next and waits for the next section.
  next(actions: readonly OracleAction[]): Promise<SiteStep<"next">>;
  // On the last section only: reads it again (the same fields, every value still there, the
  // honeypot empty), presses Submit once with Enter and waits for the page to leave the section.
  // `left`: it left (to any page, a challenge included); `stayed`: the site kept the section (a
  // field it refused). A not-ok answer only ever comes from the read before the press. Never pressed twice.
  submit(
    actions: readonly OracleAction[],
    beforeSubmit?: () => Promise<void>,
  ): Promise<SiteStep<"left" | "stayed">>;
};

export type OracleSectionsOutcome =
  // Every section filled; the last one's Submit waits for the caller.
  | { kind: "ready_to_submit"; sections: number; actions: OracleAction[] }
  // A required field nothing approved fills: by locator only, never a label or value.
  | { kind: "unmapped_required"; missing: string[] }
  // What the site already holds that Paul never approved: optional answers it kept (by locator)
  // and tile blocks of saved items from an earlier application. Paul checks them on the site.
  // Since slice 4c Paul's own saved tiles pass untouched (his "yes to everything" on 3d's open
  // question, 2026-12-10), so `savedItems` is always 0 here; kept for the outcome's shape.
  | { kind: "unapproved_on_site"; prefilled: string[]; savedItems: number }
  | { kind: "challenge"; challenge: Challenge }
  // A page the recording doesn't show, a value that didn't take, or more sections than it knows.
  | { kind: "unknown" }
  // The run's time was spent before a step: nothing more was typed or pressed.
  | { kind: "out_of_time" };

export async function fillOracleSections(
  site: OracleSectionSite,
  approved: OracleApproved,
  keyForQuestion: KeyForQuestion,
  // Whether the run still has time; asked before every step, so a spent run types and presses
  // nothing more (the gateway's run budget, below the claim's lease).
  timeLeft: () => boolean = () => true,
): Promise<OracleSectionsOutcome> {
  let uses: ReadonlyMap<number, number> = new Map();
  for (let n = 1; n <= MAX_ORACLE_SECTIONS; n++) {
    if (!timeLeft()) return { kind: "out_of_time" };
    // Paul's own tiles saved on the site from an earlier application (Education and the like)
    // pass Next as they are: Northstar never edits, adds or deletes one (slice 4c, his yes on 3d's
    // open question). A required tile block with none, as for a first-time applicant, is refused by
    // the site itself, which keeps the section: the walk then stops as unknown.
    const before = uses;
    let read = await guarded("section", () => site.section());
    if (!read.ok) return failed(read);
    let plan = planOracleSection(read.value.fields, approved, keyForQuestion, before);
    for (let pass = 1; ; pass++) {
      if (plan.kind === "stop") {
        return plan.missing.length > 0
          ? { kind: "unmapped_required", missing: plan.missing }
          : { kind: "unapproved_on_site", prefilled: plan.prefilled, savedItems: 0 };
      }
      if (!timeLeft()) return { kind: "out_of_time" };
      const actions = plan.actions;
      const filled = await guarded("fill", () => site.fill(actions));
      if (!filled.ok) return failed(filled);
      // A choice (the country) can change which boxes the section shows: read it again, and plan
      // it again from the same uses while its fields changed, never past MAX_SECTION_PASSES.
      if (!timeLeft()) return { kind: "out_of_time" };
      const again = await guarded("section", () => site.section());
      if (!again.ok) return failed(again);
      if (sameFields(again.value.fields, read.value.fields)) break;
      if (pass >= MAX_SECTION_PASSES) return { kind: "unknown" };
      read = again;
      plan = planOracleSection(read.value.fields, approved, keyForQuestion, before);
    }
    uses = plan.uses;
    // The last section's plan goes back with it: Submit checks every value again before its press.
    if (read.value.last) return { kind: "ready_to_submit", sections: n, actions: plan.actions };
    if (!timeLeft()) return { kind: "out_of_time" };
    const moved = await guarded("next", () => site.next(plan.actions));
    if (!moved.ok) return failed(moved);
  }
  return { kind: "unknown" };
}

// Whether a section shows the same fields, by block and locator, in the same order.
function sameFields(a: readonly OracleField[], b: readonly OracleField[]): boolean {
  return (
    a.length === b.length &&
    a.every((f, i) => f.block === b[i]?.block && f.locator === b[i]?.locator)
  );
}

function failed(step: Exclude<SiteStep<unknown>, { ok: true }>): OracleSectionsOutcome {
  return "challenge" in step
    ? { kind: "challenge", challenge: step.challenge }
    : { kind: "unknown" };
}

// One `apply.oracle_step` span per page step: the step and its outcome only. A step that throws is
// rethrown with its class only (`OracleStepFailed`): Playwright's own messages quote what a step
// typed (Paul's name or phone), and nothing past this boundary may carry them.
async function guarded<T>(name: string, run: () => Promise<SiteStep<T>>): Promise<SiteStep<T>> {
  return trace
    .getTracer("@northstar/gateways")
    .startActiveSpan("apply.oracle_step", async (span) => {
      span.setAttribute("northstar.oracle.step", `section_${name}`);
      try {
        const result = await run();
        span.setAttribute(
          "northstar.oracle.outcome",
          result.ok ? "ok" : "challenge" in result ? "challenge" : "unknown",
        );
        return result;
      } catch (error) {
        const errorClass = error instanceof Error ? error.name : "UnknownError";
        span.setAttribute("northstar.oracle.error", errorClass);
        throw new OracleStepFailed(errorClass);
      } finally {
        span.end();
      }
    });
}
