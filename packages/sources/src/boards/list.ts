import { z } from "zod";
import { AshbyJob, fromAshby } from "../ats/ashby.js";
import { fromGreenhouse, GreenhousePosting, safeJson } from "../ats/greenhouse.js";
import { fromLever, LeverPosting } from "../ats/lever.js";
import { postedOn } from "../ats/workday.js";
import { dateOrNull, type Extraction, emptyFields, htmlToText, remoteFrom } from "../extraction.js";
import { BOARD_MAX_BYTES, type FetchDeps, safeFetch } from "../fetch.js";
import type { BoardTarget } from "./detect.js";
import { listFeed } from "./feed.js";
import { listHnHiring } from "./hn.js";
import { type BoardPosting, BoardUnavailable, MAX_POSTINGS, type PostingDetail } from "./types.js";

// Re-exported so callers keep importing them from here.
export { type BoardPosting, BoardUnavailable, MAX_POSTINGS, type PostingDetail };

// One request per board (SRC-003, ADR-0015): each ATS's public listing returns every open posting
// with its content, so a poll never needs a request per posting and never calls the model. Two
// listings page and carry no description (NS-374 item 30): Workday and SmartRecruiters are read
// page by page, and each posting names where its details are (`detail`), which the poll reads
// only for a posting it is about to save (`boards/details.ts`).

// SmartRecruiters' list gives at most 100 a page; Workday's search 20. At most this many pages a
// board a poll: 1,000 and 200 postings.
export const SR_PAGE = 100;
export const SR_MAX_PAGES = 10;
export const WORKDAY_MAX_PAGES = 10;

// Posting ids go into links and dedupe keys: only each ATS's own id shape is accepted.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGITS = /^\d{1,20}$/;

type Board = Pick<BoardTarget, "ats" | "board">;

// `now` dates Workday's relative "Posted 3 Days Ago" (the other ATSs give dates). `firstPageOnly`
// reads one page of a listing that pages: discovery's check of a board it found (seed.ts) needs
// only a matching posting, and must not cost an unknown board ten requests.
export async function listBoard(
  deps: FetchDeps,
  t: Board,
  now: Date = new Date(),
  opts: { firstPageOnly?: boolean } = {},
): Promise<BoardPosting[]> {
  const pagesOf = (max: number) => (opts.firstPageOnly ? 1 : max);
  const enc = encodeURIComponent(t.board);
  switch (t.ats) {
    case "workday":
      return listWorkday(deps, t.board, now, pagesOf(WORKDAY_MAX_PAGES));
    // The monthly HN "Who is hiring?" thread (NS-282): a feed, not an ATS board.
    case "hn_hiring":
      return listHnHiring((url, shape) => read(deps, url, shape));
    // An RSS, Atom or JSON Feed Paul named by its URL (NS-282 slice 2); the board is that URL.
    case "feed":
      return listFeed(deps, t.board, now);
    case "greenhouse": {
      const body = await read(
        deps,
        `https://boards-api.greenhouse.io/v1/boards/${enc}/jobs?content=true&pay_transparency=true`,
        z.object({ jobs: z.array(z.unknown()) }),
      );
      return each(body.jobs, GreenhousePosting, (p) => ({
        url: `https://boards.greenhouse.io/${t.board}/jobs/${p.id}`,
        extraction: withCompany(fromGreenhouse(p), t.board),
      }));
    }
    case "lever": {
      const body = await read(
        deps,
        `https://api.lever.co/v0/postings/${enc}?mode=json`,
        z.array(z.unknown()),
      );
      return each(
        body,
        LeverPosting.refine((p) => UUID.test(p.id)),
        (p) => ({
          url: `https://jobs.lever.co/${t.board}/${p.id.toLowerCase()}`,
          extraction: fromLever(p, t.board),
        }),
      );
    }
    case "ashby": {
      const body = await read(
        deps,
        `https://api.ashbyhq.com/posting-api/job-board/${enc}?includeCompensation=true`,
        z.object({ jobs: z.array(z.unknown()) }),
      );
      return each(
        body.jobs,
        AshbyJob.refine((p) => UUID.test(p.id)),
        (p) => ({
          url: `https://jobs.ashbyhq.com/${t.board}/${p.id.toLowerCase()}`,
          extraction: fromAshby(p, t.board),
        }),
      );
    }
    case "smartrecruiters": {
      // 100 postings a page, newest first; later pages by offset, ended by `totalFound`.
      const list = `https://api.smartrecruiters.com/v1/companies/${enc}/postings?limit=${SR_PAGE}`;
      const shape = z.object({ content: z.array(z.unknown()), totalFound: z.number().nullish() });
      const items = await readPages(
        async () => {
          const body = await read(deps, list, shape);
          // A count of 0 beside postings is not a count to trust, as for Workday.
          return { items: body.content, total: body.totalFound || null };
        },
        async (offset) => (await read(deps, `${list}&offset=${offset}`, shape)).content,
        SR_PAGE,
        pagesOf(SR_MAX_PAGES),
      );
      return each(items, SrPosting, (p) => ({
        url: `https://jobs.smartrecruiters.com/${t.board}/${p.id}`,
        extraction: fromSmartRecruiters(p),
        // The list's own checked company and numeric id, never a link from the answer.
        detail: { kind: "smartrecruiters", company: t.board, id: p.id },
      }));
    }
    case "workable": {
      const body = await read(
        deps,
        `https://apply.workable.com/api/v1/widget/accounts/${enc}?details=true`,
        z.object({ name: z.string().optional(), jobs: z.array(z.unknown()) }),
      );
      return each(body.jobs, WorkableJob, (p) => ({
        url: `https://apply.workable.com/${t.board}/j/${p.shortcode}`,
        extraction: fromWorkable(p, t.board, body.name ?? null),
      }));
    }
  }
}

