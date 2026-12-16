import { randomUUID } from "node:crypto";
import { employerJobUrl } from "@northstar/domain";
import { z } from "zod";
import { endpoint } from "./endpoint.js";
import { PostingDetails } from "./linkedin-posting.js";

const postingId = z.string().regex(/^[1-9]\d{0,19}$/);
const result = z.strictObject({
  postingId,
  url: z.string().min(1).max(8192).nullable(),
  details: PostingDetails.optional(),
});
const input = z.strictObject({
  scanId: z.uuid(),
  result: result.optional(),
  stop: z.literal(true).optional(),
});
const reply = z.union([
  z.object({ state: z.enum(["wait", "done"]) }),
  z.object({ state: z.literal("next"), postingId, hasCompanyLink: z.literal(true).optional() }),
]);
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

export const LinkProgress = z.object({
  state: z.enum(["connecting", "checking", "done", "unavailable", "stopped", "paused"]),
  checked: count,
  found: count,
  enriched: count.optional(),
  ready: count.optional(),
  pending: count.optional(),
  recovery: Recovery.optional(),
});

type Ports = {
  now: () => number;
  configured: boolean;
  live: (session: string) => boolean;
  allowed: () => Promise<boolean>;
  known?: (id: string, now: Date) => Promise<string | null>;
  recover?: (context: RecoveryContext) => Promise<void>;
  next: (started: Date, now: Date) => Promise<string | null>;
  record: (
    id: string,
    url: string | null,
    now: Date,
    details?: PostingDetails,
  ) => Promise<{ linked: boolean; saved: { jobId: string } | null }>;
};
type Run = {
  id: string;
  session: string;
  started: number;
  deadline: number;
  busy: boolean;
  issued: string | null;
  known: string | null;
  controller: AbortController;
  progress: z.infer<typeof LinkProgress>;
};
const done = { ok: true, body: { state: "done" } } as const;

// A scan ID is a one-run capability. Only the initiating session POST gets it.
// The extension's key alone cannot list alerts, choose IDs or write arbitrary links.
export function createLinkScan(ports: Ports, mailRunning: () => boolean) {
  let run: Run | undefined;
  const now = ports.now;
  // Recovery of saved destinations is independent of Gmail and the Chrome
  // connection. A sign-in wall on one LinkedIn page cannot strand old links.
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
    const started = now();
    run = {
      id: randomUUID(),
      session,
      started,
      deadline: started + 10000,
      busy: false,
      issued: null,
      known: null,
      controller: new AbortController(),
      progress: { state: ports.configured ? "connecting" : "unavailable", checked: 0, found: 0 },
    };
    recover(run);
    return ports.configured ? run.id : undefined;
  }
  function chromeActive() {
    if (!run) return false;
    const { state } = run.progress;
    if (state !== "connecting" && state !== "checking") return false;
    if (
      !ports.live(run.session) ||
      now() >= run.deadline ||
      now() - run.started >= 2 * 60 * 60_000
    ) {
      run.progress.state = state === "connecting" ? "unavailable" : "stopped";
      return false;
    }
    return true;
  }
  function active() {
    const checking = chromeActive();
    if (run?.progress.recovery?.state !== "running") return checking;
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
        if (chromeActive()) run.progress.state = "stopped";
        if (run.progress.recovery?.state === "running") run.progress.recovery.state = "stopped";
      }
      return { ok: true, body: { stopped: true } };
    },
  });
  const resolve = endpoint({
    method: "POST",
    path: "/jobs/linkedin/resolve",
    auth: "extension",
    maxBodyBytes: 80 * 1024,
    input,
    output: reply,
    handler: async ({ scanId, result, stop }) => {
      const ticket = run;
      if (!ticket || ticket.id !== scanId || !chromeActive()) return done;
      if (
        ticket.busy ||
        (result && (stop || result.postingId !== ticket.issued)) ||
        (!stop && !result && ticket.issued)
      )
        return { ok: false, status: 409, error: "unexpected_result" };
      const { progress } = ticket;
      if (stop) {
        progress.state = "stopped";
        // An interrupted/redirected posting must not block every future
        // check. Leave it retryable behind IDs we haven't tried yet.
        if (
          ticket.issued &&
          (await ports.allowed().catch(() => false)) &&
          ticket === run &&
          ports.live(ticket.session)
        )
          await ports.record(ticket.issued, null, new Date(now())).catch(() => false);
        return done;
      }
      // Never disclose a stored destination to the extension. Only an issued
      // ID with a known link can supply details without a fresh Apply action.
      const reuse = result?.details && result.url === null;
      const url = result?.url ? employerJobUrl(result.url) : reuse ? ticket.known : null;
      if ((result?.url || result?.details) && !url)
        return { ok: false, status: 400, error: "invalid_company_link" };
      ticket.busy = true;
      ticket.deadline = now() + 45000;
      progress.state = "checking";
      try {
        if (!(await ports.allowed())) {
          progress.state = "paused";
          return done;
        }
        if (ticket !== run || !chromeActive()) return done;
        if (result) {
          // A concurrent employer read may have completed this job or the
          // user may have changed its destination since the ID was issued.
          const current =
            !reuse || (await ports.known?.(result.postingId, new Date(now()))) === url;
          if (ticket !== run || !chromeActive()) return done;
          const { linked, saved } = await ports.record(
            result.postingId,
            current ? url : null,
            new Date(now()),
            current ? result.details : undefined,
          );
          if (linked) progress.found++;
          if (saved) progress.enriched = (progress.enriched ?? 0) + 1;
          progress.checked++;
          ticket.issued = null;
          ticket.known = null;
        }
        // Snapshot before reading. If the last Gmail transaction commits
        // during this read, one final pass still picks up its postings.
        const importing = mailRunning();
        const next = await ports.next(new Date(ticket.started), new Date(now()));
        if (ticket !== run || !chromeActive()) return done;
        if (next) {
          const known = await ports.known?.(next, new Date(now()));
          if (ticket !== run || !chromeActive()) return done;
          ticket.issued = next;
          ticket.known = known ? employerJobUrl(known) : null;
          return {
            ok: true,
            body: {
              state: "next" as const,
              postingId: next,
              ...(ticket.known ? { hasCompanyLink: true as const } : {}),
            },
          };
        }
        if (importing) return { ok: true, body: { state: "wait" as const } };
        progress.state = "done";
        return done;
      } catch {
        progress.state = "stopped";
        return { ok: false, status: 503, error: "link_check_failed" };
      } finally {
        ticket.busy = false;
      }
    },
  });
  return { start, active, status, resolve, cancel };
}
