"use client";

import {
  ArrowDownWideNarrow,
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  canShowUnscored,
  JOB_FILTERS,
  JOB_SORT,
  type JobSearch,
  type JobsView,
} from "../../src/jobs";
import { watchMotion } from "../../src/motion-visibility";
import styles from "./job-browse.module.css";

const fields = [
  ["source", "Source"],
  ["work", "Work type"],
  ["score", "Fit score"],
  ["age", "Recency"],
] as const;

export function JobControls({
  search,
  onQuery,
  searching = false,
}: {
  search: JobSearch;
  onQuery?: (value: string) => void;
  searching?: boolean;
}) {
  const { filters, href, sort, view } = search;
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    // Clear all and history can reuse the form. Never write back to a focused
    // input: the browser may already have inserted the next character.
    const field = input.current;
    if (field && field !== document.activeElement && field.value !== filters.q) {
      field.value = filters.q;
    }
  }, [filters.q]);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(filters.source);
  const active = fields.filter(([key]) => filters[key]);
  const hasFilters = active.length > 0 || !!filters.q;
  const clear = `${href({ filters: {} })}#matched-jobs`;
  return (
    <form
      className={styles.controls}
      aria-label="Search and filter jobs"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const order = String(data.get("sort"));
        const target = order === sort ? "matched-jobs" : "job-sort";
        setOpen(false);
        const next = href({ filters: Object.fromEntries(data), sort: order });
        if (onQuery && next === location.pathname + location.search) return;
        router.push(`${next}#${target}`, {
          scroll: false,
        });
      }}
    >
      <div className={styles.toolbar}>
        <div className={styles.search}>
          <button
            className={styles.iconButton}
            type="submit"
            aria-label="Search jobs"
            aria-busy={searching}
            title="Search jobs"
          >
            <Search size={18} aria-hidden="true" />
            {searching && (
              <span ref={watchMotion} className="progress-spinner" aria-hidden="true" />
            )}
          </button>
          <input
            ref={input}
            type="search"
            name="q"
            aria-label="Search jobs by title, company or location"
            placeholder="Title, company or location"
            enterKeyHint="search"
            maxLength={100}
            defaultValue={filters.q}
            onChange={(event) => {
              if (!(event.nativeEvent as InputEvent).isComposing)
                onQuery?.(event.currentTarget.value);
            }}
            onCompositionEnd={(event) => onQuery?.(event.currentTarget.value)}
          />
        </div>
        <label className={styles.sort}>
          <ArrowDownWideNarrow size={17} aria-hidden="true" />
          <span>Sort by</span>
          <select
            id="job-sort"
            aria-label="Sort by"
            defaultValue={sort}
            name="sort"
            onChange={(event) => event.currentTarget.form?.requestSubmit()}
          >
            {Object.entries(JOB_SORT).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <button
          className={styles.filterButton}
          type="button"
          aria-expanded={open}
          aria-controls="job-filters"
          onClick={() => {
            setOpen(!open);
            setSource(filters.source);
          }}
        >
          <SlidersHorizontal size={16} aria-hidden="true" /> Filters
          {active.length > 0 && <span className={styles.filterCount}>{active.length}</span>}
        </button>
      </div>
      <div className={styles.panel} id="job-filters" hidden={!open}>
        <div className={styles.fields} key={String(open)}>
          {fields.map(([key, label]) => {
            if (key === "age" && view === "older") return null;
            const options: Record<string, string> = JOB_FILTERS[key];
            return (
              <label key={key}>
                {label}
                <select
                  name={key}
                  defaultValue={filters[key]}
                  onChange={
                    key === "source" ? (event) => setSource(event.currentTarget.value) : undefined
                  }
                >
                  <option value="">{options[""]}</option>
                  {Object.entries(options).map(([value, caption]) =>
                    !value || (value === "unscored" && !canShowUnscored(view, source)) ? null : (
                      <option key={value} value={value}>
                        {caption}
                      </option>
                    ),
                  )}
                </select>
              </label>
            );
          })}
        </div>
        <div className={styles.panelBottom}>
          <span>
            {source === "direct"
              ? "Only jobs found on employer boards. Jobs also seen in feeds or LinkedIn alerts are excluded."
              : source === "linkedin"
                ? "Jobs from LinkedIn alerts or postings saved from LinkedIn."
                : source === "saved"
                  ? "Only jobs you saved in Northstar or with the extension."
                  : "Filters apply to all pages in this view."}
          </span>
          <button className={styles.apply} type="submit">
            Apply filters
          </button>
        </div>
      </div>
      {hasFilters && (
        <div className={styles.active}>
          {active.map(([key]) => {
            const labels: Record<string, string> = JOB_FILTERS[key];
            const caption =
              (key === "score" && filters.score !== "unscored" ? "Fit " : "") +
              labels[filters[key]];
            return (
              <Link
                key={key}
                className={styles.applied}
                prefetch={false}
                aria-label={`Remove ${caption} filter`}
                href={`${href({ filters: { ...filters, [key]: "" } })}#matched-jobs`}
              >
                {caption}
                <X size={14} aria-hidden="true" />
              </Link>
            );
          })}
          <Link className={styles.clear} href={clear} prefetch={false}>
            Clear all
          </Link>
        </div>
      )}
    </form>
  );
}

