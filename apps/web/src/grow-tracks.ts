import { z } from "zod";

// "Your skills and projects" (NS-324 slice 1, GRW-001…004): the API's answer, the form's state,
// the checks the page runs before it sends, and the words for each answer. The API checks the
// list again with the command's own parser; these checks only say what to fix in plain words.

const TYPES = ["project", "course", "cert", "skill"] as const;
const STATUSES = ["active", "paused", "backlogged", "done"] as const;
type TrackType = (typeof TYPES)[number];
type TrackStatus = (typeof STATUSES)[number];

const Milestone = z.object({ title: z.string(), doneOn: z.string().nullable() });

const Track = z.object({
  key: z.string(),
  name: z.string(),
  type: z.enum(TYPES),
  status: z.enum(STATUSES),
  priority: z.number(),
  target: z.string().nullable(),
  untouchedDays: z.number(),
  next: z.object({ title: z.string(), minutes: z.number() }).nullable(),
  goal: z.string().nullable(),
  doneWhen: z.string().nullable(),
  milestones: z.array(Milestone),
});
export type StoredTrack = z.infer<typeof Track>;

const Settings = z.object({
  weeklyMinutes: z.number(),
  wipLimit: z.number(),
  blockMinutes: z.number(),
  maintenanceMinutes: z.number(),
  minFocusSessions: z.number(),
});
export type PlanSettings = z.infer<typeof Settings>;

export const TracksBody = z.object({
  tracks: z.array(Track),
  settings: Settings,
  settingsStored: z.boolean(),
});

// The choices, in the words the page shows.
export const TYPE_CHOICES: { value: TrackType; label: string }[] = [
  { value: "skill", label: "A skill" },
  { value: "project", label: "A project" },
  { value: "course", label: "A course" },
  { value: "cert", label: "A certificate" },
];

export const STATUS_CHOICES: { value: TrackStatus; label: string }[] = [
  { value: "active", label: "Working on it now" },
  { value: "paused", label: "On hold" },
  { value: "backlogged", label: "Maybe later" },
  { value: "done", label: "Done" },
];

// One card on the page. Every field is the text in its box, so a half-typed number can be shown
// back as it was.
export type TrackForm = {
  // Null for a card added on this page: the server gives it a key from its name.
  key: string | null;
  name: string;
  type: TrackType;
  status: TrackStatus;
  priority: string;
  target: string;
  untouchedDays: string;
  nextTitle: string;
  nextMinutes: string;
  goal: string;
  doneWhen: string;
  milestones: { title: string; doneOn: string }[];
};

export function trackForm(t: StoredTrack): TrackForm {
  return {
    key: t.key,
    name: t.name,
    type: t.type,
    status: t.status,
    priority: String(t.priority),
    target: t.target ?? "",
    untouchedDays: String(t.untouchedDays),
    nextTitle: t.next?.title ?? "",
    nextMinutes: t.next === null ? "" : String(t.next.minutes),
    goal: t.goal ?? "",
    doneWhen: t.doneWhen ?? "",
    milestones: t.milestones.map((m) => ({ title: m.title, doneOn: m.doneOn ?? "" })),
  };
}

// A folded card's heading (NS-328 slice 4i): its name and where it stands, so the list reads at a
// glance; "New skill or project" until it has a name.
export function trackSummary(t: TrackForm, i: number): string {
  const name = t.name.trim() === "" ? `New skill or project (card ${i + 1})` : t.name.trim();
  const status = STATUS_CHOICES.find((c) => c.value === t.status)?.label;
  return status ? `${name}: ${status}` : name;
}

// A new, empty card.
export function blankTrack(): TrackForm {
  return {
    key: null,
    name: "",
    type: "skill",
    status: "active",
    priority: "3",
    target: "",
    untouchedDays: "7",
    nextTitle: "",
    nextMinutes: "",
    goal: "",
    doneWhen: "",
    milestones: [],
  };
}

// The tracks file's own limits (packages/profile, growth-file.ts).
const MAX_NAME = 120;
const MAX_DETAIL = 300;
const MAX_STEP = 200;
export const MAX_MILESTONES = 20;
export const MAX_TRACKS = 50;

