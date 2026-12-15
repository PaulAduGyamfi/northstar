"use client";

import { ChevronDown, ExternalLink } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { apiFetch } from "../../src/client-fetch";
import { safeHref } from "../../src/handoffs";
import { type JobsView, jobPage } from "../../src/jobs";

export const AlertPage = z.object({
  state: z.enum(["connected", "connect", "reconnect", "setup", "reads_paused", "feeds_paused"]),
  more: z.boolean(),
  jobs: z.array(
    z.object({
      title: z.string(),
      company: z.string(),
      location: z.string(),
      seen: z.iso.datetime(),
      postingId: z.string().regex(/^[1-9]\d{0,19}$/),
      jobId: z.uuid().nullable(),
      closed: z.boolean(),
    }),
  ),
});
type Page = z.infer<typeof AlertPage>;

const stateHelp = {
  setup: "Set up Google access to read new job alerts.",
  connect: "Connect Gmail to read new job alerts.",
  reconnect: "Reconnect Gmail to resume reading job alerts.",
  reads_paused: "Gmail checks are paused.",
  feeds_paused: "Job feeds are paused.",
};

export function AlertListings({
  data,
  page,
  change,
}: {
  data: Page;
  page: number;
  change: (page: number) => void;
}) {
  const paused = data.state === "reads_paused" || data.state === "feeds_paused";
  return (
    <>
      {data.state !== "connected" ? (
        <p>
          {stateHelp[data.state]}{" "}
          <Link href={paused ? "/health#pause-or-resume" : "/settings/google"}>
            {paused ? "Pause or resume" : "Google settings"}
          </Link>
        </p>
      ) : null}
      {data.jobs.length ? (
        <>
          <p className="muted">
            Across all roles, newest alerts first. Dates show when the email arrived. Northstar
            needs a match on the employer’s site to score a job or start a draft.
          </p>
          <ul className="job-list">
            {data.jobs.map((job) => (
              <li key={job.postingId} className="border-t border-hairline py-3 wrap-anywhere">
                <strong>{job.title}</strong>
                <div>
                  {job.company} · {job.location}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-3 text-sub">
                  <span className="muted">
                    Alert received{" "}
                    <time dateTime={job.seen}>
                      {new Date(job.seen).toLocaleDateString(undefined, {
                        month: "short",
                        day: "numeric",
                      })}
                    </time>
                  </span>
                  {job.closed ? (
                    <span>Posting closed</span>
                  ) : job.jobId ? (
                    <Link
                      className="inline-flex min-h-(--tap) items-center"
                      href={jobPage(job.jobId)}
                    >
                      View employer match
                    </Link>
                  ) : (
                    <a
                      className="inline-flex min-h-(--tap) items-center gap-1"
                      target="_blank"
                      rel="noopener noreferrer"
                      href={
                        safeHref(`https://www.linkedin.com/jobs/view/${job.postingId}/`) ??
                        undefined
                      }
                    >
                      View on LinkedIn <ExternalLink size={14} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>
          {page > 1
            ? "No more alerts."
            : "No listings found in LinkedIn job alerts from the past 30 days."}{" "}
          {data.state === "connected" && page === 1 ? (
            <Link href="/health">Check Gmail and system status</Link>
          ) : null}
        </p>
      )}
      {page > 1 || data.more ? (
        <nav
          aria-label="LinkedIn alert pages"
          className="flex flex-wrap items-center justify-between gap-2"
        >
          <button type="button" disabled={page <= 1} onClick={() => change(page - 1)}>
            Previous
          </button>
          <span>Page {page}</span>
          <button type="button" disabled={!data.more} onClick={() => change(page + 1)}>
            Next
          </button>
        </nav>
      ) : null}
    </>
  );
}

export function LinkedInAlerts({ coverage }: { coverage: JobsView["linkedin"] }) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Page | null | "error">(null);
  const summary = useRef<HTMLElement>(null);
  useEffect(() => {
    const update = () => setData(null);
    window.addEventListener("ns:jobs-changed", update);
    return () => window.removeEventListener("ns:jobs-changed", update);
  }, []);
  useEffect(() => {
    if (!open || data !== null) return;
    let current = true;
    async function load() {
      try {
        const res = await apiFetch(`/api/jobs/linkedin?page=${page}`, { cache: "no-store" });
        if (!res.ok) throw new Error("ReadFailed");
        const result = AlertPage.parse(await res.json());
        if (current) setData(result);
      } catch {
        if (current) setData("error");
      }
    }
    void load();
    return () => {
      current = false;
    };
  }, [open, page, data]);
  return (
    <details
      className="job-intake"
      onToggle={(e) => {
        setOpen(e.currentTarget.open);
        if (!e.currentTarget.open) {
          setData(null);
          setPage(1);
        }
      }}
    >
      <summary ref={summary}>
        LinkedIn alerts ·{" "}
        {coverage
          ? `${coverage.unique} ${coverage.unique === 1 ? "listing" : "listings"} in 30 days`
          : "Check imports"}
        <ChevronDown size={16} className="job-fit-chevron" aria-hidden="true" />
      </summary>
      {coverage ? (
        <p>
          {coverage.messages} {coverage.messages === 1 ? "email" : "emails"} · {coverage.duplicates}{" "}
          {coverage.duplicates === 1 ? "repeat" : "repeats"} skipped · {coverage.matched} open
          employer {coverage.matched === 1 ? "match" : "matches"} · {coverage.strong} strong
        </p>
      ) : null}
      {open &&
        (data === "error" ? (
          <p role="alert">
            Couldn’t load LinkedIn jobs.{" "}
            <button
              type="button"
              onClick={() => {
                setData(null);
              }}
            >
              Try again
            </button>
          </p>
        ) : data === null ? (
          <p role="status">Loading LinkedIn jobs…</p>
        ) : (
          <AlertListings
            data={data}
            page={page}
            change={(next) => {
              setData(null);
              setPage(next);
              summary.current?.focus();
              summary.current?.scrollIntoView({ block: "center" });
            }}
          />
        ))}
    </details>
  );
}
