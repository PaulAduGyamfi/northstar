import type { Watch, WatchInput } from "@northstar/db";
import { detectBoard } from "@northstar/sources";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Companies to watch" on Settings (NS-298 slice 3, SRC-002/SRC-013): the job boards Northstar
// checks on their own schedule. Session only, and every change is Paul's. A pasted link is checked
// by `detectBoard`, the same check as `jobs watch add`, so the page can watch nothing the command
// would refuse. Feeds (`--feed`) stay with the command: a careers page saved as a feed would only
// fail. bin.ts wires packages/db, tests fake it.

export type WatchPorts = {
  list: () => Promise<Watch[]>;
  add: (watch: WatchInput) => Promise<{ status: "added" | "exists"; id: string }>;
  remove: (id: string) => Promise<boolean>;
  retry: (id: string) => Promise<boolean>;
  // Whether finding new companies is on: the `source:discovery` switch (NS-330 slice 4), which
  // pauses both kinds of automatic discovery. Flipped through POST /system/kill-switches.
  discoveryOn: () => Promise<boolean>;
  now: () => Date;
};

const Kind = z.string();
const WatchView = z.object({
  id: z.string(),
  // The board's kind (`greenhouse`, `hn_hiring`, `feed`, …) and its own name or address.
  kind: Kind,
  board: z.string(),
  tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  status: z.enum(["ok", "backing_off", "quarantined"]),
  // Whole minutes since the board was last read, by the API's clock; null before the first read.
  droppedPostings: z.number().int().positive().optional(),
  lastReadMinutesAgo: z.number().int().nonnegative().nullable(),
  jobsFound: z.number().int().nonnegative(),
  // Northstar added it by itself from a link in a saved posting (NS-317), not Paul.
  foundByNorthstar: z.boolean(),
});

// Whole minutes from `then` to `now`, never negative.
const minutesSince = (then: Date, now: Date) =>
  Math.max(0, Math.floor((now.getTime() - then.getTime()) / 60_000));

const view = (w: Watch, now: Date): z.infer<typeof WatchView> => ({
  id: w.id,
  kind: w.ats,
  board: w.board,
  tier: w.tier,
  status: w.status,
  ...(w.droppedPostings ? { droppedPostings: w.droppedPostings } : {}),
  lastReadMinutesAgo: w.lastSuccessAt ? minutesSince(w.lastSuccessAt, now) : null,
  jobsFound: w.jobsFound,
  foundByNorthstar: w.origin === "northstar",
});

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;
const notFound = { ok: false, status: 404, error: "not_found" } as const;
const Id = z.object({ id: z.string().uuid() });

export function watchEndpoints(ports: WatchPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/settings/companies",
    auth: "session",
    input: z.object({}),
    output: z.object({
      watches: z.array(WatchView),
      // How many of them Northstar found by itself (NS-330 slice 4).
      foundCount: z.number().int().nonnegative(),
      discoveryOn: z.boolean(),
    }),
    handler: async () => {
      let watches: Watch[];
      let discoveryOn: boolean;
      try {
        [watches, discoveryOn] = await Promise.all([ports.list(), ports.discoveryOn()]);
      } catch {
        return unavailable;
      }
      const now = ports.now();
      return {
        ok: true,
        body: {
          watches: watches.map((w) => view(w, now)),
          foundCount: watches.filter((w) => w.origin === "northstar").length,
          discoveryOn,
        },
      };
    },
  });

  const add = endpoint({
    method: "POST",
    path: "/settings/companies/add",
    auth: "session",
    // The link as pasted, and how often to check: 1 every 10 min, 2 every 20, 3 hourly.
    input: z.object({
      url: z.string().max(2000),
      tier: z.union([z.literal(1), z.literal(2), z.literal(3)]),
    }),
    output: z.object({ status: z.enum(["added", "exists"]) }),
    handler: async ({ url, tier }) => {
      const target = detectBoard(url);
      // Not a board `jobs watch add` would take: a fixed code, never the link back.
      if (!target) return { ok: false, status: 400, error: "not_a_board" };
      try {
        const r = await ports.add({ ats: target.ats, board: target.board, url: target.url, tier });
        return { ok: true, body: { status: r.status } };
      } catch {
        return unavailable;
      }
    },
  });

  // Stop watching a board, or put a board that stopped after failed tries back: both by id, the
  // candidate's own only (the write path scopes them).
  const change = (path: string, run: (id: string) => Promise<boolean>) =>
    endpoint({
      method: "POST",
      path,
      auth: "session",
      input: Id,
      output: z.object({ done: z.literal(true) }),
      handler: async ({ id }) => {
        let done: boolean;
        try {
          done = await run(id);
        } catch {
          return unavailable;
        }
        return done ? { ok: true, body: { done: true as const } } : notFound;
      },
    });

  return [
    list,
    add,
    change("/settings/companies/remove", (id) => ports.remove(id)),
    change("/settings/companies/retry", (id) => ports.retry(id)),
  ];
}