// A real calendar day in YYYY-MM-DD, the way a date box gives it.
function realDay(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const ms = Date.parse(`${d}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(d);
}

const wholeIn = (s: string, min: number, max: number) =>
  /^\d{1,5}$/.test(s.trim()) && Number(s) >= min && Number(s) <= max;

// Characters the tracks file can't hold: the API's `unwritableTrack` refuses the same ones.
const BAR = /\|/;
const UNWRITABLE = /[\p{Cc}\u2028\u2029]/u;

// What to fix on one card, in plain words, or null when it is ready to send.
export function trackProblem(t: TrackForm): string | null {
  const texts = [t.name, t.nextTitle, t.goal, t.doneWhen, ...t.milestones.map((m) => m.title)];
  if (texts.some((s) => BAR.test(s))) return "Please don't use the | sign.";
  if (texts.some((s) => UNWRITABLE.test(s))) return "Remove the tab or line break you pasted.";
  const name = t.name.trim();
  if (name.length === 0) return "Give it a name.";
  if (name.length > MAX_NAME) return `Keep the name under ${MAX_NAME} letters.`;
  if (!wholeIn(t.priority, 1, 5)) return "Pick how much it matters, from 1 to 5.";
  if (t.target.trim() !== "" && !realDay(t.target.trim())) return "Pick a real day for the goal.";
  if (!wholeIn(t.untouchedDays, 1, 365)) return "Pick 1 to 365 days without time on it.";
  const step = t.nextTitle.trim();
  const minutes = t.nextMinutes.trim();
  if (step === "" && minutes !== "") return "Say what the next step is, or clear its minutes.";
  if (step !== "" && !wholeIn(minutes, 1, 9_999))
    return "Say how many minutes the next step takes.";
  if (step.length > MAX_STEP) return `Keep the next step under ${MAX_STEP} letters.`;
  if (t.goal.trim().length > MAX_DETAIL) return `Keep the goal under ${MAX_DETAIL} letters.`;
  if (t.doneWhen.trim().length > MAX_DETAIL) {
    return `Keep "done when" under ${MAX_DETAIL} letters.`;
  }
  if (t.milestones.length > MAX_MILESTONES) return `Keep it to ${MAX_MILESTONES} steps or fewer.`;
  for (const m of t.milestones) {
    const title = m.title.trim();
    if (title.length === 0) return "Give each step a name, or remove it.";
    if (title.length > MAX_STEP) return `Keep each step under ${MAX_STEP} letters.`;
    if (m.doneOn.trim() !== "" && !realDay(m.doneOn.trim()))
      return "Pick a real day for each step.";
  }
  return null;
}

const orNull = (s: string) => (s.trim() === "" ? null : s.trim());

// The list as the API takes it: numbers as numbers, empty boxes as null.
export function tracksBody(tracks: TrackForm[]): string {
  return JSON.stringify({
    tracks: tracks.map((t) => ({
      key: t.key,
      name: t.name.trim(),
      type: t.type,
      status: t.status,
      priority: Number(t.priority),
      target: orNull(t.target),
      untouchedDays: Number(t.untouchedDays),
      next:
        t.nextTitle.trim() === ""
          ? null
          : { title: t.nextTitle.trim(), minutes: Number(t.nextMinutes) },
      goal: orNull(t.goal),
      doneWhen: orNull(t.doneWhen),
      milestones: t.milestones.map((m) => ({ title: m.title.trim(), doneOn: orNull(m.doneOn) })),
    })),
  });
}

// The card the server refused, by its place from 0, so the page can open it (NS-328 slice 4i); null
// for any other answer. The server counts cards from 1, as the words "card 2" do.
export function refusedCard(status: number, body: { error?: unknown }): number | null {
  const place = /^invalid_track:(\d+)$/.exec(typeof body.error === "string" ? body.error : "");
  return status === 400 && place ? Number(place[1]) - 1 : null;
}

// The open cards with one card opened or closed (NS-328 slice 4i), unchanged when it already is.
export function withCardOpen(
  open: ReadonlySet<number>,
  place: number,
  isOpen: boolean,
): ReadonlySet<number> {
  if (open.has(place) === isOpen) return open;
  const next = new Set(open);
  if (isOpen) next.add(place);
  else next.delete(place);
  return next;
}

// The first card Save can't send yet, by its place from 0, with what to fix in the words the page
// shows; null when every card is ready.
export function firstProblem(cards: TrackForm[]): { place: number; words: string } | null {
  for (const [place, card] of cards.entries()) {
    const problem = trackProblem(card);
    if (problem !== null) return { place, words: `Card ${place + 1}: ${problem}` };
  }
  return null;
}

// The words for a save of the list.
export function tracksSaveWords(
  status: number,
  body: { status?: unknown; error?: unknown },
): string {
  if (status === 200) {
    return body.status === "unchanged" ? "Nothing changed." : "Saved.";
  }
  if (status === 401) return "You've been signed out. Sign in again, then save.";
  if (status === 413) return "This list is too long to save. Remove a few steps, then save.";
  const place = /^invalid_track:(\d+)$/.exec(typeof body.error === "string" ? body.error : "");
  if (status === 400 && place) {
    return `Northstar couldn't save card ${place[1]}. Check its details, then save again.`;
  }
  return "Northstar couldn't save this right now. Try again in a minute.";
}

