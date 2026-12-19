import {
  FOOTPRINT_SITE_KEYS,
  FOOTPRINT_STATUSES,
  type FootprintEntry,
  type FootprintLinkProblem,
  footprintLinkProblem,
  footprintRows,
} from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Where recruiters can find you" (NS-555, VIS-001/002): the profile footprint checklist. Session
// only, every read and write the signed-in candidate's own, and a change is always the
// candidate's. bin.ts wires packages/db, tests fake it. A link is the candidate's own profile
// address: never in a log, span or error, and a refusal names a code, never the link.

export type FootprintPorts = {
  read: () => Promise<FootprintEntry[]>;
  save: (
    entry: FootprintEntry,
  ) => Promise<{ ok: true; saved: boolean } | { ok: false; problem: FootprintLinkProblem }>;
};

const Site = z.enum(FOOTPRINT_SITE_KEYS as [string, ...string[]]);
const Status = z.enum(FOOTPRINT_STATUSES);

const Row = z.object({
  site: Site,
  status: Status,
  link: z.string().nullable(),
  setAndForget: z.boolean(),
  priority: z.number().int(),
});

// Only shaped here: footprintLinkProblem (and the writer, again) decides what is valid.
const Input = z.object({
  site: Site,
  status: Status,
  link: z.string().max(2000).nullable(),
});

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function footprintEndpoints(ports: FootprintPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/profile/footprint",
    auth: "session",
    input: z.object({}),
    output: z.object({ rows: z.array(Row) }),
    handler: async () => {
      try {
        return { ok: true, body: { rows: footprintRows(await ports.read()) } };
      } catch {
        return unavailable;
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/profile/footprint",
    auth: "session",
    input: Input,
    output: z.object({ saved: z.boolean() }),
    handler: async (input) => {
      const entry = input as FootprintEntry;
      // A blank link on a missing site means no link; anything else is checked as typed.
      const link = entry.status === "missing" && entry.link?.trim() === "" ? null : entry.link;
      const problem = footprintLinkProblem(entry.site, entry.status, link);
      if (problem !== null) return { ok: false, status: 400, error: `invalid:${problem}` };
      let result: Awaited<ReturnType<FootprintPorts["save"]>>;
      try {
        result = await ports.save({ ...entry, link });
      } catch {
        return unavailable;
      }
      if (!result.ok) return { ok: false, status: 400, error: `invalid:${result.problem}` };
      return { ok: true, body: { saved: result.saved } };
    },
  });

  return [read, save];
}
