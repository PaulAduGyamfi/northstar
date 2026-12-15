import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

const Count = z.int().nonnegative();
const Progress = z.object({ checked: Count, total: Count });
export const AlertResult = z.union([
  Progress.extend({ state: z.literal("done"), listings: Count }),
  z.object({
    state: z.enum(["failed", "connect", "reconnect", "setup", "reads_paused", "feeds_paused"]),
  }),
]);
export type AlertResult = z.infer<typeof AlertResult>;
export const AlertProgress = Progress.extend({ state: z.literal("running") });
const Status = z.object({
  state: z.enum(["idle", "running", "done", "busy", "nothing_due", "failed"]),
  linkedin: z
    .union([AlertProgress.partial({ checked: true, total: true }), AlertResult])
    .optional(),
});
type Status = z.infer<typeof Status>;
export type BoardResult = Exclude<Status["state"], "idle" | "running">;
export type Progress = z.infer<typeof Progress>;

export type ManualScanPorts = {
  start: () => boolean;
  state: () => Status["state"];
  linkedin: () => Status["linkedin"];
};

// Neither a busy board lease nor a failed Gmail request should hide the other
// result. Hold the single-flight check until both independent reads have settled.
export function createManualScan(
  boards: () => Promise<BoardResult>,
  alerts: (progress: (counts: Progress) => void) => Promise<AlertResult>,
) {
  let state: Status["state"] = "idle";
  let linkedin: Status["linkedin"];
  async function checkAlerts() {
    try {
      linkedin = await alerts(({ checked, total }) => {
        linkedin = { state: "running", checked, total };
      });
    } catch {
      linkedin = { state: "failed" };
    }
  }
  return {
    state: () => state,
    linkedin: () => linkedin,
    start() {
      if (state === "running") return false;
      state = "running";
      linkedin = { state: "running" };
      const poll = Promise.resolve()
        .then(boards)
        .catch(() => "failed" as const);
      void Promise.all([poll, checkAlerts()]).then(([result]) => {
        state = result;
      });
      return true;
    },
  };
}

export function manualScanEndpoints(ports: ManualScanPorts): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path: "/system/manual-scan",
      auth: "session",
      input: z.object({}),
      output: Status,
      handler: async () => ({
        ok: true,
        body: { state: ports.state(), linkedin: ports.linkedin() },
      }),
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
