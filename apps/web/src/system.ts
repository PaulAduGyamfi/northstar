import { z } from "zod";
import { JobFit } from "./job-fit";
import { SESSION_COOKIE } from "./session";

// The System Health page, the health dot and the live feed (NS-153): the API's answers and the
// plain decisions made from them. The web app holds no secret: it forwards Paul's session cookie
// to the API and shows what comes back.

const Health = z.enum(["healthy", "degraded", "down"]);

export const HealthBody = z.object({
  overall: Health,
  subsystems: z.array(
    z.object({
      subsystem: z.string(),
      kind: z.enum(["dependency", "switch", "board", "worker", "connection", "setup"]),
      health: Health,
      reason: z.string(),
      retryAt: z.string().nullable(),
      // Why the sending pool stopped (NS-367), on that part only; the API's own two codes.
      cause: z.enum(["start_failed", "setting_unreadable"]).optional(),
      // Whether a switch that starts off is on (NS-522), on that part only.
      on: z.boolean().optional(),
    }),
  ),
});
export type HealthView = z.infer<typeof HealthBody>;

const Line = z.object({
  position: z.string(),
  occurredAt: z.string(),
  type: z.string(),
  actor: z.string(),
  line: z.string(),
  // The job the line is about (NS-189), from the API's join; null when it names none.
  fit: JobFit,
  jobTitle: z.string().nullable(),
  company: z.string().nullable(),
  // The job's key (NS-318 slice 2a), only for gathering a job's lines into one card; never shown.
  // Optional: an API from before it sends none, and the feed then reads line by line.
  jobKey: z.string().nullable().optional(),
});
export type FeedLine = z.infer<typeof Line>;
export const FeedBody = z.object({ items: z.array(Line) });

// The label shown after a feed line: "Title at Company", whichever one is known, or nothing.
// Rendered as text, never as HTML: the names come from job postings.
export function feedSubject(l: Pick<FeedLine, "jobTitle" | "company">): string | null {
  if (l.jobTitle && l.company) return `${l.jobTitle} at ${l.company}`;
  return l.jobTitle || l.company || null;
}

export type ApiResult<T> =
  | { kind: "ok"; body: T }
  | { kind: "signed_out" }
  // The API answered, but not with the page: 503 means it couldn't read the state.
  | { kind: "error"; status: number }
  // The API is down or answered something off-schema.
  | { kind: "unreachable"; reason?: "timeout" | "invalid" };

// The API's token shape (src/session.ts): anything else is never forwarded.
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const TIMEOUT_MS = 3_000;

// A GET to the API with Paul's session cookie, checked against the page's schema.
export async function readApi<T>(
  deps: { apiOrigin: string; token: string | undefined; fetch: typeof fetch },
  path: string,
  schema: z.ZodType<T>,
  explainFailure = false,
): Promise<ApiResult<T>> {
  if (deps.token === undefined || !TOKEN.test(deps.token)) return { kind: "signed_out" };
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  try {
    const res = await deps.fetch(`${deps.apiOrigin}${path}`, {
      headers: { cookie: `${SESSION_COOKIE}=${deps.token}` },
      cache: "no-store",
      signal,
    });
    if (res.status === 401) return { kind: "signed_out" };
    if (res.status !== 200) return { kind: "error", status: res.status };
    const body = schema.safeParse(await res.json());
    if (body.success) return { kind: "ok", body: body.data };
    return explainFailure ? { kind: "unreachable", reason: "invalid" } : { kind: "unreachable" };
  } catch (error) {
    if (signal.aborted || (error instanceof Error && error.name === "TimeoutError"))
      return { kind: "unreachable", reason: "timeout" };
    if (explainFailure && error instanceof SyntaxError)
      return { kind: "unreachable", reason: "invalid" };
    return { kind: "unreachable" };
  }
}

