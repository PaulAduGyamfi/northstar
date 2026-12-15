import styles from "./career-mark.module.css";
import { MotionSurface } from "./motion-surface";

export function CareerMark({ kind }: { kind: "dna" | "growth" }) {
  return (
    <MotionSurface aria-hidden="true" className={`${styles.mark} ${styles[kind]}`}>
      {kind === "growth" && (
        <svg viewBox="0 0 200 200" fill="none">
          <title>Growth plan</title>
          <path
            className={styles.trail}
            pathLength="100"
            d="M98 171C46 139 168 122 106 101C46 80 110 75 101 50"
            stroke="white"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <path
            className={styles.star}
            fill="white"
            d="M101 20Q104 41 123 43Q104 45 101 65Q98 45 79 43Q98 41 101 20"
          />
        </svg>
      )}
    </MotionSurface>
  );
}