// The planner's settings, each with its words, its box's unit and its range.
export const SETTING_FIELDS: {
  key: keyof PlanSettings;
  label: string;
  min: number;
  max: number;
}[] = [
  { key: "weeklyMinutes", label: "Hours a week you can spend", min: 0, max: 168 },
  { key: "wipLimit", label: "Skills to focus on at once", min: 1, max: 10 },
  { key: "blockMinutes", label: "Minutes in one focus session", min: 15, max: 90 },
  { key: "maintenanceMinutes", label: "Minutes for a short catch-up", min: 15, max: 90 },
  { key: "minFocusSessions", label: "Focus sessions a week for each", min: 1, max: 7 },
];

// The settings as the boxes show them: hours for the week (to two places, so a total set in
// minutes from the terminal, like 500, reads 8.33 and saves back as 500), minutes for the rest.
export function settingsForm(s: PlanSettings): Record<keyof PlanSettings, string> {
  return {
    weeklyMinutes: String(Math.round((s.weeklyMinutes / 60) * 100) / 100),
    wipLimit: String(s.wipLimit),
    blockMinutes: String(s.blockMinutes),
    maintenanceMinutes: String(s.maintenanceMinutes),
    minFocusSessions: String(s.minFocusSessions),
  };
}

// The boxes as the API takes them, or the first box to fix in words.
export function settingsBody(
  form: Record<keyof PlanSettings, string>,
): { ok: true; body: string } | { ok: false; problem: string } {
  const out: Partial<PlanSettings> = {};
  for (const f of SETTING_FIELDS) {
    const raw = form[f.key].trim();
    const n = Number(raw);
    // Hours may have a fraction (rounded to whole minutes below); every other box is whole.
    const fine =
      raw !== "" &&
      Number.isFinite(n) &&
      n >= f.min &&
      n <= f.max &&
      (f.key === "weeklyMinutes" || Number.isInteger(n));
    if (!fine) {
      return {
        ok: false,
        problem:
          f.key === "weeklyMinutes"
            ? `Pick ${f.min} to ${f.max} hours.`
            : `"${f.label}" takes a number from ${f.min} to ${f.max}.`,
      };
    }
    out[f.key] = f.key === "weeklyMinutes" ? Math.round(n * 60) : n;
  }
  return { ok: true, body: JSON.stringify(out) };
}

export function settingsSaveWords(status: number): string {
  if (status === 200) return "Saved.";
  if (status === 401) return "You've been signed out. Sign in again, then save.";
  if (status === 400) return "One of these numbers is out of range. Check them, then save.";
  return "Northstar couldn't save this right now. Try again in a minute.";
}

// The words for "Plan my week".
export function planWords(status: number, body: { status?: unknown; error?: unknown }): string {
  if (status === 200) {
    return body.status === "already" ? "This week is already planned." : "Planned your week.";
  }
  if (status === 401) return "You've been signed out. Sign in again, then try.";
  if (status === 409) return "Add a skill or project first. Then Northstar can plan your week.";
  return "Northstar couldn't plan your week right now. Try again in a minute.";
}
