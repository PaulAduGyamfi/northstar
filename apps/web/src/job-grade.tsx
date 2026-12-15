import { BAND_WORDS } from "./pipeline";

// The band comes from the scorer, never from a second set of thresholds in the browser.
// Keep the words supplied by Jobs when some checks were unknown or the role is a stretch.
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
  const value =
    typeof score === "number" && Number.isFinite(score) && score >= 0 && score <= 100
      ? score
      : null;
  const level = band === "queue" || band === "suggest" || band === "skip" ? band : null;
  const description = level ? BAND_WORDS[level] : null;
  if (compact) {
    return (
      <span aria-hidden="true" className="orbit-grade">
        {value ?? "–"}
      </span>
    );
  }
  return (
    <span className="job-grade" data-band={level ?? "unknown"}>
      {value !== null && (
        <svg
          viewBox="0 0 20 20"
          width="18"
          height="18"
          fill="none"
          strokeWidth="3"
          aria-hidden="true"
        >
          <circle cx="10" cy="10" r="8" stroke="var(--line)" />
          <circle
            cx="10"
            cy="10"
            r="8"
            pathLength="100"
            stroke="currentColor"
            strokeLinecap="round"
            strokeDasharray={`${value} 100`}
            transform="rotate(-90 10 10)"
          />
        </svg>
      )}
      <span>
        {words ??
          (value !== null ? (
            <>
              Fit {value}
              <span className="visually-hidden"> out of 100</span>
            </>
          ) : (
            "Not scored yet"
          ))}
        {!words && description && (
          <span className={expanded || value === null ? "grade-description" : "visually-hidden"}>
            {" "}
            · {description}
          </span>
        )}
      </span>
    </span>
  );
}
