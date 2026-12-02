import { HeldBack } from "@northstar/llm";
import { detectAts, type IngestResult, termsFor } from "@northstar/sources";
import type { Span } from "@opentelemetry/api";
import { z } from "zod";
import type { CapturePorts } from "./capture.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// POST /jobs/capture-list (NS-329, SRC-002): the extension's "Save every job on this page". Paul
// clicked on a list of jobs; the extension read the visible job cards from his tab once (a link,
// the link's text and the card's text) and sends them here. Each card is saved the way
// /jobs/capture saves a page: a known ATS's link through that ATS's own public API, anything
// else from the card's text only, through the job-extract route. The server never fetches a host
// the page's owner controls (see capture.ts). Card text is untrusted: it only ever reaches the
// job-extract route, whose provenance check applies.

// At most this many cards a click (the extension reads no more).
export const MAX_CARDS = 50;
// A card is a short block of a list (a title, company, place and a line or two); a posting's full
// text comes through /jobs/capture.
export const MAX_CARD_TEXT = 1_000;
export const MAX_CARD_TITLE = 300;
// 50 cards at their limits, in the worst JSON case (a URL is ASCII; text escaped at up to 6 bytes
// a character), fit in this.
const LIST_MAX_BODY = 512 * 1024;
// The extension waits 10 minutes (LIST_TIMEOUT_MS); no new card starts after 4, so even a last
// card whose model call takes its worst case (3 tries of 90 s) and the scoring pass answer before
// the popup gives up. A second click finishes the rest: saved cards come back as
// already saved.
export const LIST_TIME_BUDGET_MS = 4 * 60_000;

const Card = z.object({
  url: z.string().min(1).max(2048),
  title: z.string().max(MAX_CARD_TITLE).optional(),
  // Trimmed first, so a card of whitespace counts as empty whatever the caller sent.
  text: z.string().trim().min(1).max(MAX_CARD_TEXT),
});

const CaptureList = z.object({ cards: z.array(Card).min(1).max(MAX_CARDS) });

// Counts only: no job id, title, URL or reason ever travels back to the browser.
const CapturedList = z.object({
  saved: z.number().int().min(0),
  alreadySaved: z.number().int().min(0),
  // Links Northstar never reads (LinkedIn, Indeed, Glassdoor, …: ADR-0003) or that aren't web links.
  leftOut: z.number().int().min(0),
  notJobs: z.number().int().min(0),
  failed: z.number().int().min(0),
  notTried: z.number().int().min(0),
  // Why the list stopped early: AI help held back (a switch, breaker or the spend cap), or time.
  stoppedBy: z.enum(["paused", "time"]).nullable(),
});
type CapturedList = z.infer<typeof CapturedList>;

export type CaptureListPorts = CapturePorts & {
  // The clock, for the time budget; tests drive it.
  now?: () => number;
};

// A card's link is left out, unread, when it isn't an https link or its site's terms forbid
// automated reading (termsFor: LinkedIn, Indeed, Glassdoor, YC and Work at a Startup). A one-page
// capture of such a site saves the text Paul is reading; a card's few words are no posting.
function leftOut(url: string): boolean {
  if (!/^https:\/\//i.test(url)) return true;
  return termsFor(url).terms === "prohibited";
}

export function captureListEndpoint(ports: CaptureListPorts): AnyEndpoint {
  const now = ports.now ?? Date.now;
  // One list at a time: a list can cost up to 50 model calls, so a second one (a double click, or
  // anyone holding the extension key) waits for the first instead of spending in parallel.
  let busy = false;
  return endpoint({
    method: "POST",
    path: "/jobs/capture-list",
    auth: "extension",
    maxBodyBytes: LIST_MAX_BODY,
    input: CaptureList,
    output: CapturedList,
    handler: async ({ cards }, { span }) => {
      if (busy) return { ok: false, status: 409, error: "busy" };
      busy = true;
      try {
        return await saveList(ports, now, cards, span);
      } finally {
        busy = false;
      }
    },
  });
}

async function saveList(
  ports: CaptureListPorts,
  now: () => number,
  cards: { url: string; title?: string | undefined; text: string }[],
  span: Span,
): Promise<{ ok: true; body: CapturedList }> {
  const start = now();
  const counts: CapturedList = {
    saved: 0,
    alreadySaved: 0,
    leftOut: 0,
    notJobs: 0,
    failed: 0,
    notTried: 0,
    stoppedBy: null,
  };
  // The same link twice in one list is one job: handled once.
  const seen = new Set<string>();
  const unique = cards.filter((c) => !seen.has(c.url) && seen.add(c.url));
  let stored = false;
  for (const [i, card] of unique.entries()) {
    if (now() - start >= LIST_TIME_BUDGET_MS) {
      counts.stoppedBy = "time";
      counts.notTried = unique.length - i;
      break;
    }
    if (leftOut(card.url)) {
      counts.leftOut++;
      continue;
    }
    let result: IngestResult;
    try {
      result = await saveCard(ports, card);
    } catch (error) {
      if (error instanceof HeldBack) {
        // A switch, breaker or the spend cap: every later card would be held back too.
        span.setAttribute("capture_list.held_by", error.by);
        counts.stoppedBy = "paused";
        counts.notTried = unique.length - i;
        break;
      }
      // One card's failure never stops the list. Its class only: a database error's text can
      // quote a row, and a card's text is the page owner's.
      span.setAttribute("capture_list.error", error instanceof Error ? error.name : "Error");
      counts.failed++;
      continue;
    }
    if (result.status === "created") counts.saved++;
    else if (result.status === "merged" || result.status === "unchanged") counts.alreadySaved++;
    else if (result.status === "not_a_job") counts.notJobs++;
    else counts.failed++;
    if (result.status === "created" || result.status === "merged") stored = true;
  }
  // One Fit Score pass for the whole list (NS-186). It never fails the answer: the jobs are
  // saved and the next pass scores them.
  if (stored && ports.score) {
    try {
      await ports.score();
    } catch (error) {
      span.setAttribute("capture_list.score_error", error instanceof Error ? error.name : "Error");
    }
  }
  span.setAttributes({
    "capture_list.items": cards.length,
    "capture_list.saved": counts.saved,
    "capture_list.already_saved": counts.alreadySaved,
    "capture_list.left_out": counts.leftOut,
    "capture_list.not_jobs": counts.notJobs,
    "capture_list.failed": counts.failed,
    "capture_list.not_tried": counts.notTried,
    "capture_list.stopped_by": counts.stoppedBy ?? "none",
  });
  return { ok: true, body: counts };
}

// One card. A known ATS's link is read only through that ATS (its own public API), never from the
// card: unlike /jobs/capture, where the text is the posting's own page, a card's text is the list
// site's words, and saving it under the link would store them as that ATS posting (its `ats` and
// posting id, so a real form and a Fit Score from words the list site chose). A link the ATS
// didn't answer counts as failed, and the next click tries it again. Anything else is saved from
// the card's text, one model call a card at most.
async function saveCard(
  ports: CapturePorts,
  card: { url: string; title?: string | undefined; text: string },
): Promise<IngestResult> {
  if (detectAts(card.url) !== null) return ports.byUrl(card.url);
  // The link's text leads, as a page's title does in capture.ts, unless the card already starts
  // with it.
  const title = card.title?.trim() ?? "";
  const text = title && !card.text.startsWith(title) ? `${title}\n\n${card.text}` : card.text;
  return ports.byText(card.url, text);
}
