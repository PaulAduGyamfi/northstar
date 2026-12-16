"use client";

import { ChevronDown, History } from "lucide-react";
import { useEffect, useState } from "react";
import { feedDays } from "./feed-cards";
import { type ApplicationView, type TimelineView, timelineItems } from "./pipeline";

// An email may help check a press, but only the user can judge a shared sender.
export function RelatedEmail({ app }: { app: ApplicationView }) {
  if (app.status !== "needs_human" || !app.stop?.pressed || !app.stop.relatedThreadId) return null;
  return (
    <p className="m-0 text-sub text-ink">
      A message came in for this application after Northstar pressed send.{" "}
      <a
        className="link-arrow"
        href={`https://mail.google.com/mail/u/0/#all/${app.stop.relatedThreadId}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        Check for a receipt in Gmail
      </a>
    </p>
  );
}

// Use the same chronology, duplicate suppression and grouping in both views. Keep
// recorded times precise even when a number of steps took less than a minute.
export function ApplicationHistory({ items, now }: { items: TimelineView[]; now: number }) {
  const [zone, setZone] = useState("UTC");
  useEffect(() => {
    setZone(Intl.DateTimeFormat().resolvedOptions().timeZone);
  }, []);
  const events = timelineItems(items).map((item, i) => ({ ...item, position: String(i) }));
  const days = feedDays(events, new Date(now), zone);
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
  });
  function stamp(at: string) {
    return <time dateTime={at}>{clock.format(new Date(at))}</time>;
  }
  return (
    <details className="application-history">
      <summary>
        <History size={18} aria-hidden="true" /> What happened
        <span>
          {events.length} {events.length === 1 ? "event" : "events"}
        </span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      {days.length === 0 ? <p className="muted">Nothing has happened to it yet.</p> : null}
      {days.map((day) => (
        <section key={day.key}>
          <h3>{day.label}</h3>
          <ol>
            {day.cards.map((card) => (
              <li key={card.key}>
                {card.items[0] && stamp(card.items[0].occurredAt)}
                {card.items.length === 1 ? (
                  <span>{card.title}</span>
                ) : (
                  <details>
                    <summary>
                      {card.title} · Show all {card.items.length}
                    </summary>
                    <ol>
                      {card.items.map((item) => (
                        <li key={item.position}>
                          {stamp(item.occurredAt)}
                          <span>{item.line}</span>
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
              </li>
            ))}
          </ol>
        </section>
      ))}
    </details>
  );
}
