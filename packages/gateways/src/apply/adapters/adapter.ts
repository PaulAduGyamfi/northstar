import type { ApplicationPackage, ApplyAts } from "@northstar/domain";

// A deterministic ATS adapter (APPLY-002): which hosts it may open, how Paul's contact block maps
// onto that ATS's standard fields, where the files go, and how its confirmation page looks.
// Field detection is the driver's job; mapping and checking are plain code here.
export type AtsAdapter = {
  ats: ApplyAts;
  // The only hosts an apply URL may point at for this ATS.
  hosts: readonly string[];
  standardFields: (contact: ApplicationPackage["contact"]) => Record<string, string>;
  resumeField: string;
  // null: this ATS has no cover letter upload.
  coverLetterField: string | null;
  isConfirmation: (page: { url: string; html: string }) => boolean;
  // The ATS's posting id in an apply URL path, or null if the path isn't one of its postings.
  // The requisition key comes from here, so a package can't name another posting than it opens.
  postingIdOf: (path: string) => string | null;
};

// The first capture group of a path pattern, lower-cased (posting UUIDs differ only in case).
export const capture =
  (pattern: RegExp) =>
  (path: string): string | null =>
    pattern.exec(path)?.[1]?.toLowerCase() ?? null;

// Elements whose contents a person never reads on the page (NS-387): a script's strings, a
// style sheet, an unrendered template, what shows only when scripts are off, the tab's title, an
// iframe's or embed's fallback, a text box's contents, and comments.
const UNSEEN_OPEN =
  /<!--|<(script|style|template|noscript|title|iframe|noembed|noframes|textarea|xmp)(?![\w-])/gi;

// Anything inside a template that could hide a "</template>" from the browser: a child whose text
// the parser reads raw, or a comment. A template holding one is taken as never closed.
const TEMPLATE_RISK =
  /<!--|<(script|style|noscript|title|iframe|noembed|noframes|textarea|xmp)(?![\w-])/i;

// Where the element opened before `from` ends, just past its closing tag's `>`, or -1 when it
// never closes or its end can't be read for sure. Every search runs on the page itself, never a
// lower-cased copy, whose length can differ ("İ" lower-cases to two code units). A closing tag
// counts only as the whole name followed by HTML's own whitespace, `/` or `>`, as the browser's
// tokenizer reads it: `</script-x>` and `</script\v>` close nothing. Wherever the browser could
// read the end differently (a script holding `<!--`, which can escape its first closer; a template
// holding raw text or a comment), the element is taken as never closed: hiding too much only
// misses a marker, which is a handoff, never a false "submitted".
const endOf = (html: string, name: string, from: number): number => {
  const tags = new RegExp(`<(/?)${name}(?=[\\t\\n\\f\\r />])`, "gi");
  tags.lastIndex = from;
  let depth = 1;
  for (let m = tags.exec(html); m !== null; m = tags.exec(html)) {
    if (m[1] === "") {
      // Only a template can hold another of its kind; inside the others "<script" is just text.
      if (name === "template") depth += 1;
      continue;
    }
    depth -= 1;
    if (depth > 0) continue;
    const body = html.slice(from, m.index);
    if (name === "script" && body.includes("<!--")) return -1;
    if (name === "template" && TEMPLATE_RISK.test(body)) return -1;
    const gt = html.indexOf(">", m.index);
    return gt === -1 ? -1 : gt + 1;
  }
  return -1;
};

// Where a comment opened before `from` ends, just past its `-->`, or -1 when it never closes.
const commentEnd = (html: string, from: number): number => {
  const close = html.indexOf("-->", from);
  return close === -1 ? -1 : close + 3;
};

// The page without those elements and comments, in one pass from left to right (a lazy regex
// rescans to the end for every unclosed opener, which is quadratic on a hostile page). One that
// never closes drops the rest of the page: the browser hides it too, and a missed marker is only
// a handoff.
const withoutUnseen = (html: string): string => {
  const open = new RegExp(UNSEEN_OPEN.source, "gi");
  let out = "";
  let from = 0;
  for (let m = open.exec(html); m !== null; m = open.exec(html)) {
    out += `${html.slice(from, m.index)} `;
    const after = m.index + m[0].length;
    const name = m[1]?.toLowerCase();
    const end = name === undefined ? commentEnd(html, after) : endOf(html, name, after);
    if (end === -1) return out;
    from = end;
    open.lastIndex = end;
  }
  return out + html.slice(from);
};

// Lower-cased page text without hidden elements, comments or tags, for marker checks. Text that
// CSS hides (`hidden`, `display:none`) still counts: HTML alone can't tell.
export const pageText = (html: string): string =>
  withoutUnseen(html)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
