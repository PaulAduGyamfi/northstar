import type {
  DedupeCandidate,
  DraftExtractOutcome,
  DraftExtractResult,
  ExtractableDraft,
} from "@northstar/db";
import type { LlmOutcome } from "@northstar/llm";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { findDuplicate } from "./dedupe.js";
import { emptyFields } from "./extraction.js";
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

// A title or company kept only as Paul's own fill is (the API's `FieldText`): trimmed, 1–200
// characters, with no control, formatting or blank-looking character (the same set as
// `INVISIBLE_IN_WORK` in packages/profile, which this package doesn't depend on). A value the
// model took from anyone's posting must never pad or disguise a name the feed and queue show.
export const NAME_MAX = 200;
const HIDDEN =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0\u2800]|\u034f|\p{Variation_Selector}/u;
export function plainName(value: string | null): string | null {
  const t = value?.trim() ?? "";
  return t.length >= 1 && t.length <= NAME_MAX && !HIDDEN.test(t) ? t : null;
}

export type DraftPorts = {
  newHiringThread?: () => Promise<boolean>;
  read: (limit: number) => Promise<ExtractableDraft[]>;
  // One `job-extract` call through the gateway (its switch, breaker and spend cap): a held-back
  // call throws `HeldBack`, a transport failure throws, the rest are outcomes.
  extract: (input: JobExtractInput) => Promise<LlmOutcome<JobExtract>>;
  record: (jobId: string, outcome: DraftExtractOutcome) => Promise<DraftExtractResult>;
  // `job-extract` calls today, for the day's limit.
  callsToday: () => Promise<number>;
  // Claude refusing the request itself (a non-retryable 400, 413 or 422, `isRequestRefusal`):
  // that draft is recorded unreadable instead of being retried every pass, uncounted.
  isRefusal?: (error: unknown) => boolean;
  // The candidate's saved jobs, for the duplicate check (SRC-006): a draft was never deduped when
  // it was saved, since the rule needs a title and company. Read once a pass, when needed.
  candidates: () => Promise<DedupeCandidate[]>;
};

// Would the filled draft be a second copy of another saved job? The same content rule a posting
// meets at ingest (`findDuplicate`), the draft itself left out. Only when both its title and
// company are known now: a company Paul set isn't read here, so that draft is filled as before.
export function isDuplicateDraft(
  existing: readonly DedupeCandidate[],
  d: ExtractableDraft,
  outcome: DraftExtractOutcome,
): boolean {
  if (outcome.kind !== "found" || d.hasCompany) return false;
  const title = outcome.title ?? d.title;
  if (title === null || outcome.company === null) return false;
  const others = existing.filter((j) => j.jobId !== d.jobId);
  const fields = { ...emptyFields(), title, company: outcome.company, description: d.description };
  const source = { url: d.url, method: "text" as const, ats: null, atsPostingId: null };
  return findDuplicate(others, fields, source, "hold_draft") !== null;
}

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
  return { kind: "found", title: plainName(fields.title), company: plainName(fields.company) };
}

export function completeDrafts(ports: DraftPorts): Promise<DraftStep> {
  return trace
    .getTracer("@northstar/sources")
    .startActiveSpan("job.draft_extract", async (span): Promise<DraftStep> => {
      try {
        const used = await ports.callsToday();
        const room = Math.min(
          DRAFTS_PER_PASS *
            (used < MAX_DRAFT_EXTRACTS_PER_DAY && (await ports.newHiringThread?.()) ? 2 : 1),
          MAX_DRAFT_EXTRACTS_PER_DAY - used,
        );
        if (room <= 0) {
          span.setAttribute("job.draft_extract.outcome", "capped");
          return { kind: "capped" };
        }
        let tried = 0;
        let filled = 0;
        let stoppedBy: string | null = null;
        let existing: DedupeCandidate[] | null = null;
        for (const d of await ports.read(room)) {
          let outcome: DraftExtractOutcome;
          try {
            outcome = outcomeOf(
              await ports.extract({ url: d.url, text: d.description }),
              d.description,
            );
          } catch (error) {
            // A refusal of this draft's request won't change on a retry: record it, go on.
            if (ports.isRefusal?.(error)) {
              outcome = { kind: "unreadable" };
            } else {
              // Held back (switch, breaker, spend cap) or no answer: stop, record nothing.
              stoppedBy = error instanceof Error ? error.name : "Error";
              break;
            }
          }
          tried++;
          if (outcome.kind === "found") {
            existing ??= await ports.candidates();
            if (isDuplicateDraft(existing, d, outcome)) outcome = { kind: "duplicate" };
          }
          const result = await ports.record(d.jobId, outcome);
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
