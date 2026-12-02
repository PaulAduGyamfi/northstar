import { type AtsTarget, detectAts } from "../ats/detect.js";
import { type BoardTarget, detectBoard } from "./detect.js";

// Automatic company discovery (NS-317, slice 1): the job boards a saved posting names. A
// posting's URL, apply link and description are untrusted text, so this is plain code: one linear
// link pattern, then the same URL checks `jobs watch add` and `jobs add` use. No request is made
// and no model reads it.

// Bounds on what one posting can make us look at.
export const MAX_TEXT = 100_000;
export const MAX_LINKS = 200;
export const MAX_BOARDS_PER_POSTING = 10;

// An https link: no spaces, quotes, angle brackets or brackets inside it. Linear: one class, no
// nesting, so no input makes it backtrack.
const LINK = /https:\/\/[^\s"'<>()[\]{}\\^`|]+/g;
// Punctuation a sentence puts after a link, never part of it.
const TRAILING = /[.,;:!?*_~]+$/;

// The ATS boards discovery may add: the whole-board kinds board polling can read. Never the HN
// thread or a feed (those are Paul's own choices).
const DISCOVERABLE = new Set<BoardTarget["ats"]>([
  "greenhouse",
  "lever",
  "ashby",
  "smartrecruiters",
  "workable",
  "workday",
]);

// A posting link's own board, as its URL (detectBoard then makes it canonical). Lever's EU host is
// left out: board polling reads jobs.lever.co, where an EU company's board isn't.
function boardUrlOf(t: AtsTarget, link: URL): string | null {
  switch (t.ats) {
    case "greenhouse":
      return `https://boards.greenhouse.io/${t.board}`;
    case "lever":
      return link.hostname.toLowerCase() === "jobs.lever.co"
        ? `https://jobs.lever.co/${t.company}`
        : null;
    case "ashby":
      return `https://jobs.ashbyhq.com/${t.org}`;
    case "smartrecruiters":
      return `https://jobs.smartrecruiters.com/${t.company}`;
    case "workable":
      return `https://apply.workable.com/${t.account}`;
    case "workday":
      return `https://${t.host}/${t.site}`;
  }
}

// One link to its whole board: a board link as it is, a posting link through its own board.
function boardOf(raw: string): BoardTarget | null {
  const direct = detectBoard(raw);
  if (direct) return DISCOVERABLE.has(direct.ats) ? direct : null;
  let link: URL;
  try {
    link = new URL(raw);
  } catch {
    return null;
  }
  const posting = detectAts(raw);
  if (!posting) return null;
  const url = boardUrlOf(posting, link);
  const board = url ? detectBoard(url) : null;
  return board && DISCOVERABLE.has(board.ats) ? board : null;
}

// The boards named in one posting's texts, each once, at most MAX_BOARDS_PER_POSTING.
export function boardsIn(texts: readonly (string | null | undefined)[]): BoardTarget[] {
  const seen = new Set<string>();
  const out: BoardTarget[] = [];
  let links = 0;
  let budget = MAX_TEXT;
  for (const text of texts) {
    if (!text || budget <= 0) continue;
    const slice = text.slice(0, budget);
    budget -= slice.length;
    for (const m of slice.matchAll(LINK)) {
      if (++links > MAX_LINKS || out.length >= MAX_BOARDS_PER_POSTING) return out;
      const board = boardOf(m[0].replace(TRAILING, ""));
      if (!board) continue;
      const key = `${board.ats}:${board.board}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(board);
    }
  }
  return out;
}
