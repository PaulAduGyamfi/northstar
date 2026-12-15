"use client";
import { useEffect, useState } from "react";
import { apiFetch } from "./client-fetch";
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
  status?: ReturnType<typeof headerStatus>;
  inbox: boolean | null;
  jobIds: string[] | null;
};
export function useNavAlerts(current: string) {
  const [flags, setFlags] = useState<Flags>({
    inbox: null,
    jobIds: null,
  });
  const [jobs, setJobs] = useState(false);
  useEffect(() => {
    if (!current) return;
    let live = true;
    let pending = false;
    let changed = false;
    async function refresh() {
      if (document.hidden) return;
      if (pending) {
        changed = true;
        return;
      }
      pending = true;
      try {
        const response = await apiFetch("/nav-status", { cache: "no-store" });
        if (!response.ok) throw new Error("Navigation unavailable");
        const next: Flags = await response.json();
        if (live) setFlags(next);
      } catch {
        if (live) setFlags({ review: null, status: "unavailable", inbox: null, jobIds: null });
      } finally {
        pending = false;
        if (live && changed) {
          changed = false;
          void refresh();
        }
      }
    }
    void refresh();
    const timer = setInterval(refresh, 90000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("ns:changed", refresh);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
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
