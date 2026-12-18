import type { recordDeadLetter } from "@northstar/db";
import { CandidateId } from "@northstar/domain";
import type { PrepPlanReport } from "@northstar/funnel";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ApplicationFailure } from "@temporalio/common";
import { PREP_PLAN_ATTEMPTS } from "../workflows/types.js";
import { scrubbed } from "./pipeline.js";

// Interview prep planning in the worker (NS-355 slice 2, CAL-003), on the `pipeline` pool: every
// hour, one pass proposes prep for each confirmed, upcoming interview with no proposal yet and files
// each plan with the Approval Gate, the same planPrep `funnel prep` runs. It reads and writes only
// what is stored, so it needs no Google consent; it never writes a calendar (approved plans still
// go to Google through `funnel prep`, which asks write consent on its run).

export type PrepPlanPorts = {
  // One planPrep run for the candidate: stored interviews, proposals and busy time, and the Gate.
  // Null when the worker has no usable prep settings (a bad PREP_* value): a pass then plans
  // nothing, so a loop started earlier finds its activity and waits for a fixed setting.
  plan: ((candidateId: CandidateId) => Promise<PrepPlanReport>) | null;
  recordLetter: (letter: {
    candidateId: CandidateId;
    key: string;
  }) => ReturnType<typeof recordDeadLetter>;
};

// Counts only: a pass's result lands in Temporal's history. Never an interview's time.
export type PrepPlanResult =
  | { ran: false; why: "not_set_up" | "busy" }
  | {
      ran: true;
      proposed: number;
      notProposed: number;
      filed: number;
      waiting: number;
      notFiled: number;
    };

const invalid = (what: string) => ApplicationFailure.nonRetryable(what, "InvalidInput");

function candidate(id: string): CandidateId {
  const parsed = CandidateId.safeParse(id);
  if (!parsed.success) throw invalid("candidateId is not a uuid");
  return parsed.data;
}

// An error's class name only: a database error's message quotes its parameters.
const errorName = (error: unknown): string =>
  error instanceof Error ? error.constructor.name : "Unknown";

// The dead letter for a pass that failed every attempt. Planning again on the next pass is
// automatic, so resolving it only records Paul's choice.
export const prepPlanLetter = (candidateId: CandidateId, key: string) => ({
  candidateId,
  kind: "calendar.prep_plan" as const,
  subject: `candidate:${candidateId}`,
  reasonCode: "plan_pass_failed",
  attempts: PREP_PLAN_ATTEMPTS,
  idempotencyKey: key,
});

export function createPrepPlanActivities(ports: PrepPlanPorts) {
  // Passes running in this worker process, by candidate: one that outlives its timeout keeps
  // running, and a retry beside it would only find the same proposals (both steps are idempotent).
  const running = new Set<string>();
  return {
    async planPrep(input: { candidateId: string }): Promise<PrepPlanResult> {
      const candidateId = candidate(input.candidateId);
      const plan = ports.plan;
      if (plan === null) return { ran: false, why: "not_set_up" };
      if (running.has(candidateId)) return { ran: false, why: "busy" };
      running.add(candidateId);
      return trace
        .getTracer("@northstar/worker")
        .startActiveSpan("worker.prep_plan", async (span) => {
          try {
            const r = await plan(candidateId);
            const pass: PrepPlanResult = {
              ran: true,
              proposed: r.proposed,
              notProposed: r.notProposed,
              filed: r.filed,
              waiting: r.waiting,
              notFiled: r.notFiled,
            };
            span.setAttributes({
              "northstar.prep_plan.proposed": pass.proposed,
              "northstar.prep_plan.not_proposed": pass.notProposed,
              "northstar.prep_plan.filed": pass.filed,
              "northstar.prep_plan.waiting": pass.waiting,
              "northstar.prep_plan.not_filed": pass.notFiled,
            });
            return pass;
          } catch (error) {
            span.setStatus({ code: SpanStatusCode.ERROR, message: errorName(error) });
            throw ApplicationFailure.retryable(errorName(error), "PrepPlanFailed");
          } finally {
            running.delete(candidateId);
            span.end();
          }
        });
    },
    // Only the error's class reaches Temporal's history (NS-541), as for the passes.
    recordPrepPlanFailure: scrubbed(
      async (input: { candidateId: string; key: string }): Promise<void> => {
        const candidateId = candidate(input.candidateId);
        if (!/^prep_plan:[A-Za-z0-9-]+$/.test(input.key)) throw invalid("key is not a pass key");
        await ports.recordLetter({ candidateId, key: input.key });
      },
    ),
  };
}

export type PrepPlanActivities = ReturnType<typeof createPrepPlanActivities>;
