import { employerJobUrl } from "@northstar/domain";
import { describeHeldBack, HeldBack } from "@northstar/llm";
import { detectAts, type IngestResult } from "@northstar/sources";
import type { Span } from "@opentelemetry/api";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { PostingDetails } from "./linkedin-posting.js";

// POST /jobs/capture (NS-128, SRC-002). A scoped LinkedIn save (ADR-0069) can
// supply posting details directly. For ordinary captures a posting on
// a known ATS (Greenhouse, Lever, Ashby, Workday, …) is read through the ATS's own API, the same
// path as `jobs add <url>`. Any other page is saved from the text Paul is looking at, the same
// path as `jobs add --text`: the server never fetches a host the page's owner controls, because
// safeFetch checks an address and then resolves the name again, and a page owner controls their
// DNS (rebinding to a local address). The text is untrusted data: it only ever reaches the
// job-extract route, whose provenance check applies.

// The longest page text taken. The model reads the first 12,000 characters (PAGE_LIMIT in
// packages/sources); a little more leaves room for the page's header before the posting.
export const MAX_PAGE_TEXT = 20_000;
// Room for UTF-8 text and scoped fields. An explicit capture also sends the
// description as text for compatibility with earlier Northstar versions.
const CAPTURE_MAX_BODY = 128 * 1024;

// bin.ts wires the capture paths to the database and the model.
export type CapturePorts = {
  byLinkedIn?: (id: string, url: string, details: PostingDetails) => Promise<IngestResult | null>;
  byUrl: (url: string) => Promise<IngestResult>;
  byText: (url: string, text: string) => Promise<IngestResult>;
  // Link only the alert explicitly identified by a single-job capture.
  linkAlert?: (postingId: string, jobId: string, employerUrl: string) => Promise<void>;
  // One Fit Score pass over every job not yet scored (NS-186), as `jobs add` runs after saving.
  // Optional: without it a captured job waits for the next `jobs score` or poll pass.
  score?: () => Promise<unknown>;
};

// Outcomes that leave a saved job behind, so a scoring pass has something to score.
const SAVED = new Set<IngestResult["status"]>(["created", "merged", "unchanged"]);

const Capture = z.object({
  url: z.string().min(1).max(2048),
  title: z.string().max(500).optional(),
  externalApply: z.literal(true).optional(),
  details: PostingDetails.optional(),
  linkedinPostingId: z
    .string()
    .regex(/^[1-9]\d{0,19}$/)
    .optional(),
  // Trimmed first, so a page of whitespace counts as empty whatever the caller sent.
  text: z.string().trim().min(1).max(MAX_PAGE_TEXT),
});

// Field names and ids only: a job's values never travel back to the browser.
const Captured = z.object({
  status: z.enum(["created", "merged", "unchanged", "refused", "not_a_job", "failed"]),
  // Which path produced the answer: the link, or the page text.
  via: z.enum(["link", "text"]),
  jobId: z.string().nullable(),
  found: z.array(z.string()),
  missing: z.array(z.string()),
  reason: z.string().nullable(),
});
type Captured = z.infer<typeof Captured>;

// The words for a refused or failed save (NS-305, #493): one fixed everyday sentence per status,
// saying what to do next. The ingest step's own reason is written for the terminal (`jobs add`:
// "--url must be an http(s) link"; a link-path reason can name a host), so it never reaches the
// browser, and the span records only that it happened.
export const CAPTURE_REASONS = {
  refused: "Northstar couldn't use this page's address. Open the job's own page and try again.",
  failed: "Northstar couldn't read this page. Try again in a minute.",
} as const;

// What reading an ATS link can end in that the page text may still save: refused (a link the
// ATS client won't read), failed (the ATS didn't answer), or not a job.
const TRY_TEXT = new Set<IngestResult["status"]>(["refused", "failed", "not_a_job"]);

export function captureEndpoint(ports: CapturePorts): AnyEndpoint {
  return endpoint({
    method: "POST",
    path: "/jobs/capture",
    auth: "extension",
    maxBodyBytes: CAPTURE_MAX_BODY,
    input: Capture,
    output: Captured,
    handler: async (
      { url: address, title, text, linkedinPostingId, externalApply, details },
      { span },
    ) => {
      const external = externalApply || linkedinPostingId !== undefined;
      const url = external ? employerJobUrl(address) : address;
      if (!url || (details && !linkedinPostingId))
        return { ok: false, status: 400, error: "invalid_input" };
      const saved = async (result: IngestResult, via: Captured["via"]) => {
        if (linkedinPostingId && "jobId" in result) {
          await ports.linkAlert?.(linkedinPostingId, result.jobId, url);
        }
        await scoreSaved(ports, result, span);
        return { ok: true as const, body: answer(result, via, span) };
      };
      try {
        // A scoped LinkedIn capture is already linked and scored in one
        // transaction. Older clients and incomplete titles keep their paths.
        if (details && linkedinPostingId && ports.byLinkedIn) {
          const result = await ports.byLinkedIn(linkedinPostingId, url, details);
          if (result) return { ok: true, body: answer(result, "text", span) };
        }
        if (detectAts(url) !== null) {
          const byLink = await ports.byUrl(url);
          // Only a capture on the ATS itself can use its own text as a fallback.
          // A third-party Apply action must never supply text for that ATS job.
          if (external || !TRY_TEXT.has(byLink.status)) return saved(byLink, "link");
        }
        // The title leads, so the model sees it with the description.
        const page = title ? `${title}\n\n${text}` : text;
        const byText = await ports.byText(url, page);
        return saved(byText, "text");
      } catch (error) {
        // A kill switch or breaker held the model call back (NS-206): retry later, and say which
        // one, from its fixed fields only. Anything else is still a 500.
        if (!(error instanceof HeldBack)) throw error;
        span.setAttribute("capture.held_by", error.by);
        return { ok: false, status: 503, error: `held back (${describeHeldBack(error)})` };
      }
    },
  });
}

// Scores the saved job before answering, as `jobs add` does. A pass that fails never fails the
// capture: the job is saved and the next pass scores it. Its error is named on the request's
// span, never quoted (a database error's detail can quote a row).
async function scoreSaved(ports: CapturePorts, r: IngestResult, span: Span): Promise<void> {
  if (!ports.score || !SAVED.has(r.status)) return;
  try {
    await ports.score();
  } catch (error) {
    span.setAttribute("capture.score_error", error instanceof Error ? error.name : "Error");
  }
}

function answer(r: IngestResult, via: Captured["via"], span: Span): Captured {
  switch (r.status) {
    case "created":
    case "merged":
    case "unchanged":
      return {
        status: r.status,
        via,
        jobId: r.jobId,
        found: r.found,
        missing: r.missing,
        reason: null,
      };
    case "refused":
    case "failed":
      // That it happened goes on the span; its text never does (it can quote the page's address).
      span.setAttribute(`capture.${r.status}`, true);
      return {
        status: r.status,
        via,
        jobId: null,
        found: [],
        missing: [],
        reason: CAPTURE_REASONS[r.status],
      };
    case "not_a_job":
      return { status: r.status, via, jobId: null, found: [], missing: [], reason: null };
  }
}
