import { z } from "zod";
import { endpoint } from "./endpoint.js";

const count = z.int().nonnegative();
const Recovery = z.object({
  state: z.enum(["running", "done", "stopped", "failed", "paused"]),
  checked: count,
  added: count,
});

export type RecoveryContext = {
  signal: AbortSignal;
  allowed: () => Promise<boolean>;
  report: (added: boolean) => void;
};

// What a manual scan's link step reports. Since NS-476 (ADR-0076) nothing reads LinkedIn in the
// background, so the only work left is recovery: reading a saved, validated employer posting
// (ADR-0070). `pending` counts imports that still need a link or details, which the user fills by
// saving the posting from a tab they have open.
export const LinkProgress = z.object({
  state: z.literal("done"),
  enriched: count.optional(),
  ready: count.optional(),
  pending: count.optional(),
  recovery: Recovery.optional(),
});

type Ports = {
  now: () => number;
  live: (session: string) => boolean;
  allowed: () => Promise<boolean>;
  recover?: (context: RecoveryContext) => Promise<void>;
};
type Run = {
  session: string;
  started: number;
  controller: AbortController;
  progress: z.infer<typeof LinkProgress>;
};

// One run per manual scan, owned by the session that started it. Recovery never starts on a
// schedule, and only that session can stop it.
export function createLinkScan(ports: Ports) {
  let run: Run | undefined;
  const now = ports.now;
  function recover(ticket: Run) {
    if (!ports.recover) return;
    const signal = ticket.controller.signal;
    const progress: z.infer<typeof Recovery> = { state: "running", checked: 0, added: 0 };
    ticket.progress.recovery = progress;
    const current = () =>
      ticket === run &&
      !signal.aborted &&
      ports.live(ticket.session) &&
      now() - ticket.started < 2 * 60 * 60_000;
    void ports
      .recover({
        signal,
        async allowed() {
          if (!current()) return false;
          if (!(await ports.allowed())) {
            progress.state = "paused";
            return false;
          }
          return current() && progress.state === "running";
        },
        report(added) {
          if (!current()) return;
          progress.checked++;
          if (added) {
            progress.added++;
            ticket.progress.enriched = (ticket.progress.enriched ?? 0) + 1;
          }
        },
      })
      .then(() => {
        if (progress.state === "running") progress.state = current() ? "done" : "stopped";
      })
      .catch(() => {
        if (progress.state === "running") progress.state = current() ? "failed" : "stopped";
      });
  }
  function start(session: string) {
    run?.controller.abort();
    run = {
      session,
      started: now(),
      controller: new AbortController(),
      progress: { state: "done" },
    };
    recover(run);
  }
  function active() {
    if (run?.progress.recovery?.state !== "running") return false;
    if (!ports.live(run.session) || now() - run.started >= 2 * 60 * 60_000) {
      run.controller.abort();
      run.progress.recovery.state = "stopped";
      return false;
    }
    return true;
  }
  function status(): z.infer<typeof LinkProgress> | undefined {
    active();
    if (!run) return undefined;
    const { recovery, ...links } = run.progress;
    return recovery ? { ...links, recovery: { ...recovery } } : links;
  }
  const cancel = endpoint({
    method: "POST",
    path: "/system/manual-scan/stop-links",
    auth: "session",
    input: z.strictObject({}),
    output: z.object({ stopped: z.boolean() }),
    handler: async (_, { session }) => {
      if (run && session !== run.session) return { ok: false, status: 403, error: "wrong_session" };
      if (run) {
        run.controller.abort();
        if (run.progress.recovery?.state === "running") run.progress.recovery.state = "stopped";
      }
      return { ok: true, body: { stopped: true } };
    },
  });
  return { start, active, status, cancel };
}
