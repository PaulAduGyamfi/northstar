// The job-data provider's endpoints (NS-514), held to its career-site feeds only. Its terms and
// ADR-0003 decide this list (docs/job-data-apis-terms.md): `active-ats` and its `expired-ats` and
// `modified-ats` companions. The job-board feeds (`active-jb`, `expired-jb`) resell LinkedIn,
// Wellfound and Y Combinator postings, so they are never asked, and neither is any other path.
// The check runs before any port, so a refused endpoint makes no request and counts nothing.

export const JOB_DATA_HOST = "data.fantastic.jobs";

export const JOB_DATA_ENDPOINTS = ["active-ats", "expired-ats", "modified-ats"] as const;
export type JobDataEndpoint = (typeof JOB_DATA_ENDPOINTS)[number];

// The answer's shape: a JSON array of jobs, or of the provider's ids for jobs that expired.
export const ANSWERS_IDS: ReadonlySet<JobDataEndpoint> = new Set(["expired-ats"]);

// Why a request was refused before it went out: a fixed code, never the caller's text.
export class EndpointNotAllowed extends Error {
  override name = "EndpointNotAllowed";
  constructor(readonly code: "endpoint" | "query_key" | "query_value") {
    super(`job-data request refused: ${code}`);
  }
}

// What each documented query parameter may hold. A value must match its pattern whole.
const WHOLE = /^(0|[1-9]\d{0,9})$/;
const LIMIT = /^([1-9]\d{0,2}|1000)$/;
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?Z?)?$/;
// The provider's documented search syntax for `title` and `location` (NS-527): quoted phrases
// joined by " OR ", at most 10, each 1-80 letters, digits, spaces or `.,'&+#/()-`. The quotes
// keep a phrase literal; nothing else (no operator, quote or control character) can be sent.
const PHRASE = '"[\\p{L}\\p{N} .,\'&+#/()-]{1,80}"';
export const PHRASES = new RegExp(`^${PHRASE}(?: OR ${PHRASE}){0,9}$`, "u");
const QUERY: Record<JobDataEndpoint, Record<string, RegExp>> = {
  "active-ats": {
    time_frame: /^(1h|24h|7d|6m)$/,
    limit: LIMIT,
    offset: WHOLE,
    cursor: WHOLE,
    // Plain text only: the provider warns raw HTML "can contain malicious code" (terms §8.2).
    description_format: /^text$/,
    date_posted_gte: DATE,
    title: PHRASES,
    location: PHRASES,
  },
  "expired-ats": { time_frame: /^(1h|1d|1m|6m)$/ },
  "modified-ats": {
    limit: LIMIT,
    offset: WHOLE,
    cursor: WHOLE,
    description_format: /^text$/,
  },
};

export const isJobDataEndpoint = (value: string): value is JobDataEndpoint =>
  (JOB_DATA_ENDPOINTS as readonly string[]).includes(value);

// The request's URL: https, the fixed host, `/v1/<endpoint>`, and only allowlisted query values.
export function jobDataUrl(endpoint: string, query: Record<string, string> = {}): URL {
  if (!isJobDataEndpoint(endpoint)) throw new EndpointNotAllowed("endpoint");
  const allowed = QUERY[endpoint];
  const url = new URL(`https://${JOB_DATA_HOST}/v1/${endpoint}`);
  for (const [key, value] of Object.entries(query)) {
    const pattern = Object.hasOwn(allowed, key) ? allowed[key] : undefined;
    if (!pattern) throw new EndpointNotAllowed("query_key");
    if (!pattern.test(value)) throw new EndpointNotAllowed("query_value");
    url.searchParams.set(key, value);
  }
  return url;
}
