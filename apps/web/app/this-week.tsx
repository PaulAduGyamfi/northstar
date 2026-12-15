"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { dayChip } from "../src/dashboard";
import { type InterviewItem, interviewRow } from "../src/interviews";
import { JobGrade } from "../src/job-grade";
import { scheduleDay } from "../src/today";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

// This week's interviews on Today (NS-328 slice 4d), as schedule rows: the day, the time and what
// it is. Worked out in the browser only (its own clock and time zone), so nothing differs from
// the server's render. Dismissed ones are left out; a waiting one says it isn't verified.
export function ThisWeek({ items }: { items: InterviewItem[] }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  if (now === null) return null;
  const soon = items
    .filter((i) => i.decision !== "dismissed")
    .filter((i) => {
      const start = new Date(i.start).getTime();
      return start >= now.getTime() && start - now.getTime() < WEEK_MS;
    })
    .sort((a, b) => a.start.localeCompare(b.start));
  if (soon.length === 0)
    return (
      <p className="muted">
        None found for the next 7 days. Interviews show up here once Northstar finds them on your
        calendar.
      </p>
    );
  return (
    <ul className="schedule">
      {soon.map((item) => {
        const row = interviewRow(item);
        const time = new Date(item.start).toLocaleTimeString("en-US", {
          hour: "numeric",
          minute: "2-digit",
        });
        const chip = dayChip(item.start);
        return (
          <li key={item.detectionId} data-waiting={item.decision === null ? "yes" : "no"}>
            {/* The day as a calendar chip (NS-340); the words beside it say the same. */}
            <span className="date-chip" aria-hidden="true">
              <span className="date-chip-day">{chip.day}</span>
              <span className="date-chip-weekday">{chip.weekday}</span>
            </span>
            <span className="schedule-when">
              <strong>{scheduleDay(item.start, now)}</strong>
              <span className="muted">{time}</span>
            </span>
            <span className="schedule-what">
              {row.what} <JobGrade score={item.fit?.score} band={item.fit?.band} />
              {item.decision === null ? (
                <Link href="/interviews" className="status-label status-word">
                  Not verified yet
                </Link>
              ) : null}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
