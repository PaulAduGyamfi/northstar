import type { ProfileFinding } from "@northstar/domain";
import { htmlToText } from "../extraction.js";
import { ldBlocks } from "../jsonld.js";

// The personal site check (NS-530 slice 1, PRF-003): plain code over a page the safe fetcher
// already read. It looks for what a recruiter opening the site needs: HTTPS, a title and
// description, Open Graph tags for link previews, a schema.org Person with links to the other
// profiles, a resume link and a way to get in touch. It answers fixed codes only; the page's
// words never leave this function.

// Pages over this are read only this far: the fetcher caps a page at 2 MB anyway.
const MAX_HTML = 2_000_000;

type Attrs = Record<string, string>;

// Attributes past this many characters of one tag are never read: a real tag is far shorter.
const MAX_TAG = 8_192;

// A tag's attributes, lowercased names; a value without quotes runs to the next space. A sticky
// tokenizer moves forward only, one attribute at a time, so a long run of name characters is read
// once, never restarted at each of its positions.
function attrsOf(rawTag: string): Attrs {
  const out: Attrs = Object.create(null);
  const tag = rawTag.slice(0, MAX_TAG);
  const attr = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>`=]+)))?/y;
  let at = 0;
  while (at < tag.length) {
    // Spaces are skipped here, never by the pattern: a pattern starting with them would give a
    // long run back one space at a time each time a stray character follows it.
    while (at < tag.length && /\s/.test(tag[at] ?? "")) at += 1;
    if (at >= tag.length) break;
    attr.lastIndex = at;
    const m = attr.exec(tag);
    if (!m || m[0].length === 0) {
      at += 1; // a stray quote, slash or "=" is skipped
      continue;
    }
    const name = (m[1] ?? "").toLowerCase();
    if (!(name in out)) out[name] = m[2] ?? m[3] ?? m[4] ?? "";
    at = attr.lastIndex;
  }
  return out;
}

// Every opening tag of one element name, with its attributes, in one forward pass.
function tags(html: string, name: string): Attrs[] {
  const out: Attrs[] = [];
  const open = new RegExp(`<${name}\\b([^<>]*)>`, "gi");
  for (let m = open.exec(html); m; m = open.exec(html)) out.push(attrsOf(m[1] ?? ""));
  return out;
}

// Every link: its attributes and its visible words. An unclosed link runs to the next closing
// tag, so links inside it are read as its words, as a browser would nest them anyway. The closing tag is searched forward from the
// opening one, so an unclosed link can't make the scan go back over the page.
function links(html: string): { attrs: Attrs; text: string }[] {
  const out: { attrs: Attrs; text: string }[] = [];
  const open = /<a\b([^<>]*)>/gi;
  const close = /<\/a\s*>/gi;
  // Once no closing tag is left, none is searched for again: each search runs to the page's end.
  let closesLeft = true;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    close.lastIndex = open.lastIndex;
    const end = closesLeft ? close.exec(html) : null;
    if (!end) closesLeft = false;
    const inner = end ? html.slice(open.lastIndex, end.index) : "";
    out.push({ attrs: attrsOf(m[1] ?? ""), text: htmlToText(inner) });
    if (end) open.lastIndex = close.lastIndex;
  }
  return out;
}

// The page's title text, or "" when there is none.
function titleOf(html: string): string {
  const open = /<title\b[^<>]*>/i.exec(html);
  if (!open) return "";
  const rest = html.slice(open.index + open[0].length);
  const end = /<\/title\s*>/i.exec(rest);
  return end ? htmlToText(rest.slice(0, end.index)) : "";
}

// A meta tag's content by its name or property, or "" when missing or blank.
function meta(metas: Attrs[], key: string): string {
  const found = metas.find((m) => (m.name || m.property || "").toLowerCase() === key);
  return found?.content?.trim() ?? "";
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// The first schema.org Person in the page's JSON-LD, top level or inside a @graph.
function personOf(html: string): Obj | null {
  const queue = ldBlocks(html);
  // At most 500 JSON-LD nodes are looked at: a page's graph is far smaller, and a hostile one
  // can't grow the walk without end.
  for (let i = 0; i < queue.length && i < 500; i++) {
    const v = queue[i];
    if (isObj(v)) {
      const type = v["@type"];
      if (type === "Person" || (Array.isArray(type) && type.includes("Person"))) return v;
    }
    const children = Array.isArray(v) ? v : isObj(v) ? v["@graph"] : null;
    if (Array.isArray(children)) for (const child of children) queue.push(child);
  }
  return null;
}

// At least one https link in a Person's sameAs (one string or a list).
function hasProfileLinks(person: Obj): boolean {
  const same = person.sameAs;
  const list = Array.isArray(same) ? same : [same];
  return list.some((s) => typeof s === "string" && /^https:\/\/[^\s/]+\.[^\s/]+/i.test(s.trim()));
}

// Word edges by letters, not `\b`, which treats "é" as no word character and misses "Résumé".
const RESUME = /(?<!\p{L})r[eé]sum[eé](?!\p{L})|(?<!\p{L})cv(?!\p{L})|curriculum vitae/iu;
const CONTACT = /\bcontact\b|\bget in touch\b/i;

// The findings for one page: `url` is where the fetcher ended (after redirects), `html` its body.
export function auditSiteHtml(url: string, html: string): ProfileFinding[] {
  const page = html.slice(0, MAX_HTML);
  const findings: ProfileFinding[] = [];
  const add = (code: ProfileFinding["code"]) =>
    findings.push({ source: "site", code, subject: null, profile: null });

  let https = false;
  try {
    https = new URL(url).protocol === "https:";
  } catch {
    https = false;
  }
  if (!https) add("site_not_https");

  const metas = tags(page, "meta");
  if (titleOf(page) === "") add("site_no_title");
  if (meta(metas, "description") === "") add("site_no_description");
  if (meta(metas, "og:title") === "" || meta(metas, "og:description") === "") {
    add("site_no_open_graph");
  } else if (meta(metas, "og:image") === "") {
    // Only once the preview text is there (NS-594): with no text, adding it is the first fix. A
    // presence check only: the image's address is never fetched (the home page is the one read).
    add("site_no_og_image");
  }

  const person = personOf(page);
  if (person === null) add("site_no_person_schema");
  else if (!hasProfileLinks(person)) add("site_no_profile_links");

  const anchors = links(page);
  const href = (a: { attrs: Attrs }) => (a.attrs.href ?? "").trim();
  if (!anchors.some((a) => RESUME.test(a.text) || RESUME.test(href(a)))) {
    add("site_no_resume_link");
  }
  const contact = anchors.some(
    (a) =>
      /^mailto:[^@\s]+@[^@\s]+/i.test(href(a)) || CONTACT.test(a.text) || CONTACT.test(href(a)),
  );
  if (!contact) add("site_no_contact");
  return findings;
}
