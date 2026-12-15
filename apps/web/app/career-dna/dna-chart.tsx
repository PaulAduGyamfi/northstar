"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";
import { type CareerDnaDimension, dimensionRow } from "../../src/career-dna";
import { chartSummary, RADIUS, radar, rowId, VIEW } from "../../src/career-dna-chart";
import { watchMotion } from "../../src/motion-visibility";
import styles from "./radar.module.css";

const cx = VIEW.width / 2;
const cy = VIEW.height / 2;

// Give each band a separate, softly raised disc. The geometry remains ordinal,
// so evidence counts in the same band always land at the same distance.
export function DnaChart({
  dimensions,
  previous,
}: {
  dimensions: CareerDnaDimension[];
  previous: { key: string; band: CareerDnaDimension["band"] }[] | null;
}) {
  const [compare, setCompare] = useState(true);
  const ToggleIcon = compare ? Eye : EyeOff;
  const chart = radar(dimensions, previous);
  if (!chart) return null;
  const names = dimensions.map(dimensionRow);
  const outline = compare ? chart.outline : null;
  return (
    <figure ref={watchMotion} className={styles.chart}>
      <svg
        viewBox={`${cx - 120} ${cy - 88} 240 176`}
        aria-labelledby="dna-chart-title"
        aria-describedby="dna-chart-desc"
      >
        <title id="dna-chart-title">Your Career DNA</title>
        <desc id="dna-chart-desc">{chartSummary(dimensions.length, outline !== null)}</desc>
        <defs>
          <linearGradient id="dna-disc" x1="0" x2=".3" y1="0" y2="1">
            <stop stopColor="var(--dna-disc)" />
            <stop offset="1" stopColor="var(--dna-disc-end)" />
          </linearGradient>
          <linearGradient id="dna-current" x1=".5" x2=".5" y1="0" y2="1">
            <stop stopColor="var(--dna-blue)" stopOpacity=".22" />
            <stop offset="1" stopColor="var(--dna-violet)" stopOpacity=".06" />
          </linearGradient>
          <linearGradient id="dna-previous" x1="0" x2="1" y1="0" y2="1">
            <stop stopColor="var(--dna-pink)" stopOpacity=".18" />
            <stop offset="1" stopColor="var(--dna-coral)" stopOpacity=".04" />
          </linearGradient>
        </defs>
        {[1, 2 / 3, 1 / 3].map((f) => (
          <circle key={f} cx={cx} cy={cy} r={RADIUS * f} className={styles.disc} />
        ))}
        {chart.spokes.map((s) => (
          <line key={`${s.x},${s.y}`} x1={cx} y1={cy} x2={s.x} y2={s.y} className={styles.spoke} />
        ))}
        <polygon className={styles.shape} points={chart.shape} />
        {outline && (
          <g className={styles.previous}>
            <polygon className="dna-before" points={outline} />
            {chart.previousPoints.map(({ x, y }, i) => {
              return <circle key={chart.points[i]?.key} cx={x} cy={y} r={1.55} />;
            })}
          </g>
        )}
        {chart.points.map((p, i) => {
          const name = names[i]?.name ?? p.key;
          const band = names[i]?.band ?? "";
          return (
            <a
              key={p.key}
              href={`#${rowId(p.key)}`}
              aria-label={`${name}, ${band}`}
              className={styles.axis}
            >
              <circle fill="transparent" cx={p.x} cy={p.y} r={9} />
              <circle className={styles.marker} cx={p.x} cy={p.y} r={2.35} />
              <g
                transform={`translate(${p.labelX} ${p.labelY})`}
                textAnchor={p.anchor}
                className={styles.label}
                data-side={p.anchor}
              >
                <rect
                  x={p.anchor === "middle" ? -28 : p.anchor === "end" ? -56 : 0}
                  y="-11"
                  width="56"
                  height="22"
                  fill="transparent"
                />
                <text y="-1" className={styles.name}>
                  {name.length > 16 ? `${name.slice(0, 14)}…` : name}
                </text>
                <text y="7" className={styles.level}>
                  {dimensions[i]?.band === "not_enough" ? "Unrated" : band}
                </text>
              </g>
            </a>
          );
        })}
      </svg>
      <figcaption>
        <span className={styles.now}>Current report</span>
        {chart.outline !== null && (
          <button
            className={styles.toggle}
            type="button"
            aria-pressed={compare}
            onClick={() => setCompare(!compare)}
          >
            Your last report <ToggleIcon size={15} aria-hidden="true" />
          </button>
        )}
      </figcaption>
    </figure>
  );
}
