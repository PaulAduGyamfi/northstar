import {
  type DedupeCandidate,
  type JobFields,
  type JobSourceInput,
  PROVIDER_POSTING_ID,
  type SaveResult,
} from "@northstar/db";
import { ashbyApplyUrlOf, isBrandedGreenhouseSource, usesGreenhouseEmbed } from "@northstar/domain";
import type { CallRecord, LlmGateway, Route } from "@northstar/llm";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { ashby } from "./ats/ashby.js";
import { type AtsTarget, detectAts } from "./ats/detect.js";
import { greenhouse } from "./ats/greenhouse.js";
import { lever } from "./ats/lever.js";
import { oracle, oracleDetails } from "./ats/oracle.js";
import { workday } from "./ats/workday.js";
import type { BoardTarget } from "./boards/detect.js";
import { boardsIn } from "./boards/discover.js";
import { findDuplicate } from "./dedupe.js";
import { cleanApplyUrl, type Extraction, emptyFields, htmlToText } from "./extraction.js";
import { canonicalUrl, type FetchDeps, FetchRefused, safeFetch } from "./fetch.js";
import { postingFocus } from "./focus.js";
import {
  checkJobProvenance,
  type DroppedField,
  type JobExtractInput,
} from "./job-extract-route.js";
import type { JobExtract } from "./job-extract-schema.js";
import { fromJsonLd } from "./jsonld.js";
import { termsFor } from "./terms.js";

// Adding one job (SRC-001): pick the most reliable way to read the posting, then store it once
// (SRC-006). Plain code wherever the page offers structure; the model only for a page without it.

// Automatic company discovery (NS-317): what to do with the boards a saved posting names. Bound
// to packages/db's `discoverBoard` by each caller; optional, so a caller without it discovers
// nothing.
export type DiscoverBoards = (boards: BoardTarget[]) => Promise<void>;

export type IngestDeps = FetchDeps & {
  now: () => Date;
  gateway: LlmGateway;
  route: Route<JobExtractInput, JobExtract>;
  discover?: DiscoverBoards;
  store: {
    candidates: () => Promise<DedupeCandidate[]>;
    save: (input: {
      fields: JobFields;
      source: JobSourceInput;
      mergeInto: string | null;
      call: Record<string, string | number | boolean | null> | null;
    }) => Promise<SaveResult>;
  };
};

export type IngestResult =
  | {
      status: "created" | "merged" | "unchanged";
      jobId: string;
      // How the posting was read; null when nothing was read (already stored).
      method: JobSourceInput["method"] | null;
      // The fields that were found, by name (SRC-001: "which fields it found").
      found: string[];
      missing: string[];
      dropped: DroppedField[];
      record: CallRecord | null;
    }
  | { status: "refused"; reason: string }
  | { status: "not_a_job"; record: CallRecord | null }
  | { status: "failed"; reason: string };

// One `job.ingest` span per add (OBV-001): how it was read and what happened, never the URL.
function traced(kind: "url" | "text", run: () => Promise<IngestResult>): Promise<IngestResult> {
  return trace.getTracer("@northstar/sources").startActiveSpan("job.ingest", async (span) => {
    span.setAttribute("job.input", kind);
    try {
      const r = await run();
      span.setAttribute("job.outcome", r.status);
      if ("method" in r && r.method) span.setAttribute("job.method", r.method);
      return r;
    } catch (error) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: (error as Error).name });
      throw error;
    } finally {
      span.end();
    }
  });
}

export function ingestUrl(deps: IngestDeps, rawUrl: string): Promise<IngestResult> {
  return traced("url", () => ingestUrlInner(deps, rawUrl));
}

// Check before canonicalUrl removes user info. A link with credentials must
// never be normalized into a valid job or sign-in link.
function sourceUrl(raw: string): string {
  const url = new URL(raw);
  if (url.username || url.password) {
    throw new FetchRefused("links with credentials are not accepted", "credentials");
  }
  return canonicalUrl(raw);
}

