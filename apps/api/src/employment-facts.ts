import type { OfficialPosition, SetFactsResult, SourceRole } from "@northstar/db";
import { formatOfficialRecord, parseOfficialRecord, unwritablePosition } from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";

// Paul's official employment record in the app (NS-324 slice 2b, DX-011), behind his session.
// What `profile facts set` does from the terminal, with the command's own check: the list is
// written in the record file's format and read back by `parseOfficialRecord`, so the app can never
// store what the command would refuse. Employers, titles and dates are Paul's facts: they never go
// into an error, span or event (the write path keeps to a count).

export type EmploymentFactsPorts = {
  facts: () => Promise<OfficialPosition[]>;
  resumeRoles: () => Promise<SourceRole[] | null>;
  setFacts: (positions: OfficialPosition[]) => Promise<SetFactsResult>;
};

// Generous caps so a list can't be huge before the parser sees it; the file has no limits of its
// own beyond one position a line.
const MAX_POSITIONS = 50;
const Text = z.string().max(200);
const Day = z.string().regex(/^\d{4}-\d{2}(-\d{2})?$/);
// 50 positions of two 200-character texts and two dates, three bytes a character and the JSON
// around them: about 70 KB.
const FACTS_MAX_BODY = 128 * 1024;

const Position = z.object({
  employer: Text,
  title: Text,
  start: Day,
  // Null while Paul still works there.
  end: Day.nullable(),
});
type Position = z.infer<typeof Position>;

// What GET answers: the stored record as it is. A record `profile facts set` stored may hold a name
// past the page's caps, and an answer the output check refused would lock Paul out of the page.
const StoredPosition = z.object({
  employer: z.string(),
  title: z.string(),
  start: z.string(),
  end: z.string().nullable(),
});

const toOfficial = (p: Position): OfficialPosition => ({
  employer: p.employer,
  title: p.title,
  startDate: p.start,
  endDate: p.end,
  current: p.end === null,
});

const fromOfficial = (p: OfficialPosition): Position => ({
  employer: p.employer,
  title: p.title,
  start: p.startDate,
  end: p.current ? null : p.endDate,
});

// The page's list checked the command's way: the parser's positions, or the place (1-based) of the
// first position it refuses. Never the parser's words, which can repeat Paul's.
export function checkFacts(
  positions: Position[],
): { ok: true; value: OfficialPosition[] } | { ok: false; position: number } {
  const official = positions.map(toOfficial);
  const unwritable = official.findIndex(unwritablePosition);
  if (unwritable >= 0) return { ok: false, position: unwritable + 1 };
  // One position a line, so a problem's line number is its position.
  const parsed = parseOfficialRecord(formatOfficialRecord(official));
  if (!parsed.ok) {
    return { ok: false, position: Math.max(1, Math.min(...parsed.error.map((e) => e.line))) };
  }
  // A position the parser dropped (it shouldn't: comments and blanks are refused above) would
  // silently shrink the record, so a count that differs is refused too.
  if (parsed.value.length !== official.length) return { ok: false, position: 1 };
  return { ok: true, value: parsed.value };
}

export function employmentFactsEndpoints(ports: EmploymentFactsPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/profile/facts",
    auth: "session",
    input: z.object({}),
    output: z.object({
      positions: z.array(StoredPosition),
      resumeDraft: z.array(StoredPosition).optional(),
    }),
    handler: async (_input, { span }) => {
      try {
        const positions = (await ports.facts()).map(fromOfficial);
        if (positions.length) return { ok: true, body: { positions } };
        // Keep extracted roles separate from the confirmed record. A missing end
        // month is blank, since null would mark the job as current.
        const roles = await ports.resumeRoles();
        const resumeDraft = roles?.map((role) => ({
          employer: role.employer,
          title: role.title,
          start: role.startMonth ?? "",
          end: role.current ? null : (role.endMonth ?? ""),
        }));
        return { ok: true, body: { positions, ...(resumeDraft?.length ? { resumeDraft } : {}) } };
      } catch (error) {
        // The class only: a database error's text can quote Paul's facts.
        span.setAttribute("facts.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/profile/facts",
    auth: "session",
    maxBodyBytes: FACTS_MAX_BODY,
    input: z.object({ positions: z.array(Position).min(1).max(MAX_POSITIONS) }),
    output: z.object({ status: z.enum(["set", "unchanged"]), positions: z.number() }),
    handler: async ({ positions }, { span }) => {
      const checked = checkFacts(positions);
      if (!checked.ok) {
        return { ok: false, status: 400, error: `invalid_position:${checked.position}` };
      }
      try {
        const r = await ports.setFacts(checked.value);
        return { ok: true, body: { status: r.status, positions: r.positions } };
      } catch (error) {
        // The class only: a database error's text can quote Paul's facts.
        span.setAttribute("facts.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [read, save];
}
