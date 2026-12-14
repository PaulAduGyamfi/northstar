"use client";

import { motion } from "motion/react";
import { useId } from "react";

// The segmented control (NS-366, issue 746): a track of choices, the chosen one a raised pill
// that glides with spring physics. Each choice is a button with aria-pressed, so it works with
// the keyboard and a screen reader hears which one is on. A count shows only when the page could
// read it: a count it couldn't read is left out, never shown as 0.
export type Segment<K extends string> = {
  key: K;
  label: string;
  count: number | null;
  // "needs": the count is amber (Paul's spec: Needs you).
  tone?: "needs";
};

export function Segmented<K extends string>({
  label,
  segments,
  value,
  onChange,
}: {
  label: string;
  segments: readonly Segment<K>[];
  value: K;
  onChange: (key: K) => void;
}) {
  const pillId = useId();
  return (
    // A fieldset groups the buttons under one name; min-w-0 lets it shrink on a 320px phone.
    <fieldset className="segmented m-0 flex min-w-0 gap-1 rounded-full border border-hairline bg-track p-1">
      <legend className="visually-hidden">{label}</legend>
      {segments.map((s) => {
        const on = s.key === value;
        return (
          <button
            key={s.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(s.key)}
            className={[
              "segment flex-1 gap-1.5 whitespace-nowrap rounded-full border-0 px-2 text-sub font-medium",
              on ? "text-ink" : "bg-transparent text-muted hover:text-ink",
            ].join(" ")}
          >
            {on ? (
              <motion.span
                layoutId={pillId}
                aria-hidden="true"
                className="segment-pill"
                transition={{ type: "spring", stiffness: 460, damping: 36 }}
              />
            ) : null}
            {s.label}
            {/* A space, so a screen reader reads "Needs you 2", not "Needs you2". */}
            {s.count !== null ? " " : null}
            {s.count !== null ? (
              <span
                className={
                  s.tone === "needs"
                    ? "inline-grid h-6 min-w-6 place-items-center rounded-full bg-needs-wash px-1.5 text-needs"
                    : undefined
                }
              >
                {s.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </fieldset>
  );
}
