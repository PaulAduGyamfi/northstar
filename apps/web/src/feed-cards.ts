// The activity feed and an application's timeline as a few friendly cards (NS-328 slice 2, issue
// 574): grouped by day, with repeats of the same kind of event folded into one card ("Northstar
// sorted 5 emails"), and times in words ("2 hours ago", "at 3:05 PM"), never a list of timestamps.
// Plain code over the lines the API already sends; the details stay behind a tap.

export type FeedItem = {
  // The feed's own position, when the item has one (the run details need it).
  position?: string;
  occurredAt: string;
  type: string;
  line: string;
  // "Title at Company", or null.
  subject?: string | null;
};

export type FeedCard = { key: string; title: string; items: FeedItem[] };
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

// A day as people say it: Today, Yesterday, a weekday within the last week, else a date.
export function dayLabel(iso: string, now: Date, zone?: string): string {
  const when = new Date(iso);
  const key = dayKey(when, zone);
  if (key === dayKey(now, zone)) return "Today";
  if (key === dayKey(new Date(now.getTime() - DAY_MS), zone)) return "Yesterday";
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

// What several events of one kind add up to, in a short sentence. A kind not listed keeps its
// newest line and says how many more there are.
const SUMMARIES: Record<string, (n: number) => string> = {
  "job.ingested": (n) => `Northstar saved ${n} new jobs`,
  "job.scored": (n) => `Northstar checked how well ${n} jobs fit you`,
  "job.fresh_alert": (n) => `${n} new jobs fit you well`,
  "source.polled": (n) => `Northstar looked at company job pages ${n} times`,
  "mail.linked": (n) => `Northstar matched ${n} emails to your applications`,
  "mail.classified": (n) => `Northstar sorted ${n} emails`,
  "resume.tailored": (n) => `Northstar fitted your resume to ${n} jobs`,
  "approval.requested": (n) => `${n} things were sent to you for your OK`,
  "approval.decided": (n) => `You made ${n} choices in To approve`,
};

export function cardTitle(items: FeedItem[]): string {
  const first = items[0];
  if (!first) return "";
  if (items.length === 1) return first.line;
  const summary = SUMMARIES[first.type];
  if (summary) return summary(items.length);
  const more = items.length - 1;
  return `${first.line}, and ${more} more like it`;
}

// The items in the order shown (newest first for the feed, oldest first for a timeline), grouped
// by day, with neighbors of the same kind on the same day folded into one card.
export function feedDays(items: FeedItem[], now: Date, zone?: string): FeedDay[] {
  const days: FeedDay[] = [];
  items.forEach((item, i) => {
    const label = dayLabel(item.occurredAt, now, zone);
    let day = days.at(-1);
    if (day?.label !== label) {
      day = { key: `${label}-${i}`, label, cards: [] };
      days.push(day);
    }
    const card = day.cards.at(-1);
    if (card && card.items[0]?.type === item.type) card.items.push(item);
    else
      day.cards.push({ key: item.position ?? `${item.occurredAt}-${i}`, title: "", items: [item] });
  });
  for (const day of days) for (const card of day.cards) card.title = cardTitle(card.items);
  return days;
}
