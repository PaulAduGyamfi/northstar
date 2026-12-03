import { foldTitle, jobCardTitle, ROUTINE_TYPES, SETTINGS_TYPES } from "./feed-progress";

// The activity feed and an application's timeline as a few friendly cards (NS-328 slice 2, issue
// 574): grouped by day, with repeats of the same kind of event folded into one card ("Northstar
// sorted 5 emails"), and times in words ("2 hours ago", "at 3:05 PM"), never a list of timestamps.
// Plain code over the lines the API already sends; the details stay behind a tap.

export type FeedItem = {
  // The feed's own position, when the item has one (the run details need it).
  position?: string;
  occurredAt: string;
  type: string;
  // Who did it (user, system, a gateway, a policy…): only the same actor's events fold together.
  actor?: string;
  line: string;
  // "Title at Company", or null.
  subject?: string | null;
  // The job the line is about, as the API's key (NS-318 slice 2a): never shown, only gathered on.
  jobKey?: string | null;
};

// `group` marks a card that gathers the day's lines by what they are about rather than as
// neighbors (NS-318 slice 2a): one job's lines, Paul's settings, or Northstar's routine checks.
export type FeedCard = {
  key: string;
  title: string;
  items: FeedItem[];
  group?: "job" | "settings" | "routine";
};
export type FeedDay = { key: string; label: string; cards: FeedCard[] };

const DAY_MS = 86_400_000;

// The calendar day of a moment in the reader's own time zone, as a sortable key.
const dayKey = (d: Date, zone?: string): string =>
  d.toLocaleDateString("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });

// Yesterday's date key by the calendar, not "now less 24 hours", which a 23-hour daylight-saving
// day would push two days back.
function yesterdayKey(now: Date, zone?: string): string {
  const [y, m, d] = dayKey(now, zone).split("-").map(Number);
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) - 1, 12)).toISOString().slice(0, 10);
}

// A day as people say it: Today, Yesterday, a weekday within the last week, else a date.
export function dayLabel(iso: string, now: Date, zone?: string): string {
  const when = new Date(iso);
  const key = dayKey(when, zone);
  if (key === dayKey(now, zone)) return "Today";
  if (key === yesterdayKey(now, zone)) return "Yesterday";
  if (now.getTime() - when.getTime() < 6 * DAY_MS) {
    return when.toLocaleDateString("en-US", { timeZone: zone, weekday: "long" });
  }
  const sameYear =
    when.toLocaleDateString("en-US", { timeZone: zone, year: "numeric" }) ===
    now.toLocaleDateString("en-US", { timeZone: zone, year: "numeric" });
  return when.toLocaleDateString("en-US", {
    timeZone: zone,
    month: "short",
    day: "numeric",
    year: sameYear ? undefined : "numeric",
  });
}

