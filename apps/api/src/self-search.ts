import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { errorClassOf } from "./prefill.js";

// "Search yourself" (NS-561, VIS-005) on the footprint page: when the candidate last searched for
// their own name, whether it is time again, and their "I looked". Session only, the signed-in
// candidate's own. Northstar never runs the search (ADR-0003, ADR-0077): the page only opens it
// for the candidate, and nothing about the results is sent here or stored.

// How often the page suggests looking again.
export const SELF_SEARCH_EVERY_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

export type SelfSearchPorts = {
  last: () => Promise<Date | null>;
  record: () => Promise<void>;
  now: () => Date;
};

// Time again with no check yet, or once the last one is over SELF_SEARCH_EVERY_DAYS old.
export function selfSearchDue(last: Date | null, now: Date): boolean {
  return last === null || now.getTime() - last.getTime() > SELF_SEARCH_EVERY_DAYS * DAY_MS;
}

export function selfSearchEndpoints(ports: SelfSearchPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/profile/self-search",
    auth: "session",
    input: z.object({}),
    output: z.object({ lastCheckedAt: z.string().nullable(), due: z.boolean() }),
    handler: async (_input, { span }) => {
      try {
        const last = await ports.last();
        return {
          ok: true,
          body: {
            lastCheckedAt: last === null ? null : last.toISOString(),
            due: selfSearchDue(last, ports.now()),
          },
        };
      } catch (error) {
        span.setAttribute("self_search.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const record = endpoint({
    method: "POST",
    path: "/profile/self-search",
    auth: "session",
    input: z.object({}),
    output: z.object({ recorded: z.literal(true) }),
    handler: async (_input, { span }) => {
      try {
        await ports.record();
        return { ok: true, body: { recorded: true as const } };
      } catch (error) {
        span.setAttribute("self_search.error", errorClassOf(error));
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [read, record];
}
