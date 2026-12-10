import type { WaitingToSend } from "@northstar/db";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Approved, waiting to send" (NS-384 slice 2, #805), behind Paul's session: how many approved
// applications can't go out now and why, for Status and Today. A count and a fixed code only.
// bin.ts wires readWaitingToSend; tests fake it.

export type WaitingToSendPorts = { read: () => Promise<WaitingToSend> };

const Waiting = z
  .object({
    count: z.number().int().min(0),
    why: z.enum(["paused", "sending_off", "browser"]).nullable(),
  })
  .strict();

export function waitingToSendEndpoints(ports: WaitingToSendPorts): AnyEndpoint[] {
  const waiting = endpoint({
    method: "GET",
    path: "/system/waiting-to-send",
    auth: "session",
    input: z.object({}),
    output: Waiting,
    handler: async () => {
      let read: WaitingToSend;
      try {
        read = await ports.read();
      } catch {
        // Postgres down: the page says it can't check, never that nothing waits.
        return { ok: false, status: 503, error: "unavailable" };
      }
      return { ok: true, body: { count: read.count, why: read.why } };
    },
  });
  return [waiting];
}