// When, in words: "just now", "5 minutes ago" and "2 hours ago" today; "at 3:05 PM" on another day.
export function whenWords(iso: string, now: Date, zone?: string): string {
  const when = new Date(iso);
  const minutes = Math.floor((now.getTime() - when.getTime()) / 60_000);
  const today = dayKey(when, zone) === dayKey(now, zone);
  if (today && minutes < 1) return "just now";
  if (today && minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  if (today && minutes < 24 * 60) {
    const hours = Math.floor(minutes / 60);
    return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  }
  return `at ${when.toLocaleTimeString("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" })}`;
}

// When, in words, for a list with no day headings (NS-328 review): "2 hours ago" today, else the day
// too ("Yesterday at 3:05 PM", "Nov 20 at 3:05 PM"), so an old item never reads as today's.
export function whenFull(iso: string, now: Date, zone?: string): string {
  if (Number.isNaN(new Date(iso).getTime())) return "at a time Northstar can't read";
  const words = whenWords(iso, now, zone);
  return words.startsWith("at ") ? `${dayLabel(iso, now, zone)} ${words}` : words;
}

// What several events of one kind add up to, in a sentence that is true of every line of that kind
// (NS-328 review). Only these kinds fold lines that differ; any other kind folds only lines that
// read exactly the same, so a reveal, an auto-approval or a failed read never hides inside a sum.
// Jobs are counted once each, by their name, since a job can be scored or tailored again.
const jobCount = (items: FeedItem[]) => new Set(items.map((i, n) => i.subject ?? `#${n}`)).size;
const jobs = (items: FeedItem[]) => {
  const n = jobCount(items);
  return n === 1 ? "1 job" : `${n} jobs`;
};
const SUMMARIES: Record<string, (items: FeedItem[]) => string> = {
  "job.ingested": (items) => `Northstar saved ${items.length} new jobs`,
  "job.scored": (items) => `Northstar checked how well ${jobs(items)} fit you`,
  "job.fresh_alert": (items) =>
    `${jobCount(items) === 1 ? "1 new job fits" : `${jobCount(items)} new jobs fit`} you well`,
  "mail.linked": (items) => `Northstar matched ${items.length} emails to your applications`,
  "mail.classified": (items) => `Northstar sorted ${items.length} emails`,
  "resume.tailored": (items) => `Northstar fitted your resume to ${jobs(items)}`,
};

// Whether an item joins the card before it: the same kind by the same actor, and either a kind with
// a true sum or the very same words.
const foldsInto = (card: FeedCard, item: FeedItem) => {
  const first = card.items[0];
  return (
    first !== undefined &&
    first.type === item.type &&
    first.actor === item.actor &&
    (item.type in SUMMARIES || first.line === item.line)
  );
};

export function cardTitle(items: FeedItem[]): string {
  const first = items[0];
  if (!first) return "";
  if (items.length === 1) return first.line;
  const summary = SUMMARIES[first.type];
  if (summary) return summary(items);
  // The same words every time (foldsInto), so "like it" is true.
  return `${first.line}, and ${items.length - 1} more like it`;
}

// Which day-wide card an item joins in the activity feed (NS-318 slice 2a): its job's, the
// settings card or the routine card; null for a line that stands on its own or folds with its
// neighbors as before.
function groupOf(item: FeedItem): { group: NonNullable<FeedCard["group"]>; key: string } | null {
  if (item.jobKey) return { group: "job", key: `job:${item.jobKey}` };
  if (SETTINGS_TYPES.has(item.type)) return { group: "settings", key: "settings" };
  if (ROUTINE_TYPES.has(item.type)) return { group: "routine", key: "routine" };
  return null;
}

// The items in the order shown (newest first for the feed, oldest first for a timeline), grouped
// by day, with neighbors of the same kind on the same day folded into one card. With `byJob`
// (Today's feed, NS-318 slice 2a) a day's lines about one job also gather into one card, where the
// first of them is, headed by where that application stands; so do Paul's settings and Northstar's
// routine checks.
export function feedDays(
  items: FeedItem[],
  now: Date,
  zone?: string,
  options: { byJob?: boolean } = {},
): FeedDay[] {
  const days: FeedDay[] = [];
  items.forEach((item, i) => {
    const label = dayLabel(item.occurredAt, now, zone);
    let day = days.at(-1);
    if (day?.label !== label) {
      // Keyed by its date, so a new item elsewhere never remounts it (and closes what is open).
      day = { key: dayKey(new Date(item.occurredAt), zone), label, cards: [] };
      days.push(day);
    }
    const grouped = options.byJob ? groupOf(item) : null;
    if (grouped) {
      // Keyed by the day and what it gathers, so it stays mounted as new lines join it.
      const key = `${day.key}:${grouped.key}`;
      const existing = day.cards.find((c) => c.key === key);
      if (existing) existing.items.push(item);
      else day.cards.push({ key, title: "", items: [item], group: grouped.group });
      return;
    }
    const card = day.cards.at(-1);
    if (card && card.group === undefined && foldsInto(card, item)) card.items.push(item);
    else
      day.cards.push({ key: item.position ?? `${item.occurredAt}-${i}`, title: "", items: [item] });
  });
  for (const day of days) {
    for (const card of day.cards) {
      if (card.group === "job") {
        card.title = jobCardTitle(card.items);
        continue;
      }
      if (card.group === "settings" || card.group === "routine") {
        card.title = foldTitle(card.group, card.items);
        continue;
      }
      card.title = cardTitle(card.items);
      // Keyed by its last item in the order given (the oldest in the feed), which stays the same
      // while newer ones join it at the top.
      const last = card.items.at(-1);
      card.key = last?.position ?? card.key;
    }
  }
  return days;
}
