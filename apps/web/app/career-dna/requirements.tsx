"use client";

import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { JobBar } from "../../src/dna-requirements";
import { JobGrade } from "../../src/job-grade";
import { jobPage } from "../../src/jobs";
import { watchMotion } from "../../src/motion-visibility";
import { Monogram } from "../../src/ui";
import styles from "./requirements.module.css";

export function Requirements({ bars }: { bars: JobBar[] }) {
  const slider = useRef<HTMLInputElement>(null);
  const frame = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );
  const max = useMemo(() => Math.max(...bars.map((b) => Math.max(b.matched, b.missing))), [bars]);
  const [index, setIndex] = useState(0);
  const selected = Math.min(index, bars.length - 1);
  const job = bars[selected];
  if (!job)
    return (
      <p className="muted">
        This chart will appear once we can check your work against job requirements.
      </p>
    );
  const step = 720 / bars.length;
  const barWidth = Math.min(18, step * 0.63);
  // A native slider places its first and last stops at the edges. Touch and mouse
  // need a full, equal-width target around the centre of each bar instead.
  function selectAt(plot: SVGSVGElement, x: number) {
    const { left, width } = plot.getBoundingClientRect();
    if (!width) return;
    const slot = Math.floor(((x - left) * bars.length) / width);
    const next = Math.max(0, Math.min(bars.length - 1, slot));
    if (selected !== next) setIndex(next);
  }
  const summary = `${job.matched} matched · ${job.missing} missing`;
  const title = job.title || "Job opening";
  const company = job.company || "Unknown company";
  // Every bar uses the same scale on both sides of zero. The range gives dense plots
  // a single keyboard stop, while the two arrow buttons work without a drag.
  return (
    <div>
      <div className={styles.legend}>
        <span>Matched</span>
        <span>Missing</span>
        <span>
          {bars.length} {bars.length === 1 ? "job" : "jobs"} by fit
        </span>
      </div>
      <div ref={watchMotion} className={styles.plot}>
        <svg
          viewBox="0 0 720 136"
          preserveAspectRatio="none"
          aria-hidden="true"
          onPointerDown={(event) => {
            if (!slider.current || event.button !== 0) return;
            slider.current.focus({ preventScroll: true });
            event.currentTarget.setPointerCapture(event.pointerId);
            if (frame.current !== null) cancelAnimationFrame(frame.current);
            selectAt(event.currentTarget, event.clientX);
          }}
          onPointerMove={(event) => {
            if (
              event.pointerType === "mouse" ||
              event.currentTarget.hasPointerCapture(event.pointerId)
            ) {
              // Read the chart bounds at most once per frame, using the latest position.
              const { currentTarget, clientX } = event;
              if (frame.current !== null) cancelAnimationFrame(frame.current);
              frame.current = requestAnimationFrame(() => {
                frame.current = null;
                selectAt(currentTarget, clientX);
              });
            }
          }}
        >
          <title>Required skills for each job</title>
          <defs>
            <linearGradient id="met" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="var(--dna-coral)" />
              <stop offset="1" stopColor="var(--dna-pink)" />
            </linearGradient>
            <linearGradient id="missing" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="var(--dna-blue)" />
              <stop offset="1" stopColor="var(--dna-violet)" />
            </linearGradient>
          </defs>
          {bars.map((b, i) => {
            const up = (62 * b.matched) / max;
            const down = (62 * b.missing) / max;
            const x = (i + 0.5) * step - barWidth / 2;
            return (
              <g key={b.rank} className={styles.bar} data-selected={selected === i}>
                <rect
                  fill="url(#met)"
                  x={x}
                  y={66 - up}
                  width={barWidth}
                  height={up}
                  rx={barWidth / 2}
                />
                <rect
                  fill="url(#missing)"
                  x={x}
                  y="70"
                  width={barWidth}
                  height={down}
                  rx={barWidth / 2}
                />
              </g>
            );
          })}
        </svg>
        {bars.length > 1 && (
          <input
            ref={slider}
            type="range"
            min={0}
            max={bars.length - 1}
            value={selected}
            aria-label="Select a job by fit"
            aria-valuetext={`${company}, ${title}, ${summary}`}
            onChange={(event) => setIndex(event.currentTarget.valueAsNumber)}
          />
        )}
      </div>
      <div className={styles.detail}>
        <Monogram name={company} />
        <div className={styles.job} aria-live="polite" aria-atomic="true">
          {job.id ? (
            <Link prefetch={false} href={jobPage(job.id)}>
              {company} · {title} <ArrowUpRight size={14} aria-hidden="true" />
            </Link>
          ) : (
            <strong>
              {company} · {title}
            </strong>
          )}
          <span className={styles.counts}>{summary}</span>
          <JobGrade score={job.fit?.score} band={job.fit?.band} />
        </div>
        {bars.length > 1 && (
          <div className={styles.step}>
            <button
              type="button"
              className={styles.arrow}
              aria-label="Previous job"
              disabled={selected === 0}
              onClick={() => setIndex(selected - 1)}
            >
              <ChevronLeft size={17} aria-hidden="true" />
            </button>
            <button
              type="button"
              className={styles.arrow}
              aria-label="Next job"
              disabled={selected === bars.length - 1}
              onClick={() => setIndex(selected + 1)}
            >
              <ChevronRight size={17} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
