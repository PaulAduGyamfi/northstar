import { MotionSurface } from "../src/motion-surface";
import {
  isWorking,
  type ProgressView,
  percentWords,
  progressPercent,
  WORKING_WORD,
} from "../src/progress";
import { TimeLeft } from "./time-left";

// Live progress you can see (NS-337, Paul on 2026-12-03: "something loading, spinning, or an
// estimated percentage"). A bar for how far along the journey an application is, with the same in
// words beside it, and, only while Northstar itself is moving it, a small spinner and "Working…".
// The bar's width is the step's place on the journey, so it never runs ahead of what happened.
// Motion lives in globals.css's reduced-motion-aware rules: still, the same words show.
export function ProgressBar({ progress }: { progress: ProgressView | null | undefined }) {
  const percent = progressPercent(progress);
  if (percent === null) return null;
  const working = isWorking(progress);
  const words = percentWords(percent);
  return (
    <MotionSurface
      as="div"
      active={working}
      className={working ? "progress progress-working" : "progress"}
    >
      {/* The track and its fill; the fill's width is one of 7 fixed steps (`data-at`), so no
          inline style is needed. */}
      <div
        className="progress-track"
        role="progressbar"
        aria-label="How far along this application is"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={words}
      >
        <div className="progress-fill" data-at={percent} />
      </div>
      <p className="progress-words">
        {working ? (
          <>
            <span className="progress-spinner" aria-hidden="true" />
            <span className="progress-working-word">{WORKING_WORD}</span>{" "}
          </>
        ) : null}
        {/* The bar already reads these words out (aria-valuetext), so they aren't read twice. */}
        <span aria-hidden="true">{words}</span>
        {/* How much longer it usually takes (NS-337 slice 2), only while working. */}
        {working ? <TimeLeft progress={progress} /> : null}
      </p>
    </MotionSurface>
  );
}
