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
// style sheet, an unrendered template, and what shows only when scripts are off.
const UNSEEN_OPEN = /<(script|style|template|noscript)(?![\w-])/gi;

// The page without those elements, in one pass from left to right (a lazy regex rescans to the
// end for every unclosed opener, which is quadratic on a hostile page). An opener with no close
// drops the rest of the page: the browser hides it too, and missing a marker is only a handoff.
const withoutUnseen = (html: string): string => {
  const lower = html.toLowerCase();
  let out = "";
  let from = 0;
  UNSEEN_OPEN.lastIndex = 0;
  for (let m = UNSEEN_OPEN.exec(html); m !== null; m = UNSEEN_OPEN.exec(html)) {
    if (m.index < from) continue;
    out += `${html.slice(from, m.index)} `;
    const close = lower.indexOf(`</${(m[1] ?? "").toLowerCase()}`, m.index + m[0].length);
    if (close === -1) return out;
    const end = lower.indexOf(">", close);
    if (end === -1) return out;
    from = end + 1;
    UNSEEN_OPEN.lastIndex = from;
  }
  return out + html.slice(from);
};

export const pageText = (html: string): string =>
  withoutUnseen(html)
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
