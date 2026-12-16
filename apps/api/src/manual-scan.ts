import { z } from "zod";
import { type createLinkScan, LinkProgress } from "./alert-link-scan.js";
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
const LiveAlert = AlertProgress.partial({ checked: true, total: true }).extend({
  listings: Count.optional(),
});
const Status = z.object({
  state: z.enum(["idle", "running", "done", "busy", "nothing_due", "failed"]),
  linkedin: z.union([LiveAlert, AlertResult]).optional(),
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

export function manualScanEndpoints(
  ports: ManualScanPorts,
  countListings: () => Promise<number | { ready: number; pending: number }>,
  links?: ReturnType<typeof createLinkScan>,
): AnyEndpoint[] {
  // A new progress object marks each committed email. Link lookups can
  // continue after Gmail finishes. Share one count per update across tabs.
  let cached:
    | { mail: Status["linkedin"]; step: string; count: ReturnType<typeof countListings> }
    | undefined;
  async function snapshot(
    retry = true,
  ): Promise<Status & { links?: z.infer<typeof LinkProgress> }> {
    const mail = ports.linkedin();
    const progress = links?.status();
    const step = progress ? `${progress.state}-${progress.checked}-${progress.enriched ?? 0}` : "";
    let counts: Awaited<ReturnType<typeof countListings>> | undefined;
    if (progress || (mail?.state === "running" && mail.checked !== undefined)) {
      if (!cached || cached.mail !== mail || cached.step !== step)
        cached = { mail, step, count: countListings() };
      const current = cached;
      counts = await current.count.catch(() => {
        if (cached === current) cached = undefined;
        return undefined;
      });
    }
    const linkedin = ports.linkedin();
    const latest = links?.status();
    const state = links?.active() ? ("running" as const) : ports.state();
    // A final write may have landed during a slow count. Don't publish a
    // terminal status with a stale total. Bound retries during busy imports.
    if (
      mail !== linkedin ||
      latest?.state !== progress?.state ||
      latest?.checked !== progress?.checked ||
      latest?.enriched !== progress?.enriched ||
      latest?.recovery?.state !== progress?.recovery?.state
    ) {
      if (retry && latest) return snapshot(false);
      return { state, linkedin, links: latest };
    }
    const listings = typeof counts === "number" ? counts : counts?.ready;
    return {
      state,
      linkedin:
        linkedin?.state === "running"
          ? { ...linkedin, listings }
          : linkedin?.state === "done" && progress && listings !== undefined
            ? { ...linkedin, listings }
            : linkedin,
      links: progress ? { ...progress, ...(typeof counts === "object" ? counts : {}) } : undefined,
    };
  }
  return [
    endpoint({
      method: "GET",
      path: "/system/manual-scan",
      auth: "session",
      input: z.object({}),
      output: Status.extend({ links: LinkProgress.optional() }),
      handler: async () => ({ ok: true, body: await snapshot() }),
    }),
    endpoint({
      method: "POST",
      path: "/system/manual-scan",
      auth: "session",
      input: z.object({}),
      output: Status.extend({ scanId: z.uuid().optional() }),
      handler: async (_, { session }) => {
        if (links?.active() || !ports.start())
          return { ok: false, status: 409, error: "scan_running" };
        cached = undefined;
        return {
          ok: true,
          body: { state: "running" as const, scanId: session ? links?.start(session) : undefined },
        };
      },
    }),
    ...(links ? [links.resolve, links.cancel] : []),
  ];
}
