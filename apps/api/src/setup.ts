import type { SetupFacts } from "@northstar/db";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// What's set up, for the first-run checklist on Today (NS-297, #506), behind Paul's session.
// Read-only, and yes or no only: never a value, id or count leaves this route, so the page can
// show only which steps are done. bin.ts wires readSetupFacts; tests fake it.

export type SetupPorts = {
  read: () => Promise<SetupFacts>;
  // Whether a real Claude key is set (NS-377): bin.ts reads it with `isRealKey`, never the key.
  claudeKey: boolean;
};

// A key that is set and isn't the .env.example placeholder, by `pnpm beta:check`'s own rule
// (trimmed, and no `change-me` in it), so Today and the check agree. Only the yes or no leaves.
export function isRealKey(key: string | undefined): boolean {
  const value = key?.trim() ?? "";
  return value !== "" && !value.includes("change-me");
}

// Exactly these booleans, in this order; `strict` refuses anything the read adds later.
const Setup = z
  .object({
    resume: z.boolean(),
    contact: z.boolean(),
    address: z.boolean(),
    factualAnswers: z.boolean(),
    preferences: z.boolean(),
    companySource: z.boolean(),
    notifications: z.boolean(),
    running: z.boolean(),
    googleWorking: z.boolean(),
    googleConnected: z.boolean(),
    // What still stops an application from going out (NS-377).
    findingJobs: z.boolean(),
    preparing: z.boolean(),
    sending: z.boolean(),
    browserReady: z.boolean(),
    sendingUnpaused: z.boolean(),
    claudeKey: z.boolean(),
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
          address: facts.address,
          factualAnswers: facts.factualAnswers,
          preferences: facts.preferences,
          companySource: facts.companySource,
          notifications: facts.notifications,
          running: facts.running,
          googleWorking: facts.googleWorking,
          googleConnected: facts.googleConnected,
          findingJobs: facts.findingJobs,
          preparing: facts.preparing,
          sending: facts.sending,
          browserReady: facts.browserReady,
          sendingUnpaused: facts.sendingUnpaused,
          claudeKey: ports.claudeKey,
        },
      };
    },
  });
  return [setup];
}
