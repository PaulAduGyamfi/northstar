"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../src/client-fetch";
import { kindIcon } from "../src/dashboard";
import { type FeedItem, feedDays, whenWords } from "../src/feed-cards";
import { Icon } from "../src/icons";
import { JobGrade } from "../src/job-grade";
import { FeedBody, type FeedLine, feedSubject, mergeFeed } from "../src/system";
import { RunDetails } from "./run-details";

// The activity feed (OBS-002): the lines the page was rendered with, then what's new every 3 s
// (GET /feed?after=), which keeps new items within the requirement's 5 s. A failed poll keeps the
// lines shown and tries again on the next tick. Since NS-328 slice 2 it reads as a few cards per
// day, repeats folded together and times in words, never a list of timestamps.
const POLL_MS = 3_000;
const MAX_LINES = 50;

// `readable`: whether the page could read the feed. While it couldn't, the empty line isn't shown:
// "Nothing has happened yet" under "can't be read" says two things at once (#574's walkthrough).
export function LiveFeed({
  initial,
  readable = true,
}: {
  initial: FeedLine[];
  readable?: boolean;
}) {
  const [lines, setLines] = useState(initial);
  // The browser's own clock, set once it runs: day headings and "2 minutes ago" are worked out
  // there only, so the server (maybe in another time zone) and the browser never disagree. It
  // moves on with every tick, not only when something new arrives.
  const [now, setNow] = useState<Date | null>(null);
  // How many new things the last poll brought, said once to screen readers.
  const [arrived, setArrived] = useState(0);
  // Whether an answer has been read, from the page or a later tick.
  const [known, setKnown] = useState(readable);

  useEffect(() => {
    setNow(new Date());
    let newest = initial[0]?.position ?? "0";
    let stopped = false;
    const tick = async () => {
      // Nothing to show while the tab is hidden; the next visible tick catches up.
      if (stopped || document.hidden) return;
      setNow(new Date());
      try {
        const res = await apiFetch(`/api/feed?after=${newest}`, { cache: "no-store" });
        // Signed out or expired: stop asking until the page is loaded again.
        if (res.status === 401) {
          stopped = true;
          clearInterval(timer);
          return;
        }
        if (!res.ok || stopped) return;
        const body = FeedBody.safeParse(await res.json());
        if (!body.success) return;
        setKnown(true);
        if (body.data.items.length === 0) return;
        newest = body.data.items.at(-1)?.position ?? newest;
        setLines((shown) => mergeFeed(shown, body.data.items, MAX_LINES));
        setArrived(body.data.items.length);
      } catch {
        // The API is briefly unreachable: keep what's shown, try again next tick.
      }
    };
    const timer = setInterval(() => void tick(), POLL_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [initial]);

  if (lines.length === 0) return known ? <p className="muted">Nothing has happened yet.</p> : null;
  const items: FeedItem[] = lines.map((l) => ({
    position: l.position,
    occurredAt: l.occurredAt,
    type: l.type,
    actor: l.actor,
    line: l.line,
    // The job's name as plain text beside the line, never inside it (NS-189).
    subject: feedSubject(l),
    fit: l.fit,
    jobKey: l.jobKey ?? null,
  }));
  // Until the browser's clock is known: the lines alone, newest first, with no day or time words.
  if (now === null) {
    return (
      <ul className="feed">
        {items.map((item) => (
          <li key={item.position}>
            <p className="feed-title">{item.line}</p>
            {item.subject || item.jobKey ? (
              <p className="muted feed-when">
                <FeedSubject item={item} />
              </p>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div>
      {/* Only what arrived is announced; the times that change every minute are not. */}
      <p role="status" className="visually-hidden">
        {arrived === 0
          ? ""
          : arrived === 1
            ? "1 new thing happened"
            : `${arrived} new things happened`}
      </p>
      {feedDays(items, now, undefined, { byJob: true }).map((day) => (
        <section key={day.key} className="feed-day">
          <h3>{day.label}</h3>
          {/* A timeline (NS-340): a picture per kind of thing, joined by a line. */}
          <ul className="feed timeline">
            {day.cards.map((card) => (
              <li key={card.key} className="tl-item">
                <span className="tl-icon" aria-hidden="true">
                  <Icon name={kindIcon(card.items[0]?.type ?? "", card.group)} />
                </span>
                <div className="tl-body">
                  {foldsBehindTap(card) ? (
                    // One job's day or Paul's settings: what it adds up to,
                    // with each step behind a tap (NS-318 slice 2a). A card of one line shows
                    // that line itself: a tap to see the same thing again said little (#574
                    // item 23).
                    <>
                      <p className="feed-title">
                        {card.title}{" "}
                        {card.group === "job" && (
                          <JobGrade
                            score={card.items[0]?.fit?.score}
                            band={card.items[0]?.fit?.band}
                          />
                        )}
                      </p>
                      <p className="muted feed-when">
                        <time dateTime={card.items[0]?.occurredAt}>
                          {card.items[0] ? whenWords(card.items[0].occurredAt, now) : null}
                        </time>
                      </p>
                      <details>
                        <summary>{showAllLabel(card.group, card.items.length)}</summary>
                        <ul className="feed">
                          {card.items.map((item) => (
                            <li key={item.position}>
                              <FeedEntry item={item} now={now} />
                            </li>
                          ))}
                        </ul>
                      </details>
                    </>
                  ) : card.items.length === 1 && card.items[0] ? (
                    <FeedEntry item={card.items[0]} now={now} />
                  ) : (
                    <>
                      <p className="feed-title">{card.title}</p>
                      <details>
                        <summary>Show all {card.items.length}</summary>
                        <ul className="feed">
                          {card.items.map((item) => (
                            <li key={item.position}>
                              <FeedEntry item={item} now={now} />
                            </li>
                          ))}
                        </ul>
                      </details>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// Whether a card keeps its lines behind a tap: a gathered card (a job's day, Paul's settings)
// of two or more lines. A card of one shows that line itself (#574 item 23).
export function foldsBehindTap<C extends { group?: unknown; items: readonly unknown[] }>(
  card: C,
): card is C & { group: NonNullable<C["group"]> } {
  return card.group !== undefined && card.items.length > 1;
}

// The tap that opens a gathered card: a job's steps or Paul's changes.
const NOUNS = { job: ["step", "steps"], settings: ["change", "changes"] };
export function showAllLabel(group: keyof typeof NOUNS, n: number): string {
  const [one, many] = NOUNS[group];
  return n === 1 ? `Show the ${one}` : `Show all ${n} ${many}`;
}

function FeedSubject({ item }: { item: FeedItem }) {
  return (
    <>
      {item.subject} <JobGrade score={item.fit?.score} band={item.fit?.band} />
    </>
  );
}

// One thing that happened: what, which job, when in words, and its details on request.
function FeedEntry({ item, now }: { item: FeedItem; now: Date }) {
  return (
    <>
      <p className="feed-title">{item.line}</p>
      <p className="muted feed-when">
        {item.subject || item.jobKey ? (
          <>
            <FeedSubject item={item} /> ·{" "}
          </>
        ) : null}
        <time dateTime={item.occurredAt}>{whenWords(item.occurredAt, now)}</time>
      </p>
      {/* The steps behind the line, on request (NS-154). */}
      {item.position ? <RunDetails position={item.position} /> : null}
    </>
  );
}
