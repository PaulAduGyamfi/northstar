import type { DraftExtractOutcome, DraftExtractResult, ExtractableDraft } from "@northstar/db";
import type { LlmOutcome } from "@northstar/llm";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { checkJobProvenance, type JobExtractInput } from "./job-extract-route.js";
import type { JobExtract } from "./job-extract-schema.js";

// Drafts read again (NS-374 item 32): an HN comment or a feed item whose first line plain code
// couldn't read is saved with no title or company, and a draft is never scored or queued. This
// step gives a few such drafts a pass a read by the `job-extract` route, as `jobs add` does for
// a pasted posting, and keeps only the title and company `checkJobProvenance` finds in the
// posting's own text. Plain code decides what is kept; the model only proposes (ADR-0004).

// Drafts read a pass, and `job-extract` calls a UTC day (which `jobs add` shares): a pass runs every
// minute, so the day's limit is what bounds the cost.
export const DRAFTS_PER_PASS = 5;
export const MAX_DRAFT_EXTRACTS_PER_DAY = 30;

export type DraftPorts = {
  read: (limit: number) => Promise<ExtractableDraft[]>;
  // One `job-extract` call through the gateway (its switch, breaker and spend cap): a held-back
  // call throws `HeldBack`, a transport failure throws, the rest are outcomes.
  extract: (input: JobExtractInput) => Promise<LlmOutcome<JobExtract>>;
  record: (jobId: string, outcome: DraftExtractOutcome) => Promise<DraftExtractResult>;
  // `job-extract` calls today, for the day's limit.
  callsToday: () => Promise<number>;
};

export type DraftStep =
  | { kind: "capped" }
  | {
      kind: "ran";
      tried: number;
      filled: number;
      // Why the step stopped early this pass, by the error's class: nothing recorded for that
      // draft, so the next pass tries it again.
      stoppedBy: string | null;
    };

// What the route's answer says, checked: only a title and company the text holds.
export function outcomeOf(answer: LlmOutcome<JobExtract>, text: string): DraftExtractOutcome {
  if (answer.kind !== "Ok") return { kind: "unreadable" };
  if (!answer.output.isJobPosting) return { kind: "not_a_job" };
  const { fields } = checkJobProvenance(answer.output, text);
  return { kind: "found", title: fields.title, company: fields.company };
}

export function completeDrafts(ports: DraftPorts): Promise<DraftStep> {
  return trace
    .getTracer("@northstar/sources")
    .startActiveSpan("job.draft_extract", async (span): Promise<DraftStep> => {
      try {
        const used = await ports.callsToday();
        const room = Math.min(DRAFTS_PER_PASS, MAX_DRAFT_EXTRACTS_PER_DAY - used);
        if (room <= 0) {
          span.setAttribute("job.draft_extract.outcome", "capped");
          return { kind: "capped" };
        }
        let tried = 0;
        let filled = 0;
        let stoppedBy: string | null = null;
        for (const d of await ports.read(room)) {
          let answer: LlmOutcome<JobExtract>;
          try {
            answer = await ports.extract({ url: d.url, text: d.description });
          } catch (error) {
            // Held back (switch, breaker, spend cap) or no answer: stop, record nothing.
            stoppedBy = error instanceof Error ? error.name : "Error";
            break;
          }
          tried++;
          const result = await ports.record(d.jobId, outcomeOf(answer, d.description));
          if (result.kind === "filled") filled++;
        }
        span.setAttributes({
          "job.draft_extract.outcome": "ran",
          "job.draft_extract.tried": tried,
          "job.draft_extract.filled": filled,
        });
        if (stoppedBy !== null) span.setAttribute("job.draft_extract.stopped_by", stoppedBy);
        return { kind: "ran", tried, filled, stoppedBy };
      } catch (error) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).name });
        throw error;
      } finally {
        span.end();
      }
    });
}
