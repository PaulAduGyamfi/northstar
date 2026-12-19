import {
  CHART,
  type ChartPoint,
  changeLine,
  chartPoints,
  GRID,
  type HistoryPoint,
  historyNote,
  linePath,
  pointWords,
  yOf,
} from "../../../../src/grade-history";
import styles from "./grade-chart.module.css";

// "How your grade changed" (NS-556, GRD-004): the score after each check, as one thin line on a
// fixed 0–100 axis, with the same points as a table under it. Each point says its day and score
// when hovered or focused (its own title). No colors carry meaning beyond the one line.
export function GradeHistory({ history }: { history: readonly HistoryPoint[] }) {
  const note = historyNote(history);
  if (note) return <p>{note}</p>;
  const points: ChartPoint[] = chartPoints(history);
  const first = points[0];
  const last = points.at(-1);
  return (
    <>
      <p>{changeLine(history)}</p>
      <figure className={styles.chart}>
        <svg
          viewBox={`0 0 ${CHART.width} ${CHART.height}`}
          role="img"
          aria-label="Your profile grade over time. The table below has the same numbers."
        >
          {GRID.map((g) => (
            <g key={g}>
              <line
                className={styles.grid}
                x1={CHART.left}
                x2={CHART.width - CHART.right}
                y1={yOf(g)}
                y2={yOf(g)}
              />
              <text className={styles.axis} x={CHART.left - 6} y={yOf(g) + 3} textAnchor="end">
                {g}
              </text>
            </g>
          ))}
          <path className={styles.line} d={linePath(points)} />
          {points.map((p) => (
            <circle key={p.at} className={styles.point} cx={p.x} cy={p.y} r={4} tabIndex={0}>
              <title>{pointWords(p)}</title>
            </circle>
          ))}
          {first && last ? (
            <>
              <text className={styles.axis} x={first.x} y={CHART.height - 6} textAnchor="start">
                {first.day}
              </text>
              <text className={styles.axis} x={last.x} y={CHART.height - 6} textAnchor="end">
                {last.day}
              </text>
            </>
          ) : null}
        </svg>
      </figure>
      <details>
        <summary>Show the numbers</summary>
        <table className="stack-table">
          <thead>
            <tr>
              <th scope="col">Day</th>
              <th scope="col">Grade</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.at}>
                <td data-label="Day">{p.day}</td>
                <td data-label="Grade">{`${p.score} out of 100, ${p.letter}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}