async function ingestUrlInner(deps: IngestDeps, rawUrl: string): Promise<IngestResult> {
  let url: string;
  try {
    url = sourceUrl(rawUrl.trim());
  } catch {
    return { status: "refused", reason: "not a valid link" };
  }
  // ADR-0003: never fetched, whatever the link says.
  const terms = termsFor(url);
  if (terms.terms === "prohibited") {
    return {
      status: "refused",
      reason: `${terms.source} doesn't allow automated reading; save the description to a file and use jobs add --text`,
    };
  }
  // Seen before: nothing to fetch, nothing to change.
  const existing = await deps.store.candidates();
  const known = existing.find((j) => j.sources.some((s) => s.url === url));
  if (known) return done({ status: "unchanged", jobId: known.jobId }, null, [], [], [], null);

  try {
    // Read the exact public posting only. A missing or mismatched job must
    // never be replaced by an extraction of the employer's generic shell.
    const details = terms.source === "oracle" ? oracleDetails(url) : null;
    if (details) {
      const posting = await oracle(deps, details);
      if (!posting) return { status: "failed", reason: "Oracle could not verify this open job." };
      return store(deps, existing, url, posting, [], null);
    }
    const target = detectAts(url);
    if (!target && isBrandedGreenhouseSource(url))
      return { status: "refused", reason: "Use a single job link with a matching posting ID." };
    // A failing API (refused, too big, timed out) falls through to the page (spec failure modes):
    // Ashby returns a company's whole board, which can pass the size cap.
    const viaApi = target ? await fromAts(deps, target).catch(fallThrough) : null;
    if (viaApi) return store(deps, existing, url, viaApi, [], null);
    // A branded redirect can land on a different role or the careers index.
    // Do not pair a page extraction with an unverified original posting ID.
    if (target?.ats === "greenhouse" && usesGreenhouseEmbed(target.board))
      return { status: "failed", reason: "Greenhouse could not verify this job." };

    const page = await safeFetch(deps, url);
    if (page.status !== 200)
      return { status: "failed", reason: `the page answered ${page.status}` };
    const viaLd = fromJsonLd(page.body);
    if (viaLd) return store(deps, existing, url, withAts(viaLd, target), [], null);

    // A page that lists other jobs first is read from its own job's heading on (NS-465).
    const text = postingFocus(page.body, htmlToText(page.body));
    return await viaModel(deps, existing, url, text, "model", target);
  } catch (error) {
    if (error instanceof FetchRefused) return { status: "refused", reason: error.message };
    // A timeout or dropped connection: say so without the page's details.
    const network = isNetworkError(error);
    if (network) {
      return { status: "failed", reason: "the site didn't answer in time" };
    }
    throw error;
  }
}

// A description Paul saved himself (LinkedIn and other sign-in pages, ADR-0003). `url` records
// where it came from; nothing is fetched.
export function ingestText(deps: IngestDeps, rawUrl: string, text: string): Promise<IngestResult> {
  return traced("text", () => ingestTextInner(deps, rawUrl, text));
}

async function ingestTextInner(
  deps: IngestDeps,
  rawUrl: string,
  text: string,
): Promise<IngestResult> {
  let url: string;
  try {
    url = sourceUrl(rawUrl.trim());
  } catch {
    return { status: "refused", reason: "--url isn't a valid link" };
  }
  if (!/^https?:\/\//.test(url))
    return { status: "refused", reason: "--url must be an http(s) link" };
  const existing = await deps.store.candidates();
  const known = existing.find((j) => j.sources.some((s) => s.url === url));
  if (known) return done({ status: "unchanged", jobId: known.jobId }, null, [], [], [], null);
  return viaModel(deps, existing, url, text, "text", detectAts(url));
}

// Fetch trouble on the API means "try the page"; anything else is a bug and must surface.
function fallThrough(error: unknown): null {
  if (error instanceof FetchRefused || isNetworkError(error)) return null;
  throw error;
}

// A timeout, or fetch's own network failure (a TypeError "fetch failed"); any other TypeError is
// a bug.
function isNetworkError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "TimeoutError" ||
      (error.name === "TypeError" && error.message === "fetch failed"))
  );
}

export async function fromAts(
  deps: FetchDeps & { now: () => Date },
  t: AtsTarget,
): Promise<Extraction | null> {
  switch (t.ats) {
    case "greenhouse":
      return greenhouse(deps, t);
    case "lever":
      return lever(deps, t);
    case "ashby":
      return ashby(deps, t);
    case "workday":
      return workday(deps, t);
    // No single-posting API client: the page is read, and withAts keeps the ATS id.
    case "smartrecruiters":
    case "workable":
      return null;
  }
}

// The ATS a URL belongs to, even when its API didn't answer and the page was read instead.
export function withAts(x: Extraction, target: AtsTarget | null): Extraction {
  if (!target) return x;
  return {
    ...x,
    ats: target.ats,
    atsPostingId: target.postingId,
    fields: { ...x.fields, ats: target.ats },
  };
}

async function viaModel(
  deps: IngestDeps,
  existing: DedupeCandidate[],
  url: string,
  text: string,
  method: "model" | "text",
  target: AtsTarget | null,
): Promise<IngestResult> {
  const outcome = await deps.gateway.call(deps.route, { url, text });
  if (outcome.kind === "Ok") {
    if (!outcome.output.isJobPosting) return { status: "not_a_job", record: outcome.record };
    const { fields, dropped } = checkJobProvenance(outcome.output, text);
    const x = withAts(
      {
        method,
        ats: null,
        atsPostingId: null,
        fields: { ...fields, description: text.trim() || null },
      },
      target,
    );
    return store(deps, existing, url, x, dropped, outcome.record);
  }
  // Refused, cut off or malformed: never a silent drop (SRC-001). Store a draft for Paul to fill.
  const draft = withAts(
    {
      method,
      ats: null,
      atsPostingId: null,
      fields: { ...emptyFields(), description: text.trim() || null },
    },
    target,
  );
  return store(deps, existing, url, draft, [], outcome.record);
}

