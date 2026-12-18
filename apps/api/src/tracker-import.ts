import { createHash } from "node:crypto";
import { funnelSchema, type ManualRowInput } from "@northstar/db";
import { parseTrackerProblems, TRACKER_CODES } from "@northstar/funnel";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { uploadName } from "./resume-upload.js";

// "Add your own tracker" on the metrics page (NS-510, DX-002): Paul's tracker export as a CSV,
// checked by `funnel import`'s own rules (`parseTrackerProblems`), and stored through the same
// write path (`setManualRows`) only when every row passes: a file with any bad row stores nothing.
// Session only. A refusal names each problem by its line, a fixed code and one of the tracker's
// own column names (or an unknown column's place): never a value, a header from the file or the
// file's name. bin.ts wires packages/db, tests fake it.

// A tracker of a few thousand rows is well under this; anything larger isn't a tracker export.
export const MAX_TRACKER_CHARS = 1_000_000;
const TRACKER_MAX_BODY = MAX_TRACKER_CHARS * 4 + 4096;
// The page lists at most this many problems; the rest are counted.
export const MAX_PROBLEMS_SHOWN = 50;

export type TrackerImportPorts = {
  // How many rows the current import holds (0 before any).
  rows: () => Promise<number>;
  save: (input: {
    fileSha256: string;
    rows: ManualRowInput[];
  }) => Promise<{ status: "imported" | "unchanged"; rows: number }>;
};

const COLUMNS = [
  "company",
  "role",
  "applied_on",
  "stage_reached",
  "outcome",
  "outcome_on",
  "channel",
  "notes",
] as const;

export const TrackerProblemBody = z.object({
  line: z.number().int().min(0),
  code: z.enum(TRACKER_CODES),
  column: z.enum(COLUMNS).nullable(),
  position: z.number().int().positive().nullable(),
});

export const TrackerImportBody = z.object({
  outcome: z.enum(["imported", "unchanged", "refused"]),
  rows: z.number().int().min(0),
  problems: z.array(TrackerProblemBody).max(MAX_PROBLEMS_SHOWN),
  moreProblems: z.number().int().min(0),
});

const Upload = z.object({
  fileName: z.string().min(1).max(255),
  text: z.string().max(MAX_TRACKER_CHARS),
});

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function trackerImportEndpoints(ports: TrackerImportPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/pipeline/tracker",
    auth: "session",
    input: z.object({}),
    output: z.object({
      rows: z.number().int().min(0),
      // The values each listed column may hold, from the tracker's own lists, so the page never
      // keeps a copy of its own.
      allowed: z.object({
        stage_reached: z.array(z.string()),
        outcome: z.array(z.string()),
        channel: z.array(z.string()),
      }),
    }),
    handler: async () => {
      try {
        const allowed = {
          stage_reached: [...funnelSchema.FUNNEL_STAGES],
          outcome: [...funnelSchema.FUNNEL_OUTCOMES],
          channel: [...funnelSchema.CHANNELS],
        };
        return { ok: true, body: { rows: await ports.rows(), allowed } };
      } catch {
        return unavailable;
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/pipeline/tracker",
    auth: "session",
    maxBodyBytes: TRACKER_MAX_BODY,
    input: Upload,
    output: TrackerImportBody,
    handler: async ({ fileName, text }, { span }) => {
      const refuse = (error: string) => {
        span.setAttribute("northstar.tracker.outcome", error);
        return { ok: false as const, status: 400 as const, error };
      };
      const name = uploadName(fileName);
      if (name === null) return refuse("file_name");
      // `funnel import` reads a CSV; a spreadsheet saved another way would read as nonsense.
      if (!name.toLowerCase().endsWith(".csv")) return refuse("file_type");
      if (text.trim() === "") return refuse("empty");
      const parsed = parseTrackerProblems(text);
      if (!parsed.ok) {
        span.setAttribute("northstar.tracker.outcome", "refused");
        span.setAttribute("northstar.tracker.problems", parsed.error.length);
        const problems = parsed.error
          .slice(0, MAX_PROBLEMS_SHOWN)
          .map(({ line, code, column, position }) => ({ line, code, column, position }));
        return {
          ok: true,
          body: {
            outcome: "refused" as const,
            rows: 0,
            problems,
            moreProblems: parsed.error.length - problems.length,
          },
        };
      }
      try {
        // The same hash `funnel import` keeps, so the same file again changes nothing either way.
        const fileSha256 = createHash("sha256").update(text).digest("hex");
        const result = await ports.save({ fileSha256, rows: parsed.value });
        span.setAttribute("northstar.tracker.outcome", result.status);
        span.setAttribute("northstar.tracker.rows", result.rows);
        return {
          ok: true,
          body: { outcome: result.status, rows: result.rows, problems: [], moreProblems: 0 },
        };
      } catch {
        return unavailable;
      }
    },
  });

  return [read, save];
}
