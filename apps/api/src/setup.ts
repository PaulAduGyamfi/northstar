import type { SetupFacts } from "@northstar/db";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// What's set up, for the first-run checklist on Today (NS-297, #506), behind Paul's session.
// Read-only, and yes or no only: never a value, id or count leaves this route, so the page can
// show only which steps are done. bin.ts wires readSetupFacts; tests fake it.

export type SetupPorts = { read: () => Promise<SetupFacts> };

// Exactly these eight booleans, in this order; `strict` refuses anything the read adds later.
const Setup = z
  .object({
    resume: z.boolean(),
    contact: z.boolean(),
    factualAnswers: z.boolean(),
    preferences: z.boolean(),
    watchedBoard: z.boolean(),
    notifications: z.boolean(),
    running: z.boolean(),
    googleWorking: z.boolean(),
  })
  .strict();

export function setupEndpoints(ports: SetupPorts): AnyEndpoint[] {
  const setup = endpoint({
    method: "GET",
    path: "/setup",
    auth: "session",
    input: z.object({}),
    output: Setup,
    handler: async () => {
      let facts: SetupFacts;
      try {
        facts = await ports.read();
      } catch {
        // Postgres down: the page says it can't check right now, never that nothing is set up.
        return { ok: false, status: 503, error: "unavailable" };
      }
      // Field by field, so nothing the read adds later can reach the page.
      return {
        ok: true,
        body: {
          resume: facts.resume,
          contact: facts.contact,
          factualAnswers: facts.factualAnswers,
          preferences: facts.preferences,
          watchedBoard: facts.watchedBoard,
          notifications: facts.notifications,
          running: facts.running,
          googleWorking: facts.googleWorking,
        },
      };
    },
  });
  return [setup];
}
