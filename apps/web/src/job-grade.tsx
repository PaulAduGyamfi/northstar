import { useId } from "react";
import { MotionSurface } from "./motion-surface";
import { BAND_WORDS } from "./pipeline";

// Visual ranges only. A dealbreaker, incomplete checks or a user's thresholds
// can change the actual assessment without changing the numeric fit.
const COLORS = [
  [90, "emerald", "queue", "Exceptional match"],
  [80, "mint", "queue", "Strong match"],
  [70, "lime", "suggest", "Promising match"],
  [60, "honey", "suggest", "Worth considering"],
  [40, "peach", "skip", "Lower match"],
  [0, "rose", "skip", "Weak match"],
] as const;

export function JobGrade({
  score,
  band,
  words,
  expanded = false,
  compact = false,
}: {
  score?: number | null;
  band?: string | null;
  words?: string;
  expanded?: boolean;
  compact?: boolean;
}) {
  const level = band === "queue" || band === "suggest" || band === "skip" ? band : null;
  const assessment = level ? BAND_WORDS[level] : null;
  const unavailable = words ?? (assessment ? `Not scored yet · ${assessment}` : "Not scored yet");
  if (typeof score !== "number" || !(score >= 0 && score <= 100)) {
    return compact ? (
      <span className="orbit-grade" role="img" aria-label={unavailable}>
        –
      </span>
    ) : (
      <span className="job-grade" data-view="empty">
        {unavailable}
      </span>
    );
  }

  const [, tone, usual, title] = COLORS.find(([min]) => score >= min) ?? COLORS[5];
  const heading = level === usual ? title : assessment;
  // Retain the scorer's qualifiers without announcing two match descriptions.
  const label = words ?? `Fit ${score} out of 100${heading ? ` · ${heading}` : ""}`;
  const grade = (
    <MotionSurface
      key={score}
      className="job-grade"
      data-view={expanded ? "gauge" : "ring"}
      data-tone={tone}
      data-band={level ?? "unknown"}
      role="img"
      aria-label={assessment && heading ? label.replace(assessment, heading) : label}
    >
      {expanded ? (
        <>
          <Gauge score={score} />
          {heading && <span className="grade-description">{heading}</span>}
        </>
      ) : (
        <Ring score={score} />
      )}
    </MotionSurface>
  );
  return compact ? <span className="orbit-grade">{grade}</span> : grade;
}

// Allow for both round caps so e.g. a 98 still has a visible gap.
function Ring({ score }: { score: number }) {
  const id = useId();
  const length = Math.max(0, score - (100 * 6.3) / (2 * Math.PI * 23.35));
  return (
    <svg aria-hidden="true" viewBox="0 0 54 54" fill="none" className="grade-ring">
      <defs>
        <linearGradient id={id} x1="30%" y1="0%" x2="70%" y2="100%">
          <stop stopColor="var(--grade-mid)" />
          <stop offset=".2" stopColor="var(--grade-light)" />
          <stop offset=".42" stopColor="var(--grade-core)" />
          <stop offset=".69" stopColor="var(--grade-glint)" />
          <stop offset="1" stopColor="var(--grade-deep)" />
        </linearGradient>
      </defs>
      <g strokeWidth="6.3" transform="rotate(-90 27 27)">
        <circle cx="27" cy="27" r="23.35" stroke="var(--grade-track)" />
        {score > 0 && (
          <circle
            className="grade-fill"
            cx="27"
            cy="27"
            r="23.35"
            stroke={`url(#${id})`}
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray={`${score === 100 ? 100 : length} 100`}
          />
        )}
        {length > 3 && (
          <circle
            className="grade-shimmer"
            cx="27"
            cy="27"
            r="23.35"
            stroke="white"
            strokeWidth="4"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray="3 100"
            strokeDashoffset={3 - length}
          />
        )}
      </g>
      <text
        x="27"
        y="33.5"
        textAnchor="middle"
        fill="currentColor"
        fontSize={score >= 100 ? 16 : 18}
      >
        {score}
      </text>
    </svg>
  );
}

const ARC = "M42 146a108 108 0 0 1 216 0";
const NEEDLE = "M-81 0h-24";