// A posting read some other way (a board poll, NS-115), stored exactly as `jobs add` stores one:
// the same dedupe (SRC-006), apply-link cleanup and event.
export function storeExtraction(
  deps: { store: Pick<IngestDeps["store"], "save">; discover?: DiscoverBoards },
  existing: DedupeCandidate[],
  url: string,
  x: Extraction,
): Promise<IngestResult> {
  return store(deps, existing, url, x, [], null);
}

// A posting a job-data provider returned (NS-515), stored through the same dedupe and write path.
// The provider's terms (§9.7) forbid using its results to collect postings ourselves, so this
// never reaches discovery or the watchlist: its deps take only the store, and a `discover` port
// passed anyway (a caller handing over its whole IngestDeps) is dropped here, not just unused.
export function storeProviderPosting(
  deps: { store: Pick<IngestDeps["store"], "save"> },
  existing: DedupeCandidate[],
  posting: ProviderPosting,
): Promise<IngestResult> {
  // Untrusted provider data: only a well-formed https link becomes a source.
  if (!URL.canParse(posting.url) || new URL(posting.url).protocol !== "https:") {
    return Promise.resolve({ status: "refused", reason: "not_https" });
  }
  // The database's own shape (one pattern): refused here, never as a database error that could
  // quote the row.
  if (!PROVIDER_POSTING_ID.test(posting.providerPostingId)) {
    return Promise.resolve({ status: "refused", reason: "bad_posting_id" });
  }
  const x: Extraction = {
    method: "provider",
    ats: null,
    atsPostingId: null,
    fields: posting.fields,
  };
  return store({ store: deps.store }, existing, canonicalUrl(posting.url), x, [], null, {
    provider: posting.provider,
    providerPostingId: posting.providerPostingId,
  });
}

// What storeProviderPosting needs of a provider's normalized posting (NS-514's client maps its
// answer to this): the provider, its own posting id, the posting's https URL and fields.
export type ProviderPosting = {
  provider: NonNullable<JobSourceInput["provider"]>;
  providerPostingId: string;
  url: string;
  fields: JobFields;
};

// The boards a saved posting names go to discovery (NS-317). Its URL, apply link and description
// are untrusted text: `boardsIn` reads them with plain code. A discovery failure never fails the
// save: its error's class goes on the active span, never its message.
async function discoverFrom(
  deps: { discover?: DiscoverBoards },
  texts: (string | null)[],
): Promise<void> {
  if (!deps.discover) return;
  try {
    const boards = boardsIn(texts);
    if (boards.length > 0) await deps.discover(boards);
  } catch (error) {
    trace
      .getActiveSpan()
      ?.setAttribute(
        "northstar.discover.error",
        error instanceof Error ? error.constructor.name : "unknown",
      );
  }
}

async function store(
  deps: { store: Pick<IngestDeps["store"], "save">; discover?: DiscoverBoards },
  existing: DedupeCandidate[],
  url: string,
  x: Extraction,
  dropped: DroppedField[],
  record: CallRecord | null,
  provider?: Pick<JobSourceInput, "provider" | "providerPostingId">,
): Promise<IngestResult> {
  const source: JobSourceInput = {
    url,
    method: x.method,
    ats: x.ats,
    atsPostingId: x.atsPostingId,
    ...provider,
  };
  // Use the same posting-specific Ashby link as package preparation, even when a board or its
  // fallback extractor gives the overview as the apply link.
  const ashbyApplication = ashbyApplyUrlOf({
    ats: source.ats,
    url: source.url,
    postingId: source.atsPostingId,
  });
  const fields = {
    ...x.fields,
    applyUrl: ashbyApplication ?? cleanApplyUrl(x.fields.applyUrl, url),
  };
  const match = findDuplicate(existing, fields, source);
  const saved = await deps.store.save({
    fields,
    source,
    mergeInto: match?.jobId ?? null,
    // The call record holds ids, versions and numbers only (OBV-003), safe for the event.
    call: record ? { ...record } : null,
  });
  const missing = [x.fields.title ? null : "title", x.fields.company ? null : "company"].filter(
    (m): m is string => m !== null,
  );
  const found = (Object.keys(fields) as (keyof JobFields)[]).filter((k) => {
    const v = fields[k];
    return Array.isArray(v) ? v.length > 0 : v !== null;
  });
  if (saved.status !== "unchanged") {
    await discoverFrom(deps, [url, fields.applyUrl, fields.description]);
  }
  const created = saved.status === "created";
  return done(saved, x.method, created ? found : [], created ? missing : [], dropped, record);
}

function done(
  saved: SaveResult,
  method: JobSourceInput["method"] | null,
  found: string[],
  missing: string[],
  dropped: DroppedField[],
  record: CallRecord | null,
): IngestResult {
  return { status: saved.status, jobId: saved.jobId, method, found, missing, dropped, record };
}
