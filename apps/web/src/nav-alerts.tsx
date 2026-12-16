"use client";
import { useEffect, useState } from "react";
import { apiFetch, isTimeout } from "./client-fetch";
import type { headerStatus } from "./nav-status";

const key = "ns.viewed-jobs";
let seen = new Set<string>();

// Only mark IDs that were actually returned by a successful Jobs page, including filtered views.
export function ViewedJobs({ ids }: { ids: string[] }) {
  useEffect(() => {
    const next = viewed();
    for (const id of ids) next.add(id);
    seen = new Set(Array.from(next).slice(-1500));
    try {
      sessionStorage.setItem(key, JSON.stringify([...seen]));
    } catch {
      /* In-memory fallback. */
    }
    window.dispatchEvent(new Event("ns:viewed"));
  }, [ids]);
  return null;
}

function viewed() {
  try {
    return new Set<string>(JSON.parse(sessionStorage.getItem(key) ?? "[]"));
  } catch {
    return seen;
  }
}

type Flags = {
  review?: number | null;
  reviewProblem?: string | null;
  status?: ReturnType<typeof headerStatus>;
  inbox: boolean | null;
  jobIds: string[] | null;
  jobCount?: number;
  alertCount?: number;
  matchedAlerts?: number;
};
export function useNavAlerts(current: string) {
  const [flags, setFlags] = useState<Flags>({
    inbox: null,
    jobIds: null,
  });
  const [checking, setChecking] = useState(false);
  const [jobs, setJobs] = useState(false);
  useEffect(() => {
    if (!current) return;
    let live = true;
    let pending = false;
    let changed = false;
    // Use the existing navigation read. Background scans can finish while
    // someone leaves Jobs or Activity open for days. Skip transient failures.
    let lastJobs: string | undefined;
    // A manual scan already refreshed Jobs. Treat the next count as a fresh
    // baseline so the same imports don't trigger a second page and list read.
    function jobsChanged() {
      lastJobs = undefined;
    }
    async function refresh() {
      if (document.hidden) return;
      if (pending) {
        changed = true;
        return;
      }
      pending = true;
      setChecking(true);
      try {
        const response = await apiFetch("/nav-status", { cache: "no-store" });
        if (!response.ok) throw new Error("Navigation unavailable");
        const next: Flags = await response.json();
        if (live && next.jobIds && (current === "/" || current === "/jobs")) {
          const jobs = JSON.stringify([
            next.jobIds,
            next.jobCount,
            next.alertCount,
            next.matchedAlerts,
          ]);
          if (lastJobs !== undefined && lastJobs !== jobs) {
            window.dispatchEvent(new Event("ns:jobs-changed"));
          }
          lastJobs = jobs;
        }
        if (live) setFlags(next);
      } catch (error) {
        if (live)
          setFlags({
            review: null,
            reviewProblem: isTimeout(error)
              ? "The review count took too long to load."
              : "Northstar couldn’t check the review count. Check your connection.",
            status: "unavailable",
            inbox: null,
            jobIds: null,
          });
      } finally {
        pending = false;
        if (live) setChecking(false);
        if (live && changed) {
          changed = false;
          void refresh();
        }
      }
    }
    void refresh();
    const timer = setInterval(refresh, 90000);
    function onVisibility() {
      // JobsFound already refreshes its page on return from an extension
      // save. Avoid a second full route request for the same change.
      if (current === "/jobs" && !document.hidden) jobsChanged();
      void refresh();
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("ns:jobs-changed", jobsChanged);
    window.addEventListener("ns:changed", refresh);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("ns:jobs-changed", jobsChanged);
      window.removeEventListener("ns:changed", refresh);
    };
  }, [current]);
  useEffect(() => {
    function check() {
      const read = viewed();
      setJobs(flags.jobIds?.some((id) => !read.has(id)) ?? false);
    }
    check();
    window.addEventListener("ns:viewed", check);
    return () => window.removeEventListener("ns:viewed", check);
  }, [flags.jobIds]);
  return {
    jobs,
    review: flags.review,
    reviewProblem: flags.reviewProblem,
    checking,
    retry: () => window.dispatchEvent(new Event("ns:changed")),
    inbox: flags.inbox,
    status: flags.status,
  };
}

export function AlertDot({ label = "Needs attention" }: { label?: string }) {
  return (
    <span className="alert-dot" title={label}>
      <span className="visually-hidden">, {label}</span>
    </span>
  );
}