// A stored Workday board: `<tenant>.wd<N>/<site>`, as detectBoard writes it (NS-260).
const WORKDAY_BOARD = /^([a-z0-9-]{1,63})\.(wd\d{1,3})\/([A-Za-z0-9][A-Za-z0-9._-]{0,99})$/;
// A posting's path on its site: /job/<segments>/<title>_<requisition id>. Each segment starts with
// a letter or digit, so no `..` and no other host can be spliced into the link.
const WORKDAY_PATH =
  /^\/job\/(?:[A-Za-z0-9][A-Za-z0-9._~%-]*\/)*[A-Za-z0-9][A-Za-z0-9._~%-]*_([A-Za-z0-9-]{1,40})$/;
// Workday's search returns at most 20 postings a page.
const WORKDAY_PAGE = 20;

// One posting in the career site's public job search (`/wday/cxs/<tenant>/<site>/jobs`). The search
// has no description: the title, place and age only, like SmartRecruiters' list.
const WorkdayPosting = z.object({
  title: z.string(),
  externalPath: z.string().regex(WORKDAY_PATH),
  locationsText: z.string().optional(),
  postedOn: z.string().optional(),
  remoteType: z.string().optional(),
});

async function listWorkday(
  deps: FetchDeps,
  board: string,
  now: Date,
  maxPages: number,
): Promise<BoardPosting[]> {
  const m = WORKDAY_BOARD.exec(board);
  const [, tenant, dc, site] = m ?? [];
  if (!tenant || !dc || !site) {
    throw new BoardUnavailable("the stored Workday board isn't tenant.wdN/site");
  }
  const host = `${tenant}.${dc}.myworkdayjobs.com`;
  // Open postings in Workday's own order, with no search or filter: exactly what the career site
  // asks for when anyone opens it and pages through it. No sign-in, no apply. Workday gives
  // `total` on the first page only.
  const search = `https://${host}/wday/cxs/${tenant}/${site}/jobs`;
  const shape = z.object({ jobPostings: z.array(z.unknown()), total: z.number().nullish() });
  const page = (offset: number) =>
    read(deps, search, shape, { appliedFacets: {}, limit: WORKDAY_PAGE, offset, searchText: "" });
  const items = await readPages(
    async () => {
      const body = await page(0);
      // A first page that says 0 while it lists postings is not a count to trust.
      return { items: body.jobPostings, total: body.total || null };
    },
    async (offset) => (await page(offset)).jobPostings,
    WORKDAY_PAGE,
    maxPages,
  );
  return each(items, WorkdayPosting, (p) => {
    const location = p.locationsText ?? null;
    const reqId = WORKDAY_PATH.exec(p.externalPath)?.[1] ?? "";
    return {
      url: `https://${host}/${site}${p.externalPath}`,
      // The checked job path (WORKDAY_PATH), so the details read stays on this site's job JSON.
      detail: { kind: "workday", host, tenant, site, path: p.externalPath.slice(1) },
      extraction: {
        method: "ats_api",
        ats: "workday",
        // Scoped by tenant, exactly as detectAts reads it from the posting's link (SRC-006).
        atsPostingId: `${tenant}/${reqId}`,
        fields: {
          ...emptyFields(),
          title: p.title,
          // The search names no company: the tenant stands in, as Lever's board slug does.
          company: tenant,
          location,
          remote: remoteFrom(p.remoteType, location),
          ats: "workday",
          postedAt: postedOn(p.postedOn, now),
        },
      },
    };
  });
}

