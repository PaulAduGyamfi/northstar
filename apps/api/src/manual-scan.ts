import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

export type ManualScanPorts = {
  start: () => boolean;
  state: () => "idle" | "running" | "done" | "busy" | "nothing_due" | "failed";
};

const Status = z.object({
  state: z.enum(["idle", "running", "done", "busy", "nothing_due", "failed"]),
});

// A user requested pass uses the same CLI poll and lease as the background worker.
export function manualScanEndpoints(ports: ManualScanPorts): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path: "/system/manual-scan",
      auth: "session",
      input: z.object({}),
      output: Status,
      handler: async () => ({ ok: true, body: { state: ports.state() } }),
    }),
    endpoint({
      method: "POST",
      path: "/system/manual-scan",
      auth: "session",
      input: z.object({}),
      output: Status,
      handler: async () => {
        if (!ports.start()) return { ok: false, status: 409, error: "scan_running" };
        return { ok: true, body: { state: "running" as const } };
      },
    }),
  ];
}