// Always expose both endpoints. Only the small window between them changes
// as the user browses, even when the API reports thousands of pages.
export function middlePages(page: number, pages: number, slots: 5 | 7) {
  if (pages <= slots) return Array.from({ length: Math.max(0, pages - 2) }, (_, i) => i + 2);
  const left = page <= slots - 3;
  const right = page >= pages - (slots - 4);
  const length = left || right ? slots - 3 : slots - 4;
  const start = left ? 2 : right ? pages - length : page - Math.floor(length / 2);
  return Array.from({ length }, (_, i) => start + i);
}

export function JobPages({
  pagination,
  href,
  first,
  last,
  bottom = false,
  waiting = false,
}: {
  pagination: JobsView["pagination"];
  href: JobSearch["href"];
  first: number;
  last: number;
  bottom?: boolean;
  waiting?: boolean;
}) {
  const router = useRouter();
  if (!pagination || pagination.pages < 2) return null;
  const { page, pages, total } = pagination;
  const wide = middlePages(page, pages, 7);
  const narrow = middlePages(page, pages, 5);
  const link = (n: number) => `${href({ page: n })}#matched-jobs`;
  const number = (n: number) => {
    const label = `Page ${n}`;
    return n === page ? (
      <span className={styles.current} key={n} aria-current="page">
        <span className="visually-hidden">Page </span>
        {n}
        <span className="visually-hidden"> of {pages}</span>
      </span>
    ) : (
      <Link
        key={n}
        aria-label={label}
        prefetch={false}
        scroll={false}
        href={link(n)}
        data-wide={(n !== 1 && n !== pages && !narrow.includes(n)) || undefined}
      >
        {n}
      </Link>
    );
  };
  const gap = (edge: number) =>
    !narrow.length || narrow.includes(edge) ? null : (
      <span
        aria-hidden="true"
        className={styles.gap}
        data-narrow={wide.includes(edge) || undefined}
      >
        …
      </span>
    );
  const arrow = (previous: boolean) => {
    const n = page + (previous ? -1 : 1);
    const Icon = previous ? ChevronLeft : ChevronRight;
    const label = previous ? "Previous page" : "Next page";
    const content = (
      <>
        {previous && <Icon size={18} aria-hidden="true" />}
        <span className={styles.direction}>{previous ? "Previous" : "Next"}</span>
        {!previous && <Icon size={18} aria-hidden="true" />}
      </>
    );
    return n < 1 || n > pages ? (
      <span className={styles.disabled} aria-hidden="true">
        {content}
      </span>
    ) : (
      <Link
        aria-label={label}
        title={label}
        prefetch={false}
        scroll={false}
        href={link(n)}
        rel={previous ? "prev" : "next"}
      >
        {content}
      </Link>
    );
  };
  return (
    <nav
      inert={waiting}
      className={styles.pager}
      aria-label={bottom ? "Job pages below results" : "Job pages"}
    >
      <span className={styles.range}>
        {waiting ? (
          "Searching…"
        ) : (
          <>
            <strong>
              {first.toLocaleString("en-US")}
              {first === last ? "" : `–${last.toLocaleString("en-US")}`}
            </strong>{" "}
            of {total.toLocaleString("en-US")} jobs
          </>
        )}
      </span>
      <div className={styles.numbers}>
        {arrow(true)}
        {number(1)}
        {gap(2)}
        {wide.map(number)}
        {gap(pages - 1)}
        {number(pages)}
        {arrow(false)}
      </div>
      <form
        className={styles.jump}
        onSubmit={(event) => {
          event.preventDefault();
          const n = Number(new FormData(event.currentTarget).get("page"));
          if (!Number.isInteger(n) || n < 1 || n > pages) return;
          if (n === page) {
            const heading = document.getElementById("matched-jobs");
            heading?.focus({ preventScroll: true });
            heading?.scrollIntoView({ block: "start" });
          } else router.push(link(n), { scroll: false });
        }}
      >
        <label>
          Go to
          <input
            type="number"
            name="page"
            min={1}
            max={pages}
            step={1}
            required
            inputMode="numeric"
            key={page}
            defaultValue={page}
            enterKeyHint="go"
            aria-label="Go to page"
            onFocus={(event) => event.currentTarget.select()}
          />
        </label>
        <button
          className={styles.iconButton}
          type="submit"
          title="Go to page"
          aria-label="Jump to page"
        >
          <ArrowRight size={16} aria-hidden="true" />
        </button>
      </form>
    </nav>
  );
}
