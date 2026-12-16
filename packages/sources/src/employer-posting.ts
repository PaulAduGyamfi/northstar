import { employerJobUrl } from "@northstar/domain";
import { type AtsTarget, detectAts } from "./ats/detect.js";
import { readPostingDetail } from "./boards/details.js";
import { cleanLine, stripInvisible } from "./boards/text.js";
import { dateOrNull, type Extraction, emptyFields } from "./extraction.js";
import { canonicalUrl, type FetchDeps, safeFetch } from "./fetch.js";
import { fromAts, withAts } from "./ingest.js";
import { findJobPosting, fromJobPosting } from "./jsonld.js";
import { termsFor } from "./terms.js";

export type EmployerPostingDeps = FetchDeps & { now: () => Date; signal?: AbortSignal };

// A saved URL is evidence of where the job lives, not consent to fetch
// arbitrary paths. Require a posting ID or a job-specific path, and never
// read an account, subscription or search page on an employer's site.
const JOB =
  /^(jobs?|careers?|roles?|positions?|postings?|openings?|vacanc(?:y|ies)|opportunit(?:y|ies)|job[-_]?details?)$/i;
const NON_JOB =
  /(?:^|[\W_])(?:unsubscrib\w*|subscribe|opt[-_]?out|sign[-_]?(?:in|out|up)|log[-_]?(?:in|out)|oauth\d*|auth(?:enticate|entication|orize|orization)?|password|token|register|sso|redirect|reset|confirm|verify|delete|remove|accept|reject)(?:$|[\W_])/i;
const ID =
  /^(job(?:[_-]?(?:id|number|code|reqid))?|req(?:uisition)?[_-]?id|position[_-]?id|posting[_-]?id|vacancy[_-]?id|gh_jid|jid)$/i;

