import { type CareerDnaDimension, dimensionRow } from "../../src/career-dna";
import { chartSummary, radar, rowId, VIEW } from "../../src/career-dna-chart";

// The Career DNA chart (NS-130 slice 13): a radar of the newest report's bands, with the last
// report as a faint outline behind it. Plain SVG drawn from `radar`'s numbers, colored only by
// the page's tokens (globals.css), so it follows light and dark. Each point links to its row in
// the strengths table, which is the text version a screen reader reads.
export function DnaChart({
  dimensions,
  previous,
}: {
  dimensions: CareerDnaDimension[];
  previous: { key: string; band: CareerDnaDimension["band"] }[] | null;
}) {
  const chart = radar(dimensions, previous);
  // Fewer than three dimensions make no shape: the table says it all.
  if (chart === null) return null;
  const names = dimensions.map(dimensionRow);
  return (
    <figure className="dna-chart">
      <svg
        viewBox={`0 0 ${VIEW.width} ${VIEW.height}`}
        // No image role: an image's children are hidden from screen readers, and these points
        // are links. The SVG keeps its own role, with this name and description.
        aria-labelledby="dna-chart-title"
        aria-describedby="dna-chart-desc"
      >
        <title id="dna-chart-title">Your Career DNA</title>
        <desc id="dna-chart-desc">{chartSummary(dimensions.length, chart.outline !== null)}</desc>
        {chart.rings.map((ring) => (
          <polygon key={ring} className="dna-ring" points={ring} />
        ))}
        {chart.spokes.map((s) => (
          <line
            key={`${s.x},${s.y}`}
            className="dna-ring"
            x1={VIEW.width / 2}
            y1={VIEW.height / 2}
            x2={s.x}
            y2={s.y}
          />
        ))}
        {chart.outline === null ? null : <polygon className="dna-before" points={chart.outline} />}
        <polygon className="dna-shape" points={chart.shape} />
        {chart.points.map((p, i) => (
          // A point is a link to its row, which says how much backs it. The larger clear circle
          // is the part a finger can hit.
          <a
            key={p.key}
            href={`#${rowId(p.key)}`}
            aria-label={`${names[i]?.name ?? p.key}, ${names[i]?.band ?? ""}`}
          >
            <circle className="dna-hit" cx={p.x} cy={p.y} r={16} />
            <circle className="dna-point" cx={p.x} cy={p.y} r={6} />
            <text className="dna-label" x={p.labelX} y={p.labelY} textAnchor={p.anchor}>
              {names[i]?.name}
            </text>
          </a>
        ))}
      </svg>
      <figcaption className="dna-legend">
        <span className="dna-key dna-key-now">Now</span>
        {chart.outline === null ? null : (
          <span className="dna-key dna-key-before">Your last report</span>
        )}
      </figcaption>
    </figure>
  );
}
