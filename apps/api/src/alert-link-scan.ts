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
  z.object({ state: z.literal("next"), postingId }),
]);
const count = z.int().nonnegative();
export const LinkProgress = z.object({
  state: z.enum(["connecting", "checking", "done", "unavailable", "stopped", "paused"]),
  checked: count,
  found: count,
  enriched: count.optional(),
  ready: count.optional(),
  pending: count.optional(),
});

type Ports = {
  now: () => number;
  configured: boolean;
  live: (session: string) => boolean;
  allowed: () => Promise<boolean>;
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
  progress: z.infer<typeof LinkProgress>;
};
const done = { ok: true, body: { state: "done" } } as const;

// A scan ID is a one-run capability. Only the initiating session POST gets it.
// The extension's key alone cannot list alerts, choose IDs or write arbitrary links.
export function createLinkScan(ports: Ports, mailRunning: () => boolean) {
  let run: Run | undefined;
  const now = ports.now;
  function start(session: string) {
    const started = now();
    run = {
      id: randomUUID(),
      session,
      started,
      deadline: started + 10000,
      busy: false,
      issued: null,
      progress: { state: ports.configured ? "connecting" : "unavailable", checked: 0, found: 0 },
    };
    return ports.configured ? run.id : undefined;
  }
  function active() {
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
  function status() {
    active();
    return run ? { ...run.progress } : undefined;
  }
  const resolve = endpoint({
    method: "POST",
    path: "/jobs/linkedin/resolve",
    auth: "extension",
    maxBodyBytes: 80 * 1024,
    input,
    output: reply,
    handler: async ({ scanId, result, stop }) => {
      const ticket = run;
      if (!ticket || ticket.id !== scanId || !active()) return done;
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
      const url = result?.url ? employerJobUrl(result.url) : null;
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
        if (ticket !== run || !active()) return done;
        if (result) {
          const { linked, saved } = await ports.record(
            result.postingId,
            url,
            new Date(now()),
            result.details,
          );
          if (linked) progress.found++;
          if (saved) progress.enriched = (progress.enriched ?? 0) + 1;
          progress.checked++;
          ticket.issued = null;
        }
        // Snapshot before reading. If the last Gmail transaction commits
        // during this read, one final pass still picks up its postings.
        const importing = mailRunning();
        const next = await ports.next(new Date(ticket.started), new Date(now()));
        if (ticket !== run || !active()) return done;
        if (next) {
          ticket.issued = next;
          return { ok: true, body: { state: "next" as const, postingId: next } };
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
  return { start, active, status, resolve };
}