function Gauge({ score }: { score: number }) {
  const id = useId();
  return (
    <svg aria-hidden="true" className="grade-gauge" viewBox="0 0 300 158" fill="none">
      <defs>
        <linearGradient id={id} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop stopColor="var(--grade-light)" />
          <stop offset=".2" stopColor="var(--grade-mid)" />
          <stop offset=".52" stopColor="var(--grade-deep)" />
          <stop offset=".78" stopColor="var(--grade-core)" />
          <stop offset="1" stopColor="var(--grade-mid)" />
        </linearGradient>
        <radialGradient id={`${id}-gloss`} gradientUnits="userSpaceOnUse" cx="150" cy="146" r="135">
          <stop offset=".6" stopColor="white" stopOpacity=".48" />
          <stop offset=".64" stopColor="white" stopOpacity="0" />
          <stop offset=".86" stopColor="var(--grade-glint)" stopOpacity=".52" />
          <stop offset=".98" stopColor="white" stopOpacity=".8" />
          <stop offset="1" stopColor="white" stopOpacity=".2" />
        </radialGradient>
        <mask id={`${id}-progress`} maskUnits="userSpaceOnUse" x="0" y="0" width="300" height="158">
          <path
            className="grade-fill"
            d={ARC}
            stroke="white"
            strokeWidth="54"
            pathLength="100"
            strokeDasharray={`${score} 100`}
          />
        </mask>
      </defs>
      <g className="grade-arc">
        <path d={ARC} stroke="var(--grade-core)" strokeOpacity=".14" strokeWidth="54" />
        <g mask={`url(#${id}-progress)`}>
          <path d={ARC} stroke={`url(#${id})`} strokeWidth="54" />
          <path d={ARC} stroke={`url(#${id}-gloss)`} strokeWidth="54" />
          <path
            className="grade-shimmer"
            d={ARC}
            stroke="white"
            strokeWidth="54"
            pathLength="100"
            strokeDasharray="5 100"
            strokeDashoffset={5 - score}
          />
          <g className="grade-stars" stroke="white" strokeLinecap="round">
            <path d={ARC} strokeDasharray=".1 7 .1 4 .1 16 .1 3" />
            <path
              d="M32 146a118 118 0 0 1 236 0"
              strokeWidth="1.7"
              strokeDasharray=".1 17 .1 4 .1 9 .1 24"
            />
            <path
              d="M52 146a98 98 0 0 1 196 0"
              strokeWidth="1.3"
              strokeDasharray=".1 9 .1 19 .1 4 .1 6"
            />
            <path
              d="M74 146a76 76 0 0 1 152 0"
              strokeWidth="1.4"
              strokeDasharray=".1 8 .1 13"
              transform="translate(-63 -93) scale(1.42 1.65)"
            />
            <path
              fill="white"
              stroke="none"
              d="M95 45q.5 3 3.5 3.5Q95.5 49 95 52q-.5-3-3.5-3.5Q94.5 48 95 45m84-24q.5 3 3.5 3.5Q179.5 25 179 28q-.5-3-3.5-3.5Q178.5 24 179 21m37 41q.5 4 4.5 4.5Q216.5 67 216 71q-.5-4-4.5-4.5Q215.5 66 216 62"
            />
          </g>
          <path d="M63 51Q109 8 176 19Q109 15 63 51" fill="white" opacity=".64" />
        </g>
      </g>
      <g transform="translate(150 146)" stroke="currentColor" strokeLinecap="round">
        {Array.from({ length: 19 }, (_, i) => (i + 1) * 5).map(
          (tick) =>
            Math.abs(tick - score) > 2 && (
              <path
                key={tick}
                transform={`rotate(${tick * 1.8})`}
                d={tick % 10 ? "M-84 0h-3" : "M-84 0h-6"}
                opacity={tick % 10 ? 0.17 : 0.32}
                strokeWidth="1.3"
              />
            ),
        )}
        <g className="grade-needle" transform={`rotate(${score * 1.8})`}>
          <path d={NEEDLE} stroke="var(--surface)" strokeWidth="5.8" opacity=".72" />
          <path d={NEEDLE} strokeWidth="3.7" />
        </g>
      </g>
      <text x="150" y="119" fill="currentColor" textAnchor="middle" fontSize="42">
        {score}
      </text>
      <text x="150" y="145" fill="var(--muted)" textAnchor="middle" fontSize="12">
        Fit score out of 100
      </text>
    </svg>
  );
}