// The switches always offered (RES-008), before any source or other switch. `push` since NS-193:
// it stops every web push (ADR-0032). `agent:mail-status` since NS-335: it stops emails moving an
// application's status, and Paul may want to pause it before it ever acts.
// `agent:verification-extract` since NS-194: it stops a job site's sign-up email, with its codes,
// going to Claude when the email holds several, and it is on by default. `agent:resume-tailor`
// since NS-187: the model rewords tailored resumes (since NS-422 only while the profile rule is
// paused), and Paul may pause it first.
// `agent:cover-letter` since NS-390: it stops Claude drafting cover letters, on by default.
// `agent:profile-send` since NS-407: it stops applications made only from Paul's own details going
// out without his tap (ADR-0050), on by default.
// `agent:auto-prep-plan`, `agent:auto-follow-up` and `agent:auto-recruiter-reply` since NS-408:
// each stops Northstar saying yes to that fixed-text item for Paul (ADR-0053), on by default.
const FIXED = [
  "auto_apply",
  "push",
  "agent:profile-send",
  "agent:mail-status",
  "agent:verification-extract",
  "agent:resume-tailor",
  "agent:cover-letter",
  "agent:auto-prep-plan",
  "agent:auto-follow-up",
  "agent:auto-recruiter-reply",
  // NS-415 slice 3: drafts and prep time with the stored write grant, which run every 5 minutes,
  // and each writer's own switch, so either can be paused before it was ever switched.
  "google_writes",
  "gmail_drafts",
  "calendar_writes",
  // NS-522 (ADR-0080): filling an application the web app armed, in one click from the extension.
  // It starts off, so it is always offered: Paul turns it on here.
  "agent:one-click-fill",
  // NS-552 (ADR-0093): the built-in rule per job site. Each starts off, so each is always offered:
  // Paul turns a site on here.
  "agent:profile-send.greenhouse",
  "agent:profile-send.lever",
  "agent:profile-send.ashby",
];

// A copy of packages/domain's `OFF_UNTIL_TURNED_ON` (NS-522; `unbuilt-switches-parity.test.ts`
// fails when they differ): switches that read as off until Paul turns them on, where every other
// switch reads as on with nothing stored.
export const OFF_UNTIL_TURNED_ON: readonly string[] = [
  "agent:one-click-fill",
  "agent:profile-send.greenhouse",
  "agent:profile-send.lever",
  "agent:profile-send.ashby",
];

// A copy of packages/domain's `NOT_BUILT_SWITCHES` (NS-313: this app doesn't depend on that
// package; `unbuilt-switches-parity.test.ts` fails when they differ).
// Switches for features Northstar doesn't have (NS-312): nothing labels email yet (ADR-0027 was
// rejected, so the label writer has no caller), so pausing one would change nothing, so the Status page leaves them out, except one still paused from before: that
// one shows until it is resumed, so the page always explains the health dot.
export const NOT_BUILT = new Set(["inbox_auto_label", "gmail_labels", "publish"]);
export const isBuilt = (subsystem: string): boolean => !NOT_BUILT.has(subsystem);

export type SwitchItem = { subsystem: string; on: boolean };

// Which kill switches the page shows, and whether each is on: the fixed ones, a source switch per
// ATS with a watched board, and any other subsystem that has ever been switched. No stored row
// means on; a switched-off subsystem shows as down in the health model.
export function switchList(health: HealthView): SwitchItem[] {
  const switched = new Map(
    health.subsystems.filter((s) => s.kind === "switch").map((s) => [s.subsystem, s]),
  );
  const sources = new Set<string>();
  for (const s of health.subsystems) {
    if (s.kind !== "board") continue;
    const ats = s.subsystem.split(":")[1];
    if (ats) sources.add(`source:${ats}`);
  }
  const names = [
    ...FIXED,
    ...[...sources].sort(),
    ...[...switched.keys()]
      .filter((n) => !FIXED.includes(n) && !sources.has(n))
      .filter((n) => isBuilt(n) || switched.get(n)?.health === "down")
      .sort(),
  ];
  return names.map((subsystem) => {
    const found = switched.get(subsystem);
    // A switch that starts off says so itself (`on`); with nothing stored it is off.
    if (OFF_UNTIL_TURNED_ON.includes(subsystem)) return { subsystem, on: found?.on === true };
    return { subsystem, on: found?.health !== "down" };
  });
}

export type DotStatus = "healthy" | "degraded" | "down";

// The nav's health dot: the overall status, or down when the state can't be read at all.
export function dotStatus(r: ApiResult<HealthView>): DotStatus | null {
  if (r.kind === "ok") return r.body.overall;
  if (r.kind === "signed_out") return null;
  return "down";
}

// New feed lines (oldest first, from GET /feed?after=) on top of what is shown (newest first),
// each line once, at most `max`.
export function mergeFeed(shown: FeedLine[], incoming: FeedLine[], max: number): FeedLine[] {
  const seen = new Set(shown.map((l) => l.position));
  const fresh = incoming.filter((l) => !seen.has(l.position)).reverse();
  return [...fresh, ...shown].slice(0, max);
}
