import type { DescriptionGap, DescriptionReadOutcome, DescriptionReadResult } from "@northstar/db";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { detectAts } from "../ats/detect.js";
import { type FetchDeps, isPermanentRefusal } from "../fetch.js";
import type { PollGuard } from "../poll.js";
import { DetailUnavailable, readPostingDetail } from "./details.js";
import { detailsBreaker, type PostingDetail } from "./types.js";

// Descriptions read again (#794, NS-374 item 30's backfill). Workday's and SmartRecruiters' board
// listings carry no description, and the jobs saved from them before the poll read each posting's
// details (#907) have none, so their requirements were never scored. This step reads a few such
// jobs a pass through the same public posting APIs the poll uses (`readPostingDetail`), behind
// each ATS's `source:<ats>` switch and breaker, and records each job once, so nothing is read
// twice and the backlog drains slowly.

// Posting reads a pass. A pass runs every minute, so this is at most two reads a minute.
export const BACKFILL_PER_PASS = 2;
// Jobs looked at a pass: more than the reads, so jobs on an ATS switched off or held by its
// breaker never starve the other ATS's.
export const BACKFILL_LOOK_AT = 10;
// Failed reads (no answer, 429, 5xx), at most one counted a UTC day, before a job's read is
// recorded as final. A job that failed today waits for tomorrow, so it never holds the rest back,
// and an outage of a few hours never uses up the backlog.
export const MAX_READ_FAILURES = 3;

export type BackfillPorts = FetchDeps & {
  // The ATS's switch and breaker, the same `source:<ats>` the poll reads its boards behind.
  guard: PollGuard;
  read: (limit: number) => Promise<DescriptionGap[]>;
  record: (gap: DescriptionGap, outcome: DescriptionReadOutcome) => Promise<DescriptionReadResult>;
  now: () => Date;
  // Failed reads per job, kept by the caller across passes (the worker keeps one per process, so
  // a restart only starts counting again).
  failures: Map<string, { count: number; day: string }>;
};

export type BackfillStep = {
  kind: "ran";
  tried: number;
  filled: number;
  // Jobs left for a later pass because their ATS was switched off or its breaker held them.
  paused: number;
  // Why the step stopped early, by the error's class: nothing recorded for that job, so a later
  // pass reads it again.
  stoppedBy: string | null;
};

// Where a stored posting link's details are, read only by `detectAts`, the plain URL parser
// `jobs add` uses: a Workday job link or a SmartRecruiters posting link, else null.
export function detailOf(url: string): PostingDetail | null {
  const t = detectAts(url);
  if (t?.ats === "workday") {
    return { kind: "workday", host: t.host, tenant: t.tenant, site: t.site, path: t.path };
  }
  if (t?.ats === "smartrecruiters") {
    return { kind: "smartrecruiters", company: t.company, id: t.postingId };
  }
  return null;
}

// Did the posting answer, so this read is final and the ATS is working? A posting that is gone,
// has no text or answers in a shape we don't know is final; so is a link the safe fetcher refuses
// on every try. No answer, 429 and 5xx may pass: the job is read again later.
function answered(error: unknown): boolean {
  if (isPermanentRefusal(error)) return true;
  if (!(error instanceof DetailUnavailable)) return false;
  return error.status === null || (error.status !== 429 && error.status < 500);
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : "Error");

export function backfillDescriptions(ports: BackfillPorts): Promise<BackfillStep> {
  return trace
    .getTracer("@northstar/sources")
    .startActiveSpan("job.description_backfill", async (span): Promise<BackfillStep> => {
      const step: BackfillStep = { kind: "ran", tried: 0, filled: 0, paused: 0, stoppedBy: null };
      try {
        let reads = 0;
        for (const gap of await ports.read(BACKFILL_LOOK_AT)) {
          if (reads >= BACKFILL_PER_PASS) break;
          // A job whose read already failed today waits for tomorrow; the rest go ahead.
          const today = ports.now().toISOString().slice(0, 10);
          if (ports.failures.get(gap.jobId)?.day === today) continue;
          const detail = detailOf(gap.url);
          // A link no posting API reads, or one whose API isn't its source's ATS (so it would be
          // guarded under the wrong name): final, recorded so it is never listed again.
          if (detail === null || detail.kind !== gap.ats) {
            await ports.record(gap, { kind: "unavailable" });
            step.tried++;
            continue;
          }
          // The ATS's own switch, and the backfill's own breaker (never the one Paul's boards use).
          if (!(await ports.guard.isOn(`source:${gap.ats}`))) {
            step.paused++;
            continue;
          }
          const name = detailsBreaker(gap.ats);
          const decision = await ports.guard.acquire(name);
          if (!decision.allowed) {
            step.paused++;
            continue;
          }
          const probe = decision.probe ? decision.probeToken : null;
          reads++;
          let outcome: DescriptionReadOutcome;
          try {
            const description = await readPostingDetail(ports, detail, ports.now());
            await ports.guard.report(name, { ok: true }, probe);
            outcome = { kind: "found", description };
          } catch (error) {
            if (answered(error)) {
              await ports.guard.report(name, { ok: true }, probe);
              outcome = { kind: "unavailable" };
            } else {
              // The ATS may be failing: counted against the backfill's breaker, and the rest wait
              // for a later pass. Nothing is recorded until this job has failed MAX_READ_FAILURES
              // times; then it is final, so it never blocks the jobs behind it.
              await ports.guard.report(name, { ok: false, error: errorName(error) }, probe);
              step.stoppedBy = errorName(error);
              const failed = (ports.failures.get(gap.jobId)?.count ?? 0) + 1;
              if (failed < MAX_READ_FAILURES) {
                ports.failures.set(gap.jobId, { count: failed, day: today });
                break;
              }
              ports.failures.delete(gap.jobId);
              await ports.record(gap, { kind: "unavailable" });
              step.tried++;
              break;
            }
          }
          ports.failures.delete(gap.jobId);
          const result = await ports.record(gap, outcome);
          step.tried++;
          if (result.kind === "filled") step.filled++;
        }
        span.setAttributes({
          "job.description_backfill.tried": step.tried,
          "job.description_backfill.filled": step.filled,
          "job.description_backfill.paused": step.paused,
          ...(step.stoppedBy === null
            ? {}
            : { "job.description_backfill.stopped_by": step.stoppedBy }),
        });
        return step;
      } catch (error) {
        // A database or guard failure: named, never quoted (a database error can quote a row).
        span.setStatus({ code: SpanStatusCode.ERROR, message: errorName(error) });
        throw error;
      } finally {
        span.end();
      }
    });
}
