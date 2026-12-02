import { describeHeldBack, HeldBack } from "@northstar/llm";
import { detectAts, type IngestResult, termsFor } from "@northstar/sources";
import type { Span } from "@opentelemetry/api";
import { z } from "zod";
import { MAX_PAGE_TEXT } from "./capture.js";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// POST /jobs/add (NS-323, SRC-001): Paul pastes a job's link into the app. Session only.
// - A sign-in site's link (LinkedIn, Indeed, Glassdoor: `termsFor` says prohibited) is never read;
//   Paul pastes the description and it is saved from that text only (ADR-0003).
// - A known job site's link is read through that site's own public API, as `jobs add <url>` and
//   the extension's capture do.
// - Any other link is never fetched by the server: its owner controls its DNS (the capture
//   endpoint's rule), so Paul pastes the description and it is saved from that text only.
// The text is untrusted data: it only ever reaches the job-extract route and its provenance check.

export type AddJobPorts = {
  byUrl: (url: string) => Promise<IngestResult>;
  byText: (url: string, text: string) => Promise<IngestResult>;
  // One Fit Score pass over every job not yet scored, as after `jobs add`.
  score: () => Promise<unknown>;
  // The saved job's title, company and newest fit, or null when it can't be found.
  job: (jobId: string) => Promise<{
    title: string | null;
    company: string | null;
    fit: { score: number; band: "queue" | "suggest" | "skip" } | null;
  } | null>;
  // Whether the job pipeline is on now (Paul's setting, else WORKER_JOB_PIPELINE; NS-319).
  pipelineOn: () => Promise<boolean>;
};

const Add = z.object({
  url: z.string().trim().min(1).max(2048),
  // Trimmed first, so a box of whitespace counts as no text.
  text: z.string().trim().max(MAX_PAGE_TEXT).optional(),
});

const Added = z.object({
  status: z.enum(["saved", "already_saved", "needs_text", "not_a_job", "bad_link", "failed"]),
  // Only with needs_text: the link is on a site that needs a sign-in.
  signIn: z.boolean(),
  jobId: z.string().nullable(),
  title: z.string().nullable(),
  company: z.string().nullable(),
  fit: z.object({ score: z.number(), band: z.enum(["queue", "suggest", "skip"]) }).nullable(),
  // In the queue band with the job pipeline on: Northstar will prepare an application.
  prepares: z.boolean(),
});
type Added = z.infer<typeof Added>;

const EMPTY: Omit<Added, "status"> = {
  signIn: false,
  jobId: null,
  title: null,
  company: null,
  fit: null,
  prepares: false,
};

// What reading a job site's link can end in that Paul's pasted text may still save.
const TRY_TEXT = new Set<IngestResult["status"]>(["refused", "failed", "not_a_job"]);

function isWebLink(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export function addJobEndpoint(ports: AddJobPorts): AnyEndpoint {
  return endpoint({
    method: "POST",
    path: "/jobs/add",
    auth: "session",
    // The text above, the link and the JSON around them.
    maxBodyBytes: 96 * 1024,
    input: Add,
    output: Added,
    handler: async ({ url, text }, { span }) => {
      const pasted = text === undefined || text === "" ? null : text;
      if (!isWebLink(url)) return { ok: true, body: { ...EMPTY, status: "bad_link" } };
      const signIn = termsFor(url).terms === "prohibited";
      try {
        let result: IngestResult | null = null;
        if (!signIn && detectAts(url) !== null) {
          const byLink = await ports.byUrl(url);
          if (!TRY_TEXT.has(byLink.status)) result = byLink;
          span.setAttribute("add_job.via", "link");
        }
        if (result === null) {
          // Nothing else is ever fetched: without Paul's text there is nothing to read.
          if (pasted === null)
            return { ok: true, body: { ...EMPTY, status: "needs_text", signIn } };
          result = await ports.byText(url, pasted);
          span.setAttribute("add_job.via", "text");
        }
        return { ok: true, body: await answer(ports, result, span) };
      } catch (error) {
        // A kill switch, breaker or the spend cap held the model back (NS-206): retry later.
        if (!(error instanceof HeldBack)) throw error;
        span.setAttribute("add_job.held_by", describeHeldBack(error));
        return { ok: false, status: 503, error: "paused" };
      }
    },
  });
}

async function answer(ports: AddJobPorts, r: IngestResult, span: Span): Promise<Added> {
  switch (r.status) {
    case "refused":
    case "failed":
      // That it happened goes on the span; its reason never does (it can quote the address).
      span.setAttribute(`add_job.${r.status}`, true);
      return { ...EMPTY, status: "failed" };
    case "not_a_job":
      return { ...EMPTY, status: "not_a_job" };
    default:
      break;
  }
  try {
    await ports.score();
  } catch (error) {
    // The job is saved either way; the next pass scores it. Its class only, never its message.
    span.setAttribute("add_job.score_error", error instanceof Error ? error.name : "Error");
  }
  const status = r.status === "unchanged" ? "already_saved" : "saved";
  let job: Awaited<ReturnType<AddJobPorts["job"]>> = null;
  let pipelineOn = false;
  try {
    [job, pipelineOn] = await Promise.all([ports.job(r.jobId), ports.pipelineOn()]);
  } catch (error) {
    // The save stands; the page says it can't show the score yet.
    span.setAttribute("add_job.read_error", error instanceof Error ? error.name : "Error");
  }
  const fit = job?.fit ?? null;
  return {
    ...EMPTY,
    status,
    jobId: r.jobId,
    // Posting text is untrusted: cleaned of control and hidden characters, cut short.
    title: job?.title ? postingText(job.title) : null,
    company: job?.company ? postingText(job.company) : null,
    fit,
    prepares: fit?.band === "queue" && pipelineOn,
  };
}
