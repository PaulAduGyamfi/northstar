import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Use my plain email on applications" on Your details (NS-479): whether application forms get
// Paul's stored address as it is, or with the application's own `+ns-` tag (the default). Session
// only, and the choice is always his. bin.ts wires packages/db's `readPlainEmail` and
// `setPlainEmail`; tests fake them. The answer is a yes or no only, never the address.

export type PlainEmailPorts = {
  read: () => Promise<boolean>;
  save: (on: boolean) => Promise<{ saved: boolean }>;
};

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

export function plainEmailEndpoints(ports: PlainEmailPorts): AnyEndpoint[] {
  const read = endpoint({
    method: "GET",
    path: "/settings/plain-email",
    auth: "session",
    input: z.object({}),
    output: z.object({ on: z.boolean() }),
    handler: async () => {
      try {
        return { ok: true, body: { on: await ports.read() } };
      } catch {
        return unavailable;
      }
    },
  });

  const save = endpoint({
    method: "POST",
    path: "/settings/plain-email",
    auth: "session",
    input: z.object({ on: z.boolean() }),
    output: z.object({ saved: z.boolean() }),
    handler: async ({ on }) => {
      try {
        return { ok: true, body: await ports.save(on) };
      } catch {
        return unavailable;
      }
    },
  });

  return [read, save];
}
