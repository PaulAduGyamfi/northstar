import { z } from "zod";

// "Add your own tracker" on the metrics page (NS-510, DX-002): the words for importing a
// spreadsheet of jobs Paul applied to before Northstar. The API checks every row by the same rules
// as the command line; a file with any bad row adds nothing. A problem comes back as a line, a
// code and one of the tracker's own column names (or an unknown column's place), so these words
// never repeat what the file holds.

export const TRACKER_HEADING = "Add your own tracker";
export const TRACKER_INTRO =
  "Kept a spreadsheet of jobs you applied to before Northstar? Save it as a CSV file and add it here.";
export const TRACKER_COLUMNS =
  "Its first row names the columns: company, role, applied_on, stage_reached and outcome.";
export const TRACKER_OPTIONAL = "It may also have outcome_on, channel and notes.";
export const TRACKER_DATES =
  "Write each date as the year, month and day, with dashes between. Notes are never read.";
export const TRACKER_REPLACES = "A new file takes the place of the one you added before.";
export const TRACKER_ACCEPT = ".csv,text/csv";
// The API's own limit is a million characters; this stops a far larger file before it is read.
export const MAX_TRACKER_BYTES = 1_000_000;
export const SENDING = "Checking your file…";
export const UNREACHABLE = "Northstar can't be reached right now. Try again in a moment.";

export const TrackerView = z.object({
  rows: z.number().int().min(0),
  allowed: z.object({
    stage_reached: z.array(z.string()),
    outcome: z.array(z.string()),
    channel: z.array(z.string()),
  }),
});
export type TrackerView = z.infer<typeof TrackerView>;

const COLUMN = z.enum([
  "company",
  "role",
  "applied_on",
  "stage_reached",
  "outcome",
  "outcome_on",
  "channel",
  "notes",
]);

export const TrackerProblem = z.object({
  line: z.number().int().min(0),
  code: z.enum([
    "missing_column",
    "unknown_column",
    "empty_name",
    "bad_date",
    "not_listed",
    "outcome_before_applied",
    "offer_needs_offer_stage",
    "no_rows",
    "too_many_rows",
  ]),
  column: COLUMN.nullable(),
  position: z.number().int().positive().nullable(),
});
export type TrackerProblem = z.infer<typeof TrackerProblem>;

export const TrackerResult = z.object({
  outcome: z.enum(["imported", "unchanged", "refused"]),
  rows: z.number().int().min(0),
  problems: z.array(TrackerProblem),
  moreProblems: z.number().int().min(0),
});
export type TrackerResult = z.infer<typeof TrackerResult>;

// How many rows Northstar holds from the tracker now.
export function rowsLine(rows: number): string {
  if (rows === 0) return "You haven't added a tracker yet.";
  return rows === 1 ? "Your tracker has 1 job in it." : `Your tracker has ${rows} jobs in it.`;
}

// One line per problem, by its line in the file. The column is the tracker's own name for it.
export function problemWords(p: TrackerProblem): string {
  const column = p.column ?? "a column";
  switch (p.code) {
    case "missing_column":
      return `The first row needs a column named ${column}.`;
    case "unknown_column":
      return `Column ${p.position ?? "?"} of the first row isn't one Northstar knows.`;
    case "empty_name":
      return `Line ${p.line}: the company or the role is empty.`;
    case "bad_date":
      return `Line ${p.line}: ${column} needs a real date: year, month and day, with dashes.`;
    case "not_listed":
      return `Line ${p.line}: ${column} holds something that isn't on its list.`;
    case "outcome_before_applied":
      return `Line ${p.line}: outcome_on comes before applied_on.`;
    case "offer_needs_offer_stage":
      return `Line ${p.line}: an offer needs stage_reached set to offer.`;
    case "no_rows":
      return "The file has no jobs under its first row.";
    case "too_many_rows":
      return "The file has more than 5,000 jobs. Split it, or keep the newest ones.";
  }
}

// What happened, from the API's answer.
export function resultLines(result: TrackerResult): string[] {
  if (result.outcome === "imported") {
    const jobs = result.rows === 1 ? "1 job" : `${result.rows} jobs`;
    return [`Added ${jobs} from your tracker.`];
  }
  if (result.outcome === "unchanged") return ["This is the same file as before. Nothing changed."];
  const more =
    result.moreProblems === 0
      ? []
      : [`There are ${result.moreProblems} more lines to fix after these.`];
  return [
    "Nothing was added. Fix these lines, then add the file again.",
    ...result.problems.map(problemWords),
    ...more,
  ];
}

// A refusal before any row was read, or a failed request, in words.
export function errorWords(status: number, error: string | undefined): string {
  if (status === 401) return "Sign in again, then add the file.";
  if (status === 503) return "Northstar couldn't save it just now. Nothing is lost. Try again.";
  if (error === "file_type") return "Pick a CSV file. In your spreadsheet, save it as CSV first.";
  if (error === "empty") return "That file is empty.";
  return "Northstar couldn't take that file. Pick another and try again.";
}

// Checked here before the file is read: a name ending in .csv and a size a tracker could be.
export function fileProblem(file: { name: string; size: number }): string | null {
  if (!file.name.toLowerCase().endsWith(".csv")) return errorWords(400, "file_type");
  if (file.size === 0) return errorWords(400, "empty");
  if (file.size > MAX_TRACKER_BYTES)
    return "That file is too big for a tracker. Keep it under 1 MB.";
  return null;
}
