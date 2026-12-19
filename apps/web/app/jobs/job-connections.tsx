"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { type RefObject, useEffect, useState } from "react";
import { apiFetch } from "../../src/client-fetch";
import { jobPage } from "../../src/jobs";
import { type Person, personInitials, personName, WarmPaths } from "../../src/network";
import styles from "./job-connections.module.css";

const shortName = (person: Person) => person.firstName.trim() || person.lastName.trim();

function summary({ people, total }: WarmPaths) {
  const [first, second] = people;
  if (!first || !total) return null;
  if (!second || total === 1) return `You know ${personName(first)}`;
  const sameName = shortName(first) === shortName(second);
  const name = sameName ? personName : shortName;
  if (total === 2) return `You know ${name(first)} and ${name(second)}`;
  const others = total - 2;
  return `You know ${name(first)}, ${name(second)} and ${others} ${others === 1 ? "other" : "others"}`;
}

export function ConnectionLink({ jobId, view }: { jobId: string; view: WarmPaths }) {
  const label = summary(view);
  if (!label) return null;
  return (
    <Link className={styles.link} href={`${jobPage(jobId)}#warm-referral`} prefetch={false}>
      <span className={styles.stack} aria-hidden="true">
        {view.people.slice(0, 3).map((person) => (
          <span key={person.id}>{personInitials(person)}</span>
        ))}
      </span>
      <span>{label}</span>
      <ChevronRight size={15} aria-hidden="true" />
    </Link>
  );
}

// Read only rows near the viewport. The job detail page uses the same signed-in match.
export function JobConnections({
  jobId,
  row,
}: {
  jobId: string;
  row: RefObject<HTMLLIElement | null>;
}) {
  const [view, setView] = useState<WarmPaths | null>(null);
  useEffect(() => {
    const item = row.current;
    if (!item) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      try {
        const res = await apiFetch(`/api/network/job?id=${encodeURIComponent(jobId)}`, {
          signal,
          cache: "no-store",
        });
        const result = res.ok ? WarmPaths.safeParse(await res.json()) : null;
        if (!signal.aborted && result?.success) setView(result.data);
      } catch {
        // A missing referral suggestion should never interrupt the jobs list.
      }
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          observer.disconnect();
          void read();
        }
      },
      { rootMargin: "240px" },
    );
    observer.observe(item);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [jobId, row]);
  return view && <ConnectionLink jobId={jobId} view={view} />;
}
