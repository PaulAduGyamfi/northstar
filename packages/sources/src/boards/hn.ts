import { z } from "zod";
import { type Extraction, emptyFields, remoteFrom } from "../extraction.js";
import {
  cleanHtml,
  HIRING,
  HIRING_TALK,
  isKnownPlace,
  MAX_DESCRIPTION,
  nameLike,
  ROLE,
  splitAt,
  TITLE_PROSE,
  usable,
} from "./text.js";
import { type BoardPosting, BoardUnavailable, MAX_POSTINGS } from "./types.js";

// The monthly Hacker News "Ask HN: Who is hiring?" thread (NS-282 slice 1), read through HN's
// public Algolia search API (hn.algolia.com, documented, no login): one request finds the newest
// thread by the `whoishiring` account, one reads it with its comments. Each top-level comment is
// one posting. Its text is untrusted: plain code reads only HN's own first-line convention
// (`Company | Role | Location | …`), and anything that doesn't follow it is kept as a draft.

export type ReadJson = <T>(url: string, shape: z.ZodType<T>) => Promise<T>;

const ALGOLIA = "https://hn.algolia.com/api/v1";
// The thread's title as the whoishiring account posts it each month.
const THREAD_TITLE = /^Ask HN: Who is hiring\? \(/;
// HN item ids are plain numbers.
const ITEM_ID = /^\d{1,12}$/;

const Search = z.object({
  hits: z.array(
    z.object({
      objectID: z.string().regex(ITEM_ID),
      title: z.string().nullable().optional(),
      created_at_i: z.number(),
    }),
  ),
});

type Comment = {
  id: number;
  author?: string | null;
  text?: string | null;
  created_at_i?: number | null;
  type?: string;
};
const CommentShape: z.ZodType<Comment> = z.object({
  id: z.number().int().positive(),
  author: z.string().nullable().optional(),
  text: z.string().nullable().optional(),
  created_at_i: z.number().nullable().optional(),
  type: z.string().optional(),
});
const Thread = z.object({
  id: z.number().int().positive(),
  children: z.array(z.unknown()),
});

// `tally` (NS-426) counts comments that didn't match their shape, and a thread cut at MAX_POSTINGS.
export async function listHnHiring(
  read: ReadJson,
  tally: { threadStartedAt?: Date; dropped: number; truncated: boolean } = {
    dropped: 0,
    truncated: false,
  },
): Promise<BoardPosting[]> {
  const search = await read(
    `${ALGOLIA}/search_by_date?tags=story,author_whoishiring&hitsPerPage=20`,
    Search,
  );
  // The newest "Who is hiring?" story; the account also posts "Who wants to be hired?" and
  // "Freelancer?" threads, which are not job postings.
  const thread = search.hits
    .filter((h) => THREAD_TITLE.test(h.title ?? ""))
    .sort((a, b) => b.created_at_i - a.created_at_i)[0];
  if (thread === undefined) throw new BoardUnavailable("no Who is hiring? thread was found");
  const item = await read(`${ALGOLIA}/items/${thread.objectID}`, Thread);
  // Top-level comments only: replies are conversation, not postings.
  if (item.children.length > MAX_POSTINGS) tally.truncated = true;
  const started = postedAt(thread.created_at_i);
  if (started) tally.threadStartedAt = started;
  const children = item.children;
  if (children.length > MAX_POSTINGS) {
    const time = (c: unknown) => CommentShape.safeParse(c).data?.created_at_i ?? 0;
    children.sort((a, b) => time(b) - time(a));
  }
  return children.slice(0, MAX_POSTINGS).flatMap((child) => {
    const parsed = CommentShape.safeParse(child);
    if (!parsed.success) {
      tally.dropped++;
      return [];
    }
    const posting = postingFrom(parsed.data);
    return posting === null ? [] : [posting];
  });
}

// One comment as a posting, or null for a deleted or dead comment (no author or no text).
export function postingFrom(c: Comment): BoardPosting | null {
  if (!c.author || !c.text || (c.type !== undefined && c.type !== "comment")) return null;
  const text = commentText(c.text);
  if (text === "") return null;
  const head = firstLine(text);
  const fields = emptyFields();
  const read = readHead(head);
  fields.company = read.company;
  fields.title = read.title;
  fields.location = read.location;
  fields.remote = remoteFrom(head);
  fields.description = text.slice(0, MAX_DESCRIPTION);
  fields.postedAt = postedAt(c.created_at_i);
  const extraction: Extraction = { fields, method: "text", ats: null, atsPostingId: null };
  return { url: `https://news.ycombinator.com/item?id=${c.id}`, extraction };
}

// HN writes paragraphs as bare `<p>` with no closing tag: each starts a new line.
function commentText(html: string): string {
  return cleanHtml(html.replace(/<p>/gi, "\n\n"));
}

// HN's own time for the comment, in seconds; anything outside 2007 to 2100 is no date.
function postedAt(seconds: number | null | undefined): Date | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return null;
  if (seconds < 1_170_000_000 || seconds > 4_102_444_800) return null;
  return new Date(seconds * 1000);
}

const firstLine = (text: string) => (text.split("\n")[0] ?? "").trim();

// Fields that are terms, pay or links rather than a place.
const NOT_PLACE =
  /(https?:\/\/|www\.|@|\$|€|£|\d+k\b|\bfull[- ]?time\b|\bpart[- ]?time\b|\bcontract\b|\bvisa\b|\bequity\b|\bsalary\b|\bseries [a-z]\b|\bseed\b|\bfunded\b|\byc [swf]\d|\bintern(ship)?s?\b)/i;
