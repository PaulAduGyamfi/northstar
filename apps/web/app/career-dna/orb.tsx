import { Sparkle } from "lucide-react";
import { MotionSurface } from "../../src/motion-surface";
import styles from "./orb.module.css";

// Light and the orbit move separately, leaving the helix still.
export function Orb() {
  return (
    <MotionSurface as="div" className={styles.orbit} aria-hidden="true">
      <div className={styles.glass}>
        <div className={styles.light} />
        <svg
          className={styles.helix}
          viewBox="0 0 80 80"
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
        >
          <title>DNA</title>
          <g transform="rotate(36 40 40)">
            <path strokeWidth="4" d="M22 6C22 44 58 36 58 74M58 6C58 44 22 36 22 74" />
            <path strokeWidth="3" d="M23 12h34M26 21h28M30 30h20M30 50h20M26 59h28M23 68h34" />
          </g>
        </svg>
      </div>
      <div className={styles.path} />
      <Sparkle className={styles.spark} size={20} fill="currentColor" strokeWidth={1} />
      <Sparkle className={styles.twinkle} size={12} fill="currentColor" strokeWidth={1} />
    </MotionSurface>
  );
}
