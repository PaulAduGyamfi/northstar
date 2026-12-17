import { decodeEntities } from "./extraction.js";

// A careers page can show a list of other jobs before the one its link names (Google's careers
// pages list about 20 search results first). The model then sees a list of jobs and answers that
// the page isn't one posting (NS-465). The page's own title names the job the link is for, and
// its heading repeats it, so the text the model reads starts at that heading.
//
// The page is untrusted: this only cuts its own text at one of its own lines and never adds
// words but the page's own title. Tags are found by forward scans, so a hostile page can't stall it.

// Text at least this long must follow the heading, so a footer line that repeats the title
// ("Apply for …") is never taken for it.
export const MIN_TEXT_AFTER_HEADING = 500;
// A name shorter than this ("Careers", "Jobs") could be any heading.
const MIN_NAME_CHARS = 8;
// A title's site part after its last separator: " — Google Careers", " | Acme", " - Acme".
const SITE_SUFFIX = /\s+[—–|-]\s+[^—–|]{1,80}$/;

// Where to stop looking when a page marks no end to its head: a page's title and `og:title` sit
// in its head, and its head ends at its own `</head>` or `<body` (Google's careers pages put
// about 1 MB of inline styles before their title, so a fixed size alone would miss it).
const HEAD_CHARS = 256 * 1024;
// A meta tag longer than this is no title tag.
const MAX_TAG_CHARS = 2000;

const clean = (s: string): string => decodeEntities(s).replace(/\s+/g, " ").trim();

// The page's own names for its job: `og:title`, its `<title>` and that title without its site
// part. Empty when it has none long enough. Only the page's head is searched (see `HEAD_CHARS`),
// each tag found by a forward scan (`indexOf`), never a pattern that could backtrack over the page.
export function pageNames(html: string): { names: string[]; title: string | null } {
  // ASCII letters only, so every place found here is the same place in `html` (a full lowercase
  // can change a string's length, as "İ" does).
  const whole = html.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  const ends = [whole.indexOf("</head>"), whole.indexOf("<body")].filter((i) => i >= 0);
  const head = html.slice(0, ends.length > 0 ? Math.min(...ends) : HEAD_CHARS);
  const lower = whole.slice(0, head.length);
  const found: string[] = [];
  // The first ">" after a tag's start is the same for every start before it, so it is looked up
  // again only once a start has passed it: one pass over the head however many tags it opens.
  let end = -1;
  for (let at = lower.indexOf("<meta"); at >= 0; at = lower.indexOf("<meta", at + 1)) {
    if (end < at) end = lower.indexOf(">", at);
    if (end < 0) break;
    const tag = head.slice(at, end + 1);
    if (tag.length > MAX_TAG_CHARS || !/\bproperty\s*=\s*["']og:title["']/i.test(tag)) continue;
    const content = /\bcontent\s*=\s*(["'])(.{0,500}?)\1/i.exec(tag)?.[2];
    if (content) found.push(clean(content));
    break;
  }
  const open = lower.indexOf("<title");
  const opened = open < 0 ? -1 : lower.indexOf(">", open);
  const close = opened < 0 ? -1 : lower.indexOf("</title>", opened);
  const raw = close < 0 ? "" : head.slice(opened + 1, close);
  const title = raw && raw.length <= 500 && !raw.includes("<") ? clean(raw) : null;
  if (title) found.push(title, title.replace(SITE_SUFFIX, "").trim());
  const names = [...new Set(found)].filter((n) => n.length >= MIN_NAME_CHARS);
  return { names, title: title || names[0] || null };
}

// The text from the last line that is exactly one of the page's names and has the posting after
// it, with the page's title first. The text as it is when no line qualifies.
export function postingFocus(html: string, text: string): string {
  const { names, title } = pageNames(html);
  if (names.length === 0) return text;
  let start = -1;
  let at = 0;
  for (const line of text.split("\n")) {
    if (names.includes(line.trim()) && text.length - at >= MIN_TEXT_AFTER_HEADING) start = at;
    at += line.length + 1;
  }
  if (start <= 0) return text;
  const rest = text.slice(start);
  return title && rest.split("\n", 1)[0]?.trim() !== title ? `${title}\n\n${rest}` : rest;
}