const PURE_MODE = /^(remote|onsite|on-site|hybrid|in[- ]office)$/i;
const MODE_WORD = /\b(remote|onsite|on-site|hybrid|in[- ]office)\b/i;

// HN's convention: `Company | Role | Location | …` on the first line. Since NS-363 a line with no
// `|` is split by spaced dashes (`Company - Role - Location`), with the same rules plus stricter
// ones for prose (below). Never by ` / `: a slash joins roles ("Backend / Frontend Engineer").
// Nothing is guessed: with fewer than two fields, or no field naming a role, title and company
// stay null (a draft).
export function readHead(head: string): {
  company: string | null;
  title: string | null;
  location: string | null;
} {
  // Only `|` gets the piped rules. A spaced `•` or `·` separates fields as a spaced dash does
  // (NS-410), under the dash line's stricter rules, so "We are hiring · Senior Engineer" stays a
  // draft; an unspaced one is part of a name ("Acme•AI").
  const piped = head.includes("|");
  const parts = head
    .split(piped ? "|" : DASH_OR_BULLET)
    // Already decoded once by htmlToText: a second decode would turn a commenter's literal
    // `&#x202E;` into the real character.
    .map((p) => p.trim())
    .filter((p) => p !== "");
  const none = { company: null, title: null, location: null };
  // "Senior Engineer at Acme | Remote" or "Acme is hiring a Senior Engineer" (NS-410): the first
  // field holds both, so the line may have no other field.
  const lead = parts[0] === undefined ? null : leadForm(parts[0]);
  if (lead !== null) return { ...lead, location: placeIn(parts.slice(1)) };
  if (parts.length < 2) return none;
  const [company, ...rest] = parts;
  // A role or a bare work-mode word ("REMOTE") where the company belongs: guess nothing.
  if (company === undefined || !usable(company) || ROLE.test(company) || PURE_MODE.test(company)) {
    return none;
  }
  // A dash line is often a sentence ("We are hiring - …", "Location: Berlin - …", "SF / NYC - …"):
  // its company may not be a mode, a sentence about hiring or a slash list.
  if (!piped && (MODE_WORD.test(company) || HIRING_TALK.test(company) || company.includes("/"))) {
    return none;
  }
  // …and its role starts like a name, not a sentence ("we build tools for engineers"); one
  // lowercase letter before a capital is still a name ("iOS Engineer").
  const titleIndex = rest.findIndex(
    (p) => ROLE.test(p) && usable(p) && (piped || !/^[a-z]{2}/.test(p)),
  );
  if (titleIndex === -1) return none;
  const title = rest[titleIndex] ?? null;
  return { company, title, location: placeIn(rest.filter((_, i) => i !== titleIndex)) };
}

// A spaced hyphen, en dash, em dash, bullet or middle dot between two fields (NS-363, NS-410).
const DASH_OR_BULLET = / [-\u2013\u2014\u2022\u00b7] /;

// A place is never another role ("Frontend Engineer") or terms, pay, funding or a link. Best is a
// work mode with a place ("Remote (US)"), then any other place ("Berlin, Germany"), and a bare
// work-mode word ("ONSITE") only when nothing else names one (remoteFrom reads it into `remote`).
function placeIn(others: readonly string[]): string | null {
  const place = (p: string) => usable(p) && !ROLE.test(p) && !NOT_PLACE.test(p) && /[a-z]/i.test(p);
  return (
    others.find((p) => place(p) && MODE_WORD.test(p) && !PURE_MODE.test(p)) ??
    others.find((p) => place(p) && !PURE_MODE.test(p)) ??
    others.find((p) => place(p)) ??
    null
  );
}

// One field that names both the role and the company (NS-410): "Role at Company" or "Company is
// hiring [a|an] Role" (also "is looking for", "seeks"). Only when the field names a role at all,
// and only when exactly one form fits ("Acme is hiring a Senior Engineer at Globex" is a draft).
// The company reads as a name (`nameLike`) and isn't a role, mode, sentence about hiring, slash
// list or known place. The title names a role, starts like a name, and isn't prose
// (`TITLE_PROSE`), a sentence about hiring ("We're hiring engineers at Acme") or a slash list of
// roles ("Backend / Frontend Engineers wanted at Acme"), which NS-363 leaves a draft.
function leadForm(field: string): { company: string; title: string } | null {
  if (!ROLE.test(field)) return null;
  const hiring = HIRING.exec(field);
  const at = splitAt(field, [" at "]);
  if (hiring !== null && at !== null) return null;
  const split = hiring
    ? { company: (hiring[1] ?? "").trim(), title: (hiring[3] ?? "").trim() }
    : at;
  if (split === null) return null;
  const { company, title } = split;
  const companyOk =
    usable(company) &&
    nameLike(company) &&
    !ROLE.test(company) &&
    !MODE_WORD.test(company) &&
    !HIRING_TALK.test(company) &&
    !company.includes("/") &&
    !isKnownPlace(company);
  const titleOk =
    usable(title) &&
    ROLE.test(title) &&
    !/^[a-z]{2}/.test(title) &&
    !HIRING_TALK.test(title) &&
    !TITLE_PROSE.test(title) &&
    !title.includes("/");
  return companyOk && titleOk ? { company, title } : null;
}
