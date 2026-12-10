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
  // Reads the page's visible words (`visibleText`, the driver's `innerText`), never its HTML.
  isConfirmation: (page: { url: string; visibleText: string }) => boolean;
  // The ATS's posting id in an apply URL path, or null if the path isn't one of its postings.
  // The requisition key comes from here, so a package can't name another posting than it opens.
  postingIdOf: (path: string) => string | null;
};

// The first capture group of a path pattern, lower-cased (posting UUIDs differ only in case).
export const capture =
  (pattern: RegExp) =>
  (path: string): string | null =>
    pattern.exec(path)?.[1]?.toLowerCase() ?? null;

// The words the browser showed on the page (NS-395), lower-cased with whitespace folded, for
// marker checks. The driver reads them with `innerText`, which already leaves out scripts,
// styles, templates, comments and text CSS doesn't render (`display: none`, `hidden`): saved HTML can't tell those apart for sure
// (a page script can write raw text into the DOM that `page.content()` keeps unescaped).
export const shownText = (visibleText: string): string =>
  visibleText.replace(/\s+/g, " ").toLowerCase();
