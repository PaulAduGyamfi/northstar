import type { changeWorkSample, readWorkSamples } from "@northstar/db";
import { WorkSample } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

const path = "/growth/work-samples";
const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function workSampleEndpoints(ports: {
  list: () => ReturnType<typeof readWorkSamples>;
  change: (input: Parameters<typeof changeWorkSample>[2]) => ReturnType<typeof changeWorkSample>;
  refresh: () => Promise<boolean>;
}): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path,
      auth: "session",
      input: z.object({}),
      output: z.object({ items: z.array(z.object({ id: z.uuid(), sample: WorkSample })).max(50) }),
      handler: async () => {
        try {
          return { ok: true, body: { items: await ports.list() } };
        } catch {
          return unavailable;
        }
      },
    }),
    endpoint({
      method: "POST",
      path,
      auth: "session",
      input: z.discriminatedUnion("action", [
        z.strictObject({ action: z.literal("add"), requestId: z.uuid(), sample: WorkSample }),
        z.strictObject({ action: z.literal("remove"), id: z.uuid() }),
      ]),
      output: z.object({ changed: z.boolean(), careerDnaLater: z.boolean() }),
      handler: async (input) => {
        try {
          const outcome = await ports.change(input);
          if (outcome === "limit" || outcome === "duplicate" || outcome === "stale")
            return { ok: false, status: 409, error: outcome };
          const refreshed = await ports.refresh().catch(() => false);
          return { ok: true, body: { changed: outcome === "changed", careerDnaLater: !refreshed } };
        } catch {
          return unavailable;
        }
      },
    }),
  ];
}
