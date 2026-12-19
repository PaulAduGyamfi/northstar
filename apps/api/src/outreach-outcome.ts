import type { OutreachOutcome } from "@northstar/db";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// What came of writing to someone (NS-538 slice 4c-1, OUT-007): Paul records that a person he
// picked replied, referred him or introduced him, and the application's page reads them back.
// Session only, the candidate's own. Ids and the outcome only: spans carry the outcome code.

const OUTCOMES = ["replied", "referral", "intro"] as const satisfies readonly OutreachOutcome[];

export type OutreachOutcomePorts = {
  record: (
    targetId: string,
    outcome: OutreachOutcome,
  ) => Promise<"recorded" | "already" | "not_found">;
  list: (applicationId: string) => Promise<{ targetId: string; outcome: OutreachOutcome }[]>;
};

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function outreachOutcomeEndpoints(ports: OutreachOutcomePorts): AnyEndpoint[] {
  const record = endpoint({
    method: "POST",
    path: "/outreach/outcome",
    auth: "session",
    input: z.object({ targetId: z.string().uuid(), outcome: z.enum(OUTCOMES) }),
    output: z.object({ result: z.enum(["recorded", "already"]) }),
    handler: async ({ targetId, outcome }, { span }) => {
      span.setAttribute("northstar.outreach.outcome", outcome);
      try {
        const result = await ports.record(targetId, outcome);
        if (result === "not_found") return { ok: false, status: 404, error: "not_found" } as const;
        return { ok: true, body: { result } };
      } catch {
        return unavailable;
      }
    },
  });

  const list = endpoint({
    method: "GET",
    path: "/outreach/outcomes",
    auth: "session",
    input: z.object({ applicationId: z.string().uuid() }),
    output: z.object({
      outcomes: z.array(z.object({ targetId: z.string(), outcome: z.enum(OUTCOMES) })),
    }),
    handler: async ({ applicationId }) => {
      try {
        // Field by field, so nothing else a row may carry reaches the browser.
        const outcomes = (await ports.list(applicationId)).map((o) => ({
          targetId: o.targetId,
          outcome: o.outcome,
        }));
        return { ok: true, body: { outcomes } };
      } catch {
        return unavailable;
      }
    },
  });

  return [record, list];
}
