import { z } from "zod";

// The Career DNA page (NS-130 slice 8, DNA-001/008): the API's answer and the plain words it is
// shown in. The report holds scores and counts only, never Paul's lines, so the page shows how much
// evidence each dimension has and what changed since the last version.

const Dimension = z.object({
  key: z.string(),
  // The rubric's name for the dimension; null when the current rubric no longer has it.
  label: z.string().nullable(),
  band: z.enum(["not_enough", "low", "medium", "high"]),
  // Null while the dimension has too little evidence for a score.
  points: z.number().nullable(),
  evidenceCount: z.number(),
});
export type CareerDnaDimension = z.infer<typeof Dimension>;

export const CareerDnaBody = z.object({
  report: z
    .object({
      version: z.number(),
      createdAt: z.string(),
      label: z.string().nullable(),
      dimensions: z.array(Dimension),
      // True for the first version: there is nothing to compare it with.
      first: z.boolean(),
      // Fixed sentences from the report's own diff (changeLines); empty when nothing changed.
      changes: z.array(z.string()),
      // The version before it (slice 13): its date and bands, for the chart's outline and the
      // "Since <date>" line. Null before there are two versions.
      previous: z
        .object({
          createdAt: z.string(),
          dimensions: z.array(z.object({ key: z.string(), band: Dimension.shape.band })),
        })
        .nullable(),
    })
    .nullable(),
});
export type CareerDnaView = z.infer<typeof CareerDnaBody>;

export const BAND_WORDS: Record<CareerDnaDimension["band"], string> = {
  not_enough: "Not enough evidence yet",
  low: "Low",
  medium: "Medium",
  high: "High",
};

// The API returns saved bands, without a rubric version. Only explain the current
// count ranges (profile/career-dna/rubric.ts) when they fit the whole report.
export function evidenceGuide(
  dimensions: readonly Pick<CareerDnaDimension, "band" | "evidenceCount">[],
): string {
  const matches = dimensions.every(({ band, evidenceCount: n }) => {
    if (n < 3) return band === "not_enough";
    if (n < 6) return band === "low";
    if (n < 10) return band === "medium";
    return band === "high";
  });
  return matches
    ? "Levels show how much evidence supports each strength. Each example counts once. Low takes 3–5 examples, Medium 6–9 and High 10 or more."
    : "These saved levels differ from today’s ranges. The table shows the levels and example counts as recorded.";
}

// How much backs a dimension, in a newcomer's words (NS-302): "items" meant nothing to them.
const items = (n: number) =>
  `backed by ${n === 1 ? "1 thing" : `${n} things`} from your resume and stories`;

export type DimensionRow = { key: string; name: string; band: string; evidence: string };

// One dimension in words: its name, its band and how many items back it. Points stay off the
// page: the band is the reading, and the count says how much evidence it rests on.
export function dimensionRow(d: CareerDnaDimension): DimensionRow {
  return {
    key: d.key,
    // A dimension the rubric dropped keeps its key, spelled out in words, never as a code.
    name: d.label ?? d.key.replaceAll(/[_-]+/g, " "),
    band: BAND_WORDS[d.band],
    evidence: items(d.evidenceCount),
  };
}

// The "what changed" lines: the report's own sentences (changeLines in packages/profile), which
// already say when it is the first report or nothing changed. Only an empty list, which the API
// never sends, gets a line here, so the page never shows a blank section.
export function changeSummary(report: NonNullable<CareerDnaView["report"]>): string[] {
  if (report.changes.length > 0) return report.changes;
  return [
    report.first
      ? "This is your first Career DNA report."
      : "Nothing changed since your last report.",
  ];
}

// The header line: the day the report was last built (NS-302: no version number). The date is read
// as a calendar day in UTC, the day the server stored, never moved by the reader's time zone.
export function versionLine(report: NonNullable<CareerDnaView["report"]>): string {
  const date = dayWords(report.createdAt);
  return date === null ? "Updated recently" : `Updated ${date}`;
}

// A stored time as its calendar day in UTC ("Nov 28, 2026"), or null when it isn't a date.
function dayWords(iso: string): string | null {
  const day = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(day.getTime())) return null;
  return day.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}

// What heads the "What changed" lines (slice 13): "Since Nov 28, 2026:", the day of the version
// they compare with. Null for the first report, whose own line says so, or an unreadable date.
export function sinceLine(report: NonNullable<CareerDnaView["report"]>): string | null {
  if (report.first || report.previous === null) return null;
  const date = dayWords(report.previous.createdAt);
  return date === null ? null : `Since ${date}:`;
}

// How many directions the page lists (slice 13): the strongest few, so the card stays short. The
// API already sends them best first.
export const TOP_DIRECTIONS = 4;
export function topDirections<T>(list: T[]): T[] {
  return list.slice(0, TOP_DIRECTIONS);
}

// What the page says before any report is stored (NS-302): what it is, and the one way to start.
export const NO_REPORT =
  "Career DNA shows what your experience is strongest at and which kinds of roles it points to. It appears once you add your resume.";
export const ADD_RESUME = { href: "/settings/resume", text: "Add your resume" };
// A resume is in but no report exists. Since NS-306 (#533) adding a resume in the app rebuilds the
// report, so this shows only after a rebuild failed; adding it again is the way to retry, in the
// upload page's own words ("Your Career DNA will update the next time you add your resume").
export const NOT_BUILT_YET =
  "Your resume is in, but your Career DNA wasn't built from it. It updates each time you add your resume, so adding it again builds it.";
export const ADD_RESUME_AGAIN = { href: "/settings/resume", text: "Add your resume again" };

// What the directions read said: no resume yet (the API's `directions: null`), a list, or no
// answer at all.
export type DirectionsRead = "no_resume" | "ok" | "unreadable";

// The empty state with no report: "Add your resume" when there is none, "Add your resume again"
// when one is in but its report wasn't built; when the directions can't be read, the plain
// description with no button, since which one fits isn't known.
export function emptyReport(read: DirectionsRead): {
  text: string;
  link: { href: string; text: string } | null;
} {
  if (read === "no_resume") return { text: NO_REPORT, link: ADD_RESUME };
  if (read === "ok") return { text: NOT_BUILT_YET, link: ADD_RESUME_AGAIN };
  return { text: NO_REPORT, link: null };
}

// Whether the Directions and What to build next cards show: hidden only when the report is
// missing because there is no resume, so the one empty card is all a newcomer sees. A failed
// directions read still shows its own "can't be read" line.
export function showDirections(dnaOk: boolean, hasReport: boolean, read: DirectionsRead): boolean {
  return dnaOk && (hasReport || read !== "no_resume");
}

// The page's intro once there is a report.
export const CAREER_DNA_INTRO =
  "What your resume and stories show you're strongest at, and the kinds of roles your work points to.";
