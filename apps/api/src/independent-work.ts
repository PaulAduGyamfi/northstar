import type {
  IndependentWorkInput,
  IndependentWorkView,
  OfficialPosition,
  SetIndependentWorkResult,
} from "@northstar/db";
import {
  formatIndependentWork,
  parseIndependentWork,
  sinceFromFacts,
  trackAtLine,
  twentySecondAnswer,
  unwritableWork,
  type WorkEntry,
} from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";

// Independent work in the app (NS-324 slice 2a, DX-010), behind Paul's session. What
// `profile work set` and `profile work show` do from the terminal, with the command's own check:
// the list is written in the work file's format and read back by `parseIndependentWork`, so the
// app can never store what the command would refuse. Titles, lines and links are Paul's own: they
// never go into an error, span or event (the write path keeps to counts).

export type IndependentWorkPorts = {
  work: () => Promise<IndependentWorkView | null>;
  setWork: (entries: IndependentWorkInput[]) => Promise<SetIndependentWorkResult>;
  // The official employment record, for the 20-second answer's "Since leaving …".
  facts: () => Promise<OfficialPosition[]>;
};

// The work file's own limits (packages/profile, independent-work.ts), checked here too so a list
// can't be huge before the parser sees it. The parser checks them again after trimming.
const MAX_ENTRIES = 10;
const MAX_LINES = 6;
const Title = z.string().max(80);
const Line = z.string().max(200);
const Month = z.string().regex(/^\d{4}-\d{2}$/);
// 10 entries of a title, a link and 6 lines, about 1,700 characters each: three bytes a character
// and room for the JSON make about 60 KB.
const WORK_MAX_BODY = 64 * 1024;

const Entry = z.object({
  title: Title,
  start: Month,
  // Null while ongoing.
  end: Month.nullable(),
  link: z.string().max(300).nullable(),
  lines: z.array(Line).max(MAX_LINES),
});

const View = z.object({
  entries: z.array(Entry),
  // The spoken answer to "what have you been doing since?", or null with no entries.
  answer: z.string().nullable(),
  // True when the newest entry's title is too long for a 20-second answer.
  answerTooLong: z.boolean(),
});

// The page's list checked the command's way: the parser's entries, or the place (1-based) of the
// first entry it refuses. Never the parser's words, which can repeat Paul's.
export function checkWork(
  entries: WorkEntry[],
): { ok: true; value: WorkEntry[] } | { ok: false; entry: number } {
  const unwritable = entries.findIndex(unwritableWork);
  if (unwritable >= 0) return { ok: false, entry: unwritable + 1 };
  const { text, firstLines } = formatIndependentWork(entries);
  const parsed = parseIndependentWork(text);
  if (!parsed.ok) {
    const first = Math.min(...parsed.error.map((p) => trackAtLine(firstLines, p.line)));
    return { ok: false, entry: first + 1 };
  }
  return { ok: true, value: parsed.value };
}

export function independentWorkEndpoints(ports: IndependentWorkPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/profile/work",
    auth: "session",
    input: z.object({}),
    output: View,
    handler: async (_input, { span }) => {
      try {
        const [work, facts] = await Promise.all([ports.work(), ports.facts()]);
        const entries = work?.entries ?? [];
        const answer = twentySecondAnswer(entries, sinceFromFacts(facts));
        return {
          ok: true,
          body: {
            entries,
            answer: answer.ok ? answer.text : null,
            answerTooLong: !answer.ok && answer.reason === "too_long",
          },
        };
      } catch (error) {
        // The class only: a database error's text can quote Paul's words.
        span.setAttribute("work.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/profile/work",
    auth: "session",
    maxBodyBytes: WORK_MAX_BODY,
    input: z.object({ entries: z.array(Entry).min(1).max(MAX_ENTRIES) }),
    output: z.object({ status: z.enum(["set", "unchanged"]), entries: z.number() }),
    handler: async ({ entries }, { span }) => {
      const checked = checkWork(entries);
      if (!checked.ok) return { ok: false, status: 400, error: `invalid_entry:${checked.entry}` };
      try {
        const r = await ports.setWork(checked.value);
        return { ok: true, body: { status: r.status, entries: r.entries } };
      } catch (error) {
        // The class only: a database error's text can quote Paul's words.
        span.setAttribute("work.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [read, save];
}
