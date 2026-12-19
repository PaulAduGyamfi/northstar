import { segmentOf } from "./activity-feed";
import { isTemporaryHold } from "./auto-submit-blockers";
import type { ApplicationView } from "./pipeline";
import { isWorking } from "./progress";

// Applications (NS-366, issue 746), as plain code: the status chips over the List, and the Live
// view's round marks. Everything comes from GET /applications; nothing here makes up a number.

// Paul's chips: All, Applied, Confirmed, In queue, Needs you, Interview, Rejected, in the app's own words
// (UX-020: one status vocabulary, "Sent" as on Activity; UX-045: an ending reads "Closed").
export const CHIPS = [
  { key: "all", label: "All" },
  { key: "sent", label: "Sent" },
  // A company wrote to say it got the application (#794): the Sent ones it confirmed.
  { key: "confirmed", label: "Confirmed" },
  { key: "queue", label: "In queue" },
  { key: "needs", label: "Needs you" },
  { key: "interview", label: "Interviewing" },
  { key: "closed", label: "Closed" },
] as const;
export type ChipKey = (typeof CHIPS)[number]["key"];

// The chip an application sits under (besides All and Confirmed). Interviewing and an offer have
// their own. A confirmed application is still Sent, as on Activity, so Sent's number matches.
export function chipOf(app: ApplicationView): Exclude<ChipKey, "all" | "confirmed"> {
  if (app.status === "in_process" || app.status === "offer") return "interview";
  return segmentOf(app) ?? "closed";
}

// Whether an application shows under a chip: All shows every one, and Confirmed the Sent ones a
// company wrote to say it got (#794).
export function inChip(app: ApplicationView, chip: ChipKey): boolean {
  if (chip === "all") return true;
  if (chip === "sent") return segmentOf(app) === "sent";
  if (chip === "confirmed") return app.status === "confirmed";
  return chipOf(app) === chip;
}

export function chipCounts(apps: readonly ApplicationView[]): Record<ChipKey, number> {
  const counts: Record<ChipKey, number> = {
    all: apps.length,
    sent: 0,
    confirmed: 0,
    queue: 0,
    needs: 0,
    interview: 0,
    closed: 0,
  };
  for (const app of apps) {
    const lane = chipOf(app);
    counts[lane] += 1;
    if (lane === "interview") counts.sent += 1;
    if (app.status === "confirmed") counts.confirmed += 1;
  }
  return counts;
}

function newestUpdate(a: ApplicationView, b: ApplicationView) {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
}

// The List: one chip's applications whose company or role holds the search words, the most
// recently changed first.
export function listRows(
  apps: readonly ApplicationView[],
  chip: ChipKey,
  search: string,
): ApplicationView[] {
  const words = search.trim().toLocaleLowerCase("en");
  return apps
    .filter((app) => inChip(app, chip))
    .filter(
      (app) =>
        words === "" ||
        [app.company, app.jobTitle].some((part) => part?.toLocaleLowerCase("en").includes(words)),
    )
    .sort(newestUpdate);
}

// Always explain active and attention states. A violet key appears while jobs await pickup.
export type LiveTone = "sending" | "preparing" | "needs" | "waiting";
const LIVE_LEGEND: readonly { tone: LiveTone; label: string }[] = [
  { tone: "sending", label: "Sending" },
  { tone: "preparing", label: "Preparing" },
  { tone: "needs", label: "Needs you" },
  { tone: "waiting", label: "Waiting" },
];

// Count the full list, including companies beyond the ten visible places.
export function liveLegend(rows: readonly Pick<LiveMark, "tone">[]) {
  const counts: Record<LiveTone, number> = { sending: 0, preparing: 0, needs: 0, waiting: 0 };
  for (const row of rows) counts[row.tone]++;
  return LIVE_LEGEND.filter(({ tone }) => tone !== "waiting" || counts.waiting > 0).map((item) => ({
    ...item,
    count: counts[item.tone],
  }));
}

// Where an application is in the Live view, from the API's step: null when Northstar isn't
// moving it and it doesn't need Paul. "Needs you" is Activity's own bucket (`segmentOf`, NS-431),
// so the Live count, the chip and Activity agree: waiting for his OK needs him too.
export function liveTone(app: ApplicationView): LiveTone | null {
  if (app.pickup || (app.status === "awaiting_approval" && isTemporaryHold(app.blocker)))
    return "waiting";
  if (app.progress?.step === "sending") return "sending";
  if (isWorking(app.progress)) return "preparing";
  if (segmentOf(app) === "needs") return "needs";
  return null;
}

// The most marks the cluster draws; the rows under it list every one.
export const MAX_MARKS = 10;

export type LiveMark = {
  application: ApplicationView;
  tone: LiveTone;
  // One of MAX_MARKS fixed places round the centre (CSS `.live-mark[data-slot]`), spread evenly.
  slot: number;
};

// Live and List both follow the last update, even when a newer job is waiting.
export function liveRows(apps: readonly ApplicationView[]) {
  return apps
    .map((application) => ({ application, tone: liveTone(application) }))
    .filter((m): m is { application: ApplicationView; tone: LiveTone } => m.tone !== null)
    .sort((a, b) => newestUpdate(a.application, b.application));
}

