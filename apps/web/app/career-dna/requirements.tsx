"use client";

import { ArrowUpRight, ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  const max = useMemo(
    () => Math.max(1, ...bars.map((b) => Math.max(b.matched, b.missing))),
    [bars],
  );
  // Keep each employer target at least 44px wide. Only load logos in the current
  // group, but keep the scale and keyboard range consistent across all jobs.
  const [pageSize, setPageSize] = useState(6);
  const measure = useCallback((element: HTMLDivElement | null) => {
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setPageSize(Math.max(1, Math.min(10, Math.floor(entry.contentRect.width / 44))));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [index, setIndex] = useState(0);
  const selected = Math.min(index, bars.length - 1);
  const job = bars[selected];
  if (!job)
    return (
      <p className="muted">
        This chart will appear once we can check your work against job requirements.
      </p>
    );
  const start = Math.floor(selected / pageSize) * pageSize;
  const visible = bars.slice(start, start + pageSize);
  // Keep the centre relative to the employer slot, but draw in CSS pixels.
  // Scaling a fixed viewBox to fill the plot distorts the shorter bars.
  const barWidth = 20;
  // A native slider places its first and last stops at the edges. Touch and mouse
  // need a full, equal-width target around the centre of each bar instead.
  function selectAt(plot: SVGSVGElement, x: number) {
    const { left, width } = plot.getBoundingClientRect();
    if (!width) return;
    const slot = Math.floor(((x - left) * visible.length) / width);
    const next = start + Math.max(0, Math.min(visible.length - 1, slot));
    if (selected !== next) setIndex(next);
  }
  const summary = `${job.matched} matched · ${job.missing} missing`;
  const title = job.title || "Job opening";
  const company = job.company || "Unknown company";
  const posting = (
    <span className={styles.posting}>
      <span>{company}</span> <span>{title}</span>
    </span>
  );
  // Every bar uses the same scale on both sides of zero. The range reaches
  // every job by keyboard, while the two arrow buttons work without a drag.
  return (
    <div ref={measure}>
      <div className={styles.legend}>
        <span>Matched</span>
        <span>Missing</span>
        <span>
          {bars.length > pageSize && `${start + 1}–${start + visible.length} of `}
          {bars.length} {bars.length === 1 ? "job" : "jobs"} by fit
        </span>
      </div>
      <div ref={watchMotion} className={styles.plot}>
        <svg
          aria-hidden="true"
          onPointerDown={(event) => {
            if (!slider.current || event.button !== 0) return;
            event.preventDefault();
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
          {visible.map((b, i) => {
            const up = (62 * b.matched) / max;
            const down = (62 * b.missing) / max;
            const x = `${(100 * (i + 0.5)) / visible.length}%`;
            return (
              <g
                key={b.rank}
                transform={`translate(${-barWidth / 2} 0)`}
                className={styles.bar}
                data-selected={selected === start + i}
              >
                <rect
                  fill="url(#met)"
                  x={x}
                  y={66 - up}
                  width={barWidth}
                  height={up}
                  rx={Math.min(4, up / 2)}
                />
                <rect
                  fill="url(#missing)"
                  x={x}
                  y="70"
                  width={barWidth}
                  height={down}
                  rx={Math.min(4, down / 2)}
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
      <div className={styles.employers}>
        {visible.map((bar, i) => {
          const employer = bar.company || "Unknown company";
          const label = `${employer}, ${bar.title || "Job opening"}`;
          return (
            <button
              key={bar.rank}
              className={styles.employer}
              type="button"
              aria-label={label}
              aria-pressed={selected === start + i}
              aria-description={`${bar.matched} matched · ${bar.missing} missing`}
              title={label}
              onClick={() => setIndex(start + i)}
            >
              <Monogram name={employer} />
              <span className={styles.name}>{employer}</span>
            </button>
          );
        })}
      </div>
      <div className={styles.detail}>
        <div className={styles.selection} aria-live="polite" aria-atomic="true">
          <div className={styles.job}>
            {job.id ? (
              <Link prefetch={false} href={jobPage(job.id)}>
                {posting}
                <ArrowUpRight size={14} aria-hidden="true" />
              </Link>
            ) : (
              <strong>{posting}</strong>
            )}
            <span className={styles.counts}>{summary}</span>
          </div>
          {job.fit && <JobGrade score={job.fit.score} band={job.fit.band} />}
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
