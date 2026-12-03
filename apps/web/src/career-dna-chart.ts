import type { CareerDnaDimension } from "./career-dna";

// The Career DNA chart (NS-130 slice 13, DNA-001/008): plain geometry for a radar drawn in SVG,
// one spoke per dimension in report order (a hexagon for the rubric's six). A point sits on its
// band's ring, so the shape reads the same way the page's words do; points within a band stay off
// the chart, as they stay off the page. No library: the page draws these numbers as they are.

type Band = CareerDnaDimension["band"];

// How far out each band sits, as a share of the radius. Not enough evidence is the centre, so a
// thin dimension pulls the shape in instead of claiming a level it hasn't earned.
export const BAND_RING: Record<Band, number> = {
  not_enough: 0,
  low: 1 / 3,
  medium: 2 / 3,
  high: 1,
};

// The drawing's own units (the SVG viewBox). Side labels sit beside their spoke, so the drawing is
// wide enough for the longest rubric name ("Problem-solving") on either side of a small radar; on
// a phone the chart uses the card's full width (globals.css), so labels stay readable.
export const VIEW = { width: 420, height: 188 };
const CENTRE = { x: VIEW.width / 2, y: VIEW.height / 2 };
const RADIUS = 56;
// The label size in drawing units (globals.css `.dna-label` uses `--text-md`, the same 18), and
// how far past the outer ring a label sits.
export const LABEL_SIZE = 18;
const LABEL_GAP = 14;

export type ChartPoint = {
  key: string;
  // Where the point is, and its label just outside the outer ring.
  x: number;
  y: number;
  labelX: number;
  labelY: number;
  // Labels on the right start at their spoke, on the left end there, top and bottom centre.
  anchor: "start" | "middle" | "end";
};

export type Radar = {
  // The three rings (low, medium, high) as polygon points, innermost first.
  rings: string[];
  // Each spoke from the centre to the outer ring.
  spokes: { x: number; y: number }[];
  // The newest report's shape, and the previous version's faint outline (null without one).
  shape: string;
  outline: string | null;
  points: ChartPoint[];
};

// Two decimals is finer than a pixel at any size the card reaches, and keeps the markup stable.
const round = (n: number) => Math.round(n * 100) / 100;

// The direction of spoke i of n, starting straight up and going clockwise.
function angleOf(i: number, n: number): number {
  return -Math.PI / 2 + (2 * Math.PI * i) / n;
}

function at(i: number, n: number, share: number): { x: number; y: number } {
  const a = angleOf(i, n);
  return {
    x: round(CENTRE.x + Math.cos(a) * RADIUS * share),
    y: round(CENTRE.y + Math.sin(a) * RADIUS * share),
  };
}

function anchorOf(x: number): ChartPoint["anchor"] {
  // A label within a unit of the centre line is a top or bottom one.
  if (Math.abs(x - CENTRE.x) < 1) return "middle";
  return x > CENTRE.x ? "start" : "end";
}

const polygon = (pts: { x: number; y: number }[]) => pts.map((p) => `${p.x},${p.y}`).join(" ");

// The radar for a report's dimensions, with the previous version's bands drawn on the same spokes.
// A dimension the previous version didn't have sits at its centre; one only the previous version
// had isn't drawn, since the spokes are the newest report's. Fewer than three dimensions make no
// shape, so the page shows only its table then.
export function radar(
  dimensions: Pick<CareerDnaDimension, "key" | "band">[],
  previous: { key: string; band: Band }[] | null,
): Radar | null {
  const n = dimensions.length;
  if (n < 3) return null;
  const rings = [BAND_RING.low, BAND_RING.medium, BAND_RING.high].map((share) =>
    polygon(dimensions.map((_, i) => at(i, n, share))),
  );
  const spokes = dimensions.map((_, i) => at(i, n, 1));
  const current = dimensions.map((d, i) => at(i, n, BAND_RING[d.band]));
  const before =
    previous === null
      ? null
      : dimensions.map((d, i) => {
          const was = previous.find((p) => p.key === d.key);
          return at(i, n, was === undefined ? 0 : BAND_RING[was.band]);
        });
  const points = dimensions.map((d, i) => {
    const label = at(i, n, (RADIUS + LABEL_GAP) / RADIUS);
    const anchor = anchorOf(label.x);
    // A top label sits on its line's baseline above the ring, a bottom one hangs below it, and a
    // side label is centred on its spoke's height.
    const dy = anchor !== "middle" ? LABEL_SIZE / 3 : label.y < CENTRE.y ? -4 : LABEL_SIZE - 2;
    return {
      key: d.key,
      x: current[i]?.x ?? CENTRE.x,
      y: current[i]?.y ?? CENTRE.y,
      labelX: label.x,
      labelY: round(label.y + dy),
      anchor,
    };
  });
  return {
    rings,
    spokes,
    shape: polygon(current),
    outline: before === null ? null : polygon(before),
    points,
  };
}

// Where a point's link goes: its row in the strengths table, which says how much backs it.
export const rowId = (key: string) => `dna-${key.replaceAll(/[^a-z0-9_-]/gi, "-")}`;

// The chart's one-sentence description for a screen reader, which then reads the table below.
export function chartSummary(count: number, hasPrevious: boolean): string {
  const base = `A chart of your ${count} strengths. The table below gives each one in words.`;
  return hasPrevious ? `${base} A faint outline shows your last report.` : base;
}