function postingPath(url: URL, ats: AtsTarget | null): boolean {
  if (url.hash) return false; // The fragment never reaches the web server.
  const path = decodeURIComponent(url.pathname);
  if (/[\\%?#\p{Cc}]/u.test(path) || NON_JOB.test(path)) return false;
  const parts = path.split("/").filter(Boolean);
  if (
    parts.some((part) =>
      /^(?:accounts?|alerts?|login|manage|profile|results|(?:job[-_]?)?search|settings)(?:\.[a-z]+)?$/i.test(
        part,
      ),
    )
  )
    return false;
  const kind = parts.findIndex((part) => JOB.test(part));
  let specific = false;
  for (const [key, value] of url.searchParams) {
    if (
      NON_JOB.test(key) ||
      NON_JOB.test(value) ||
      /^(action|command|email|redirect|signature|session|ticket|state|user|returnUrl)$/i.test(key)
    )
      return false;
    if (ID.test(key) || (kind >= 0 && key.toLowerCase() === "id")) {
      if (!/^[a-zA-Z0-9_-]{1,120}$/.test(value) || specific) return false;
      specific = true;
    }
  }
  if (ats) return true;
  if (url.hostname.endsWith(".avature.net") && /\/JobDetail(?:\/|$)/i.test(path))
    return !!avatureId(url);
  const tail = parts.at(-1);
  if (specific) return true;
  if (!tail || JOB.test(tail) || /^(all|list|index|home|apply|browse)(\.[a-z]+)?$/i.test(tail))
    return false;
  return (
    (kind >= 0 && kind < parts.length - 1) ||
    (parts.length === 1 && /^(?:jobs?|careers?)\./i.test(url.hostname) && /\d/.test(tail))
  );
}

// Avature publishes a numbered JobDetail permalink in the structured data
// for the same job that its Apply link names with ?jobId=.
export function avatureId(url: URL): string | null {
  if (!url.hostname.endsWith(".avature.net") || url.hash) return null;
  const ids = [...url.searchParams].filter(([key]) => key.toLowerCase() === "jobid");
  const id = ids[0]?.[1];
  if (ids.length > 1 || (id !== undefined && !/^[1-9]\d{0,19}$/.test(id))) return null;
  if (/\/JobDetail\/?$/i.test(url.pathname)) return id ?? null;
  const pathId = /\/JobDetail\/(?:[^/]+\/)?([1-9]\d{0,19})\/?$/i.exec(url.pathname)?.[1];
  return pathId && (!id || id === pathId) ? pathId : null;
}

function matches(expected: URL, declared: unknown): boolean {
  if (declared === undefined || declared === null) return true;
  if (typeof declared !== "string" || !declared.trim()) return false;
  const other = URL.parse(declared, expected);
  if (
    !other ||
    other.origin !== expected.origin ||
    other.username ||
    other.password ||
    /^#!?\//.test(other.hash)
  )
    return false;
  if (canonicalUrl(other.href) === canonicalUrl(expected.href)) return true;
  const id = avatureId(expected);
  return !!id && id === avatureId(other);
}

async function structured(deps: EmployerPostingDeps, url: URL, target: AtsTarget | null) {
  const page = await safeFetch(deps, url.href);
  if (page.status !== 200 || !/^text\/html\b/i.test(page.contentType)) return null;
  const post = findJobPosting(page.body, "single");
  if (!post || !matches(url, post.url)) return null;
  if (
    typeof post["@id"] === "string" &&
    /^https?:/i.test(post["@id"]) &&
    !matches(url, post["@id"])
  )
    return null;
  if (post.validThrough != null) {
    const end = post.validThrough;
    // Date-only deadlines include the listed day.
    const date =
      typeof end === "string" && /^\d{4}-\d\d-\d\d$/.test(end)
        ? dateOrNull(`${end}T23:59:59.999Z`)
        : dateOrNull(end);
    if (!date || date <= deps.now()) return null;
  }
  const extraction = fromJobPosting(post);
  return extraction.fields.title ? withAts(extraction, target) : null;
}

async function read(deps: EmployerPostingDeps, url: URL, target: AtsTarget | null) {
  // Workable has no single-posting reader here. The Lever API client is
  // US-only. Read those postings from the original site in either case.
  if (!target || target.ats === "workable" || url.hostname === "jobs.eu.lever.co")
    return structured(deps, url, target);
  if (target.ats === "smartrecruiters") {
    const description = await readPostingDetail(
      deps,
      { kind: target.ats, company: target.company, id: target.postingId },
      deps.now(),
    );
    return withAts(
      {
        method: "ats_api",
        ats: null,
        atsPostingId: null,
        fields: { ...emptyFields(), description },
      },
      target,
    );
  }
  const extraction = await fromAts(deps, target);
  return extraction?.atsPostingId === target.postingId ? extraction : null;
}

function label(value: string | null, limit: number) {
  const cleaned = value && cleanLine(value);
  return cleaned && cleaned.length <= limit ? cleaned : null;
}

const lines = (items: string[]) =>
  items
    .slice(0, 100)
    .map((line) => label(line, 500))
    .filter((line): line is string => !!line);
const amount = (value: number | null) => (value !== null && value <= 2_147_483_647 ? value : null);

// SRC-005. One public read of a stored posting or its ATS endpoint. The
// caller supplies the pinned posting transport. No cookies, redirects, page
// scripts, model call, or second request to a link supplied in the response.
export async function readEmployerPosting(
  deps: EmployerPostingDeps,
  raw: string,
): Promise<Extraction | null> {
  try {
    if (deps.signal?.aborted || termsFor(raw).terms === "prohibited") return null;
    const address = employerJobUrl(raw);
    if (!address || termsFor(address).terms === "prohibited") return null;
    const url = new URL(address);
    const target = detectAts(address);
    if (!postingPath(url, target)) return null;
    const single: EmployerPostingDeps = {
      ...deps,
      fetch: async (input, init) => {
        const signal =
          deps.signal && init?.signal
            ? AbortSignal.any([deps.signal, init.signal])
            : (deps.signal ?? init?.signal);
        signal?.throwIfAborted();
        const response = await deps.fetch(input, { ...init, signal, credentials: "omit" });
        if (
          response.redirected ||
          (response.status >= 300 && response.status < 400) ||
          (response.url && response.url !== String(input))
        ) {
          await response.body?.cancel();
          throw new Error("Unexpected posting redirect");
        }
        return response;
      },
    };
    const data = await read(single, url, target);
    const description = data?.fields.description && stripInvisible(data.fields.description).trim();
    if (!data || !description || deps.signal?.aborted) return null;
    return {
      ...data,
      fields: {
        ...data.fields,
        applyUrl: address,
        description: description
          .slice(0, 16_000)
          .replace(/[\uD800-\uDBFF]$/, "")
          .trimEnd(),
        title: label(data.fields.title, 300),
        company: label(data.fields.company, 200),
        location: label(data.fields.location, 300),
        seniority: label(data.fields.seniority, 100),
        requirements: lines(data.fields.requirements),
        niceToHaves: lines(data.fields.niceToHaves),
        salaryCurrency: label(data.fields.salaryCurrency, 10),
        salaryMin: amount(data.fields.salaryMin),
        salaryMax: amount(data.fields.salaryMax),
      },
    };
  } catch {
    // One malformed, expired or unreachable posting cannot stop the scan.
    return null;
  }
}