// Reads a listing page by page: the next page only while the last one was full, the count read so
// far is under the first page's total (when given) and MAX_POSTINGS, and at most `maxPages`. The
// first page's failure fails the board, as one read always did; a later page's ends the paging
// with what was read, and the next poll reads them all again.
async function readPages(
  first: () => Promise<{ items: unknown[]; total: number | null }>,
  next: (offset: number) => Promise<unknown[]>,
  pageSize: number,
  maxPages: number,
): Promise<unknown[]> {
  const { items, total } = await first();
  const all = [...items];
  let last = items.length;
  for (let n = 1; n < maxPages; n++) {
    if (last < pageSize || all.length >= MAX_POSTINGS) break;
    if (total !== null && all.length >= total) break;
    let more: unknown[];
    try {
      more = await next(n * pageSize);
    } catch {
      break;
    }
    // Only what MAX_POSTINGS still has room for is kept, so ten pages never pile up.
    all.push(...more.slice(0, MAX_POSTINGS - all.length));
    last = more.length;
  }
  return all;
}

async function read<T>(
  deps: FetchDeps,
  url: string,
  shape: z.ZodType<T>,
  json?: unknown,
): Promise<T> {
  const res = await safeFetch(deps, url, { maxBytes: BOARD_MAX_BYTES, json });
  if (res.status !== 200) {
    throw new BoardUnavailable(`the board answered ${res.status}`, res.status);
  }
  const parsed = shape.safeParse(safeJson(res.body));
  if (!parsed.success) {
    throw new BoardUnavailable("the board's response didn't have the expected shape");
  }
  return parsed.data;
}

// Maps each posting that matches its schema, up to MAX_POSTINGS. A posting that doesn't match, or
// whose mapping throws, is skipped: one malformed posting doesn't sink the board.
function each<S extends z.ZodTypeAny>(
  items: unknown[],
  schema: S,
  map: (p: z.infer<S>) => BoardPosting,
): BoardPosting[] {
  return items.slice(0, MAX_POSTINGS).flatMap((item) => {
    const parsed = schema.safeParse(item);
    if (!parsed.success) return [];
    try {
      return [map(parsed.data)];
    } catch {
      return [];
    }
  });
}

// SmartRecruiters' public postings list (api.smartrecruiters.com). No description in the list.
const SrPosting = z.object({
  id: z.string().regex(DIGITS),
  name: z.string(),
  releasedDate: z.string().optional(),
  company: z.object({ name: z.string().optional() }).optional(),
  location: z
    .object({
      city: z.string().optional(),
      region: z.string().optional(),
      country: z.string().optional(),
      remote: z.boolean().optional(),
    })
    .optional(),
  experienceLevel: z.object({ label: z.string().optional() }).optional(),
});

function fromSmartRecruiters(p: z.infer<typeof SrPosting>): Extraction {
  const loc = p.location;
  const location = place(loc?.city, loc?.region, loc?.country?.toUpperCase());
  return {
    method: "ats_api",
    ats: "smartrecruiters",
    atsPostingId: p.id,
    fields: {
      ...emptyFields(),
      title: p.name,
      company: p.company?.name ?? null,
      location,
      // The flag is explicit either way, so false means on site.
      remote: loc?.remote === true ? "remote" : loc?.remote === false ? "onsite" : null,
      seniority: p.experienceLevel?.label ?? null,
      ats: "smartrecruiters",
      postedAt: dateOrNull(p.releasedDate),
    },
  };
}

// Workable's public jobs widget (apply.workable.com/api/v1/widget/accounts/<account>).
const WorkableJob = z.object({
  title: z.string(),
  shortcode: z.string().regex(/^[A-Za-z0-9]{1,40}$/),
  telecommuting: z.boolean().optional(),
  city: z.string().optional(),
  state: z.string().optional(),
  country: z.string().optional(),
  published_on: z.string().optional(),
  created_at: z.string().optional(),
  description: z.string().optional(),
});

function fromWorkable(
  p: z.infer<typeof WorkableJob>,
  account: string,
  name: string | null,
): Extraction {
  const location = place(p.city, p.state, p.country);
  return {
    method: "ats_api",
    ats: "workable",
    // Shortcodes are per account: scope them like Workday's requisition ids (SRC-006). Workable
    // accounts are lower-case subdomains, so the typed case doesn't split one board in two.
    atsPostingId: `${account.toLowerCase()}/${p.shortcode}`,
    fields: {
      ...emptyFields(),
      title: p.title,
      company: name,
      location,
      remote: p.telecommuting ? "remote" : remoteFrom(location),
      ats: "workable",
      description: p.description ? htmlToText(p.description) || null : null,
      postedAt: dateOrNull(p.published_on ?? p.created_at),
    },
  };
}

// "City, Region, Country" from whichever parts are present.
function place(...parts: (string | undefined)[]): string | null {
  const present = parts.map((p) => p?.trim()).filter((p): p is string => Boolean(p));
  return present.length > 0 ? present.join(", ") : null;
}

// A listing that omits the company name gets the board's own name, as Lever and Ashby always do:
// without it every polled job would be a draft.
function withCompany(x: Extraction, board: string): Extraction {
  return x.fields.company ? x : { ...x, fields: { ...x.fields, company: board } };
}
