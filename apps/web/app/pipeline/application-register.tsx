"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { APPLICATION_LANES, applicationLane } from "../../src/activity";
import { Icon } from "../../src/icons";
import { type ApplicationView, cardTitle, changedAgo, STATUS_WORDS } from "../../src/pipeline";
import { cardStep } from "../../src/progress";

const VIEWS = [{ key: "all", label: "All" }, ...APPLICATION_LANES] as const;

export function ApplicationRegister({
  items,
  now,
  initialLane,
}: {
  items: ApplicationView[];
  now: number;
  initialLane: string | undefined;
}) {
  const [lane, setLane] = useState(VIEWS.find((view) => view.key === initialLane)?.key ?? "all");
  const [query, setQuery] = useState("");
  // Empty-state buttons disappear after a reset; return focus to a persistent control.
  const searchRef = useRef<HTMLInputElement>(null);
  const allRef = useRef<HTMLButtonElement>(null);
  const words = query.trim().toLowerCase();
  const results = items.filter(
    (item) =>
      !words || [item.company, item.jobTitle].some((part) => part?.toLowerCase().includes(words)),
  );
  const shown = lane === "all" ? results : results.filter((item) => applicationLane(item) === lane);
  return (
    <section className="application-register" aria-label="Application history">
      <div className="register-tools">
        <label className="register-search">
          <span className="visually-hidden">Search company or role</span>
          <Icon name="search" />
          <input
            ref={searchRef}
            type="search"
            placeholder="Search company or role"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <fieldset className="register-tabs">
          <legend className="visually-hidden">Application status</legend>
          {VIEWS.map((view) => (
            <button
              key={view.key}
              ref={view.key === "all" ? allRef : undefined}
              type="button"
              aria-pressed={lane === view.key}
              onClick={() => setLane(view.key)}
            >
              {view.label}
              <span>
                {view.key === "all"
                  ? results.length
                  : results.filter((item) => applicationLane(item) === view.key).length}
              </span>
            </button>
          ))}
        </fieldset>
      </div>
      <p className="visually-hidden" role="status">
        {shown.length} applications shown
      </p>
      {shown.length === 0 ? (
        <div className="register-empty">
          <span className="register-empty-icon">
            <Icon name="inbox" />
          </span>
          <h2>{words ? "No matching applications" : "No applications in this view"}</h2>
          {words ? (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
            >
              Clear search
            </button>
          ) : (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setLane("all");
                allRef.current?.focus();
              }}
            >
              See all applications
            </button>
          )}
        </div>
      ) : (
        <ul className="register-rows grouped-list">
          {shown.map((item) => (
            <li key={item.applicationId}>
              <Link
                href={`/pipeline/${encodeURIComponent(item.applicationId)}`}
                className="register-row"
              >
                <span className="register-monogram" aria-hidden="true">
                  {(item.company ?? item.jobTitle ?? "–").slice(0, 1).toUpperCase()}
                </span>
                <span className="register-job">
                  <strong>{item.company ?? cardTitle(item)}</strong>
                  {item.company && item.jobTitle ? <span>{item.jobTitle}</span> : null}
                  {cardStep(item.progress) ? <span>{cardStep(item.progress)}</span> : null}
                </span>
                <span className="register-status" data-lane={applicationLane(item)}>
                  <strong>
                    {item.progress?.step === "needs_you" && applicationLane(item) === "attention"
                      ? "Needs you"
                      : STATUS_WORDS[item.status]}
                  </strong>
                  <time dateTime={item.updatedAt}>
                    <span className="visually-hidden">Changed </span>
                    {changedAgo(item.updatedAt, now).replace(/^changed /, "")}
                  </time>
                </span>
                <Icon name="chevron" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
