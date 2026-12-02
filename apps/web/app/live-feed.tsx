"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../src/client-fetch";
import { type FeedItem, feedDays, whenWords } from "../src/feed-cards";
import { FeedBody, type FeedLine, feedSubject, mergeFeed } from "../src/system";
import { RunDetails } from "./run-details";

// The activity feed (OBS-002): the lines the page was rendered with, then what's new every 3 s
// (GET /feed?after=), which keeps new items within the requirement's 5 s. A failed poll keeps the
// lines shown and tries again on the next tick. Since NS-328 slice 2 it reads as a few cards per
// day, repeats folded together and times in words, never a list of timestamps.
const POLL_MS = 3_000;
const MAX_LINES = 50;

export function LiveFeed({ initial }: { initial: FeedLine[] }) {
  const [lines, setLines] = useState(initial);
  // "2 minutes ago" moves on with every tick, not only when something new arrives.
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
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
        if (!body.success || body.data.items.length === 0) return;
        newest = body.data.items.at(-1)?.position ?? newest;
        setLines((shown) => mergeFeed(shown, body.data.items, MAX_LINES));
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

  if (lines.length === 0) return <p className="muted">Nothing has happened yet.</p>;
  const items: FeedItem[] = lines.map((l) => ({
    position: l.position,
    occurredAt: l.occurredAt,
    type: l.type,
    line: l.line,
    // The job's name as plain text beside the line, never inside it (NS-189).
    subject: feedSubject(l),
  }));
  return (
    <div aria-live="polite">
      {feedDays(items, now).map((day) => (
        <section key={day.key} className="feed-day">
          <h3>{day.label}</h3>
          <ul className="feed">
            {day.cards.map((card) => (
              <li key={card.key} className="feed-card">
                {card.items.length === 1 && card.items[0] ? (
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
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

// One thing that happened: what, which job, when in words, and its details on request.
function FeedEntry({ item, now }: { item: FeedItem; now: Date }) {
  return (
    <>
      <p className="feed-title">{item.line}</p>
      <p className="muted feed-when">
        {item.subject ? `${item.subject} · ` : null}
        {/* Server and browser clocks differ by a moment: the words may too. */}
        <time dateTime={item.occurredAt} suppressHydrationWarning>
          {whenWords(item.occurredAt, now)}
        </time>
      </p>
      {/* The steps behind the line, on request (NS-154). */}
      {item.position ? <RunDetails position={item.position} /> : null}
    </>
  );
}
