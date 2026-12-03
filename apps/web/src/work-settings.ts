import { z } from "zod";

// "Work since your last job" (NS-324 slice 2a, DX-010): the API's answer, the form's state, the
// checks the page runs before it sends, and the words for each answer. The API checks the list
// again with the command's own parser; these checks only say what to fix in plain words.

const Entry = z.object({
  title: z.string(),
  start: z.string(),
  end: z.string().nullable(),
  link: z.string().nullable(),
  lines: z.array(z.string()),
});
export type StoredEntry = z.infer<typeof Entry>;

export const WorkBody = z.object({
  entries: z.array(Entry),
  answer: z.string().nullable(),
  answerTooLong: z.boolean(),
});

// One card on the page: every field is the text in its box.
export type EntryForm = {
  title: string;
  start: string;
  // Empty while it is still going on.
  end: string;
  link: string;
  lines: string[];
};

export function entryForm(e: StoredEntry): EntryForm {
  return { title: e.title, start: e.start, end: e.end ?? "", link: e.link ?? "", lines: e.lines };
}

// A new, empty card with one line to fill in.
export function blankEntry(): EntryForm {
  return { title: "", start: "", end: "", link: "", lines: [""] };
}

// The work file's own limits (packages/profile, independent-work.ts).
const MAX_TITLE = 80;
const MAX_LINE = 200;
export const MAX_LINES = 6;
export const MAX_ENTRIES = 10;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
// Characters the work file can't hold: the API's `unwritableWork` refuses the same ones.
const BAR = /\|/;
const UNWRITABLE = /[\p{Cc}\u2028\u2029]/u;
// Hidden characters the work file refuses: a copy of `INVISIBLE_IN_WORK` (packages/profile),
// so a pasted zero-width space gets its own words instead of a bare "couldn't save".
const HIDDEN = /[\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0\u2800]|\u034f|\p{Variation_Selector}/u;

// An https link the file accepts: no user name or password, and one a browser can read.
function goodLink(link: string): boolean {
  if (!link.startsWith("https://")) return false;
  try {
    const url = new URL(link);
    return url.protocol === "https:" && url.username === "" && url.password === "";
  } catch {
    return false;
  }
}

// What to fix on one card, in plain words, or null when it is ready to send.
export function entryProblem(e: EntryForm): string | null {
  const texts = [e.title, e.link, ...e.lines];
  if (BAR.test(e.title) || BAR.test(e.link))
    return "Please don't use the | sign in the name or link.";
  if (texts.some((s) => UNWRITABLE.test(s))) return "Remove the tab or line break you pasted.";
  if (texts.some((s) => HIDDEN.test(s.trim()))) {
    return "Type this card again. It has a hidden mark from where you copied it.";
  }
  const title = e.title.trim();
  if (title.length === 0) return "Give it a name.";
  if (title.length > MAX_TITLE) return `Keep the name under ${MAX_TITLE} letters.`;
  if (!MONTH.test(e.start.trim())) return "Pick the month you started.";
  const end = e.end.trim();
  if (end !== "" && !MONTH.test(end)) return "Pick the month you finished, or leave it empty.";
  if (end !== "" && end < e.start.trim()) return "The month you finished is before the start.";
  const link = e.link.trim();
  if (link !== "" && !link.startsWith("https://")) return "A link must start with https://.";
  if (link !== "" && !goodLink(link))
    return "Check the link. Copy it from your browser's address bar.";
  const lines = e.lines.map((l) => l.trim());
  if (lines.length === 0 || lines.every((l) => l === "")) return "Say one thing you did.";
  if (lines.some((l) => l === "")) return "Fill in each line, or remove it.";
  if (lines.length > MAX_LINES) return `Keep it to ${MAX_LINES} lines or fewer.`;
  if (lines.some((l) => l.length > MAX_LINE)) return `Keep each line under ${MAX_LINE} letters.`;
  return null;
}

const orNull = (s: string) => (s.trim() === "" ? null : s.trim());

// The list as the API takes it: empty boxes as null, words trimmed.
export function workBody(entries: EntryForm[]): string {
  return JSON.stringify({
    entries: entries.map((e) => ({
      title: e.title.trim(),
      start: e.start.trim(),
      end: orNull(e.end),
      link: orNull(e.link),
      lines: e.lines.map((l) => l.trim()),
    })),
  });
}

// The words for a save of the list.
export function workSaveWords(status: number, body: { status?: unknown; error?: unknown }): string {
  if (status === 200) return body.status === "unchanged" ? "Nothing changed." : "Saved.";
  if (status === 401) return "You've been signed out. Sign in again, then save.";
  if (status === 413) return "This list is too long to save. Remove a few lines, then save.";
  const place = /^invalid_entry:(\d+)$/.exec(typeof body.error === "string" ? body.error : "");
  if (status === 400 && place) {
    return `Northstar couldn't save card ${place[1]}. Check its details, then save again.`;
  }
  return "Northstar couldn't save this right now. Try again in a minute.";
}

// What the page says about the spoken answer.
export function answerWords(body: { answer: string | null; answerTooLong: boolean }): string {
  if (body.answer !== null) return body.answer;
  if (body.answerTooLong)
    return "It won't fit in 20 seconds. Make your newest card's name shorter.";
  return "Add what you've done, and Northstar writes it here.";
}
