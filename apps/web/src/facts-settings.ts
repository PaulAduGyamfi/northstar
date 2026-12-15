import { z } from "zod";

// "Your past jobs" (NS-324 slice 2b, DX-011): Paul's official employment record, the API's answer,
// the form's state, the checks the page runs before it sends, and the words for each answer. The
// API checks the list again with the command's own parser; these checks only say what to fix.

const Position = z.object({
  employer: z.string(),
  title: z.string(),
  start: z.string(),
  end: z.string().nullable(),
});
export type StoredPosition = z.infer<typeof Position>;

export const FactsBody = z.object({
  positions: z.array(Position),
  resumeDraft: z.array(Position).optional(),
});

// One card on the page. Dates are kept as stored ("YYYY-MM" or "YYYY-MM-DD"): the month box shows
// the month, and a stored day stays until Paul picks another month.
export type PositionForm = {
  employer: string;
  title: string;
  start: string;
  end: string;
  current: boolean;
};

export function positionForm(p: StoredPosition): PositionForm {
  return {
    employer: p.employer,
    title: p.title,
    start: p.start,
    end: p.end ?? "",
    current: p.end === null,
  };
}

export function blankPosition(): PositionForm {
  return { employer: "", title: "", start: "", end: "", current: false };
}

// What a month box shows for a stored date.
export const monthOf = (date: string): string => date.slice(0, 7);

// A month picked in a box: the stored date stays as it was when the month didn't change, so a day
// from the record file isn't lost.
export function pickMonth(stored: string, month: string): string {
  return monthOf(stored) === month ? stored : month;
}

export const MAX_POSITIONS = 50;
const MAX_TEXT = 200;
const DATE = /^\d{4}-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?$/;
// Characters the record file can't hold: the API's `unwritablePosition` refuses the same ones.
const BAR = /\|/;
const UNWRITABLE = /[\p{Cc}\u2028\u2029]/u;

// What to fix on one card, in plain words, or null when it is ready to send.
export function positionProblem(p: PositionForm): string | null {
  const texts = [p.employer, p.title];
  if (texts.some((s) => BAR.test(s))) return "Please don't use the | sign.";
  if (texts.some((s) => UNWRITABLE.test(s))) return "Remove the tab or line break you pasted.";
  const employer = p.employer.trim();
  if (employer === "") return "Say who you worked for.";
  if (employer.startsWith("#")) return "Start the company name with a letter or number.";
  if (p.title.trim() === "") return "Say what your job title was.";
  if (texts.some((s) => s.trim().length > MAX_TEXT))
    return `Use at most ${MAX_TEXT} letters for each name.`;
  if (!DATE.test(p.start)) return "Pick the month you started.";
  if (p.current) return null;
  if (!DATE.test(p.end)) return "Pick the month you left, or tick that you still work there.";
  // Same-length starts of dates compare correctly as text.
  const n = Math.min(p.start.length, p.end.length);
  if (p.end.slice(0, n) < p.start.slice(0, n)) return "The month you left is before the start.";
  return null;
}

// The list as the API takes it.
export function factsBody(positions: PositionForm[]): string {
  return JSON.stringify({
    positions: positions.map((p) => ({
      employer: p.employer.trim(),
      title: p.title.trim(),
      start: p.start,
      end: p.current ? null : p.end,
    })),
  });
}

// The words for a save of the list.
export function factsSaveWords(
  status: number,
  body: { status?: unknown; error?: unknown },
): string {
  if (status === 200) return body.status === "unchanged" ? "Nothing changed." : "Saved.";
  if (status === 401) return "You've been signed out. Sign in again, then save.";
  if (status === 413) return "This list is too long to save. Remove a few jobs, then save.";
  const place = /^invalid_position:(\d+)$/.exec(typeof body.error === "string" ? body.error : "");
  if (status === 400 && place) {
    return `Northstar couldn't save job ${place[1]}. Check its details, then save again.`;
  }
  return "Northstar couldn't save this right now. Try again in a minute.";
}
