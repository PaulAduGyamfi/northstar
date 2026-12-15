import type { StoredFeatures } from "@northstar/db";
import {
  effectiveFeature,
  FEATURE_KEYS,
  type FeatureKey,
  isWorkerLoop,
  LOOP_OUTCOMES,
  LOOP_SPECS,
  type LoopOutcome,
  WORKER_LOOPS,
  type WorkerLoop,
} from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// What runs in the background (NS-351 slice 3), for the Status page: each of the worker's loops,
// how often it runs, whether its setting is on, and its last pass. Read-only and session only.
// bin.ts wires packages/db, tests fake it.

// One loop's newest pass, as stored: its age is on the database's clock, so the browser never
// compares clocks.
export type LoopPass = { loop: string; outcome: LoopOutcome; minutesAgo: number };

export type LoopsPorts = {
  // Each setting's own environment text, the starting setting (featureEnvText).
  envText: Partial<Record<FeatureKey, string>>;
  readFeatures: () => Promise<StoredFeatures>;
  readLastBoardScan: () => Promise<string | null>;
  readPasses: () => Promise<LoopPass[]>;
};

const Loop = z.object({
  key: z.enum(WORKER_LOOPS),
  everyMinutes: z.number().int().min(1),
  // The feature setting a pass reads, with its value in effect; null for a loop with none.
  setting: z.object({ key: z.enum(FEATURE_KEYS), on: z.boolean() }).nullable(),
  // Null until the loop has run once.
  lastPass: z
    .object({ outcome: z.enum(LOOP_OUTCOMES), minutesAgo: z.number().int().min(0) })
    .nullable(),
});
const View = z.object({ lastBoardScan: z.string().datetime().nullable(), loops: z.array(Loop) });
export type LoopsView = z.infer<typeof View>;

// Every loop in catalog order, with its newest pass; a stored row for a loop the catalog doesn't
// know is left out, never shown as its code.
export function loopsView(
  envText: LoopsPorts["envText"],
  stored: StoredFeatures,
  passes: LoopPass[],
  lastBoardScan: string | null = null,
): LoopsView {
  const newest = new Map<WorkerLoop, LoopPass>();
  for (const pass of passes) {
    if (!isWorkerLoop(pass.loop)) continue;
    const seen = newest.get(pass.loop);
    if (!seen || pass.minutesAgo < seen.minutesAgo) newest.set(pass.loop, pass);
  }
  return {
    lastBoardScan,
    loops: WORKER_LOOPS.map((key) => {
      const spec = LOOP_SPECS[key];
      const pass = newest.get(key);
      return {
        key,
        everyMinutes: spec.everyMinutes,
        setting:
          spec.setting === null
            ? null
            : {
                key: spec.setting,
                on:
                  effectiveFeature(spec.setting, stored[spec.setting], envText[spec.setting])
                    .value === true,
              },
        lastPass: pass
          ? { outcome: pass.outcome, minutesAgo: Math.max(0, Math.floor(pass.minutesAgo)) }
          : null,
      };
    }),
  };
}

export function loopsEndpoints(ports: LoopsPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/system/loops",
    auth: "session",
    input: z.object({}),
    output: View,
    handler: async () => {
      // Either read failing makes the whole list unreadable: Status never guesses a loop is off.
      try {
        const [stored, passes, scan] = await Promise.all([
          ports.readFeatures(),
          ports.readPasses(),
          ports.readLastBoardScan(),
        ]);
        return { ok: true, body: loopsView(ports.envText, stored, passes, scan) };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [read];
}