// Only the diagram prioritizes active work, so waiting jobs cannot crowd it out.
// A stable sort preserves recency inside each group.
export function liveMarks(apps: readonly ApplicationView[]): LiveMark[] {
  const order: Record<LiveTone, number> = { sending: 0, preparing: 0, needs: 1, waiting: 2 };
  const live = liveRows(apps)
    .sort((a, b) => order[a.tone] - order[b.tone])
    .slice(0, MAX_MARKS);
  return live.map((m, i) => {
    const slot = Math.floor((i * MAX_MARKS) / live.length);
    return { ...m, slot };
  });
}

// The centre's count: how many Northstar is moving right now (never the ones waiting for Paul).
export function workingCount(apps: readonly ApplicationView[]): number {
  return apps.filter((app) => !app.pickup && isWorking(app.progress)).length;
}

// The count read out by the live region.
export function workingWords(count: number): string {
  return count === 1 ? "application" : "applications";
}

// Announce the Needs you total alongside the active count (#574 item 13).
export function waitingLine(apps: readonly ApplicationView[]): string | null {
  const n = apps.filter((app) => liveTone(app) === "needs").length;
  return n === 0 ? null : `${n} ${n === 1 ? "needs" : "need"} you`;
}

// The company links open the same application as the list rows.
export const MARKS_LINE = "Active includes sending and preparing. Select a company for details.";

// The Queue view (NS-405 slice 3): applications that haven't gone out, in the order they'll go.
// Being prepared first, starred ones before the rest and then the freshest, as the starter takes
// them (`readPipelineWork`); then the ones waiting for Paul's OK, oldest first.
export function queueRows(apps: readonly ApplicationView[]): ApplicationView[] {
  const preparing = apps
    .filter((a) => a.status === "queued" || a.status === "package_ready")
    .map((a) => ({ a }))
    .sort(
      (x, y) =>
        Number(y.a.kept === true) - Number(x.a.kept === true) ||
        y.a.createdAt.localeCompare(x.a.createdAt) ||
        // The starter's own last key (readPipelineWork: id, newest first).
        y.a.applicationId.localeCompare(x.a.applicationId),
    )
    .map(({ a }) => a);
  const waiting = apps
    .filter((a) => a.status === "awaiting_approval")
    .map((a, at) => ({ a, at }))
    .sort((x, y) => x.a.updatedAt.localeCompare(y.a.updatedAt) || x.at - y.at)
    .map(({ a }) => a);
  return [...preparing, ...waiting];
}

// The Queue view's two parts (NS-431): In queue, in the order Northstar works on them, then every
// application that needs Paul (an answer, his OK, a stop on the job site, the newest change
// first). Each part is exactly its chip's bucket (`segmentOf`), so the
// Needs you heading's count is the chip's, and In queue's is too while nothing is being sent.
export type QueueSection = { key: "queue" | "needs"; label: string; rows: ApplicationView[] };
export function queueSections(apps: readonly ApplicationView[]): QueueSection[] {
  const rows = queueRows(apps);
  // Keep the numbered queue in processing order. Sort all requests for help
  // together, using the same tie order as before for simultaneous updates.
  const listed = new Set(rows.map((a) => a.applicationId));
  const stopped = apps.filter((a) => !listed.has(a.applicationId) && segmentOf(a) === "needs");
  return [
    { key: "queue", label: "In queue", rows: rows.filter((a) => segmentOf(a) === "queue") },
    {
      key: "needs",
      label: "Needs you",
      rows: [...rows.filter((a) => segmentOf(a) === "needs"), ...stopped].sort(newestUpdate),
    },
  ];
}

// The Queue view's list as Paul's last actions left it (NS-431): rows he removed leave at once, and
// a star he changed shows at once, until the next read from the server takes over.
export function withLocalChanges(
  apps: readonly ApplicationView[],
  gone: ReadonlySet<string>,
  stars: Readonly<Record<string, boolean>>,
): ApplicationView[] {
  return apps
    .filter((a) => !gone.has(a.applicationId))
    .map((a) =>
      Object.hasOwn(stars, a.applicationId) ? { ...a, kept: stars[a.applicationId] === true } : a,
    );
}

// What the Queue view says after an action (NS-431): a removal's words with its "Put it back", or
// Put it back's own answer in their place, so "Removed" never stands beside "Back in your queue".
export type QueueNotice =
  | { kind: "removed"; words: string; applicationId: string }
  | { kind: "back"; words: string }
  | null;

export function afterPutBack(
  gone: ReadonlySet<string>,
  notice: QueueNotice,
  words: string,
): { gone: Set<string>; notice: QueueNotice } {
  const back = notice?.kind === "removed" ? notice.applicationId : null;
  return {
    gone: new Set([...gone].filter((id) => id !== back)),
    notice: { kind: "back", words },
  };
}

export const QUEUE_INTRO =
  "Jobs Northstar will apply to, in the order it works on them. Star one to put it first, or remove it.";
export const QUEUE_EMPTY = "Nothing is in your queue right now.";
export const QUEUE_FILTERED =
  "Showing only the jobs that match your filters, so their places in line aren't shown.";
