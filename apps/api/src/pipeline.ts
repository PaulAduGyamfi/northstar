import {
  APPLICATION_SKIP_REASONS,
  type ApplicationBlocker,
  type ApplicationFilter,
  type ApplicationProgressFacts,
  type ApplicationRow,
  type ApplicationSkipReason,
  type ApplicationStopView,
  AUTO_SUBMIT_BLOCKER_CODES,
  type DeadLetterView,
  type PickupCandidates,
  type TimelineItem,
} from "@northstar/db";
import {
  APPLICATION_STATUSES,
  DIAGNOSTIC_OUTCOMES,
  DIAGNOSTIC_STEPS,
  FUNNEL_STAGES,
  NEEDS_HUMAN_REASONS,
  type PipelineMetrics,
  RESUME_VARIANTS,
  type Results,
  SITE_ANSWERS,
  type StepStretch,
} from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import {
  estimateOf,
  Progress,
  type ProgressView,
  preparationStart,
  progressOf,
} from "./progress.js";

// The pipeline board and application timeline (NS-168, DSH-001, DSH-006): read-only views over
// Paul's applications. Both need his session. Timeline lines come from feedLine in packages/db,
// never raw payloads. bin.ts wires packages/db's reads, tests fake them.

export type PipelinePorts = {
  list: (filter: ApplicationFilter) => Promise<ApplicationRow[]>;
  timeline: (applicationId: string) => Promise<{
    application: ApplicationRow;
    items: TimelineItem[];
    postingUrl?: string | null;
    // NS-393: the posting on a site Paul applies to himself, else null.
    byHandUrl?: string | null;
    // NS-477: the by-hand page is a Copilot one (the extension fills it, Paul presses Submit).
    copilot?: boolean;
    // NS-488: the by-hand page is one the extension may not fill at all.
    noFill?: boolean;
  } | null>;
  // The funnel and breakdowns (NS-208), computed from the status histories.
  metrics: () => Promise<PipelineMetrics>;
  // "Your results" (NS-414): this week's applications, the time saved and the rates by job site
  // and resume, from the same histories. Absent: the route answers 503.
  results?: () => Promise<Results>;
  // Whether a turned-down application can be prepared again now (NS-293, canPrepareAgain).
  // Absent: the timeline never offers it.
  canPrepareAgain?: (applicationId: string) => Promise<boolean>;
  // Paul's "Prepare it again" (NS-293, requeueTurnedDown). Absent: the route answers 503.
  requeue?: (applicationId: string) => Promise<"queued" | "not_found" | "not_turned_down">;
  // Live progress (NS-318 slice 2b): the stored facts per application, and whether the job
  // pipeline is on. Absent or failing: every item's progress is null and the page reads as before.
  progress?: (applicationIds: string[]) => Promise<Map<string, ApplicationProgressFacts>>;
  preparing?: () => Promise<boolean>;
  // A signed-in request to run a queued application's preparation now. The worker checks the
  // stored status again; this endpoint never approves or submits an application.
  wake?: (applicationId: string) => Promise<boolean>;
  // Whether the pipeline pool's heartbeat is fresh (NS-431, readSetupFacts' running rule).
  // Absent: read as running, as before. Failing: no step for an application being prepared.
  running?: () => Promise<boolean>;
  // The time-left estimate (NS-337 slice 2): when each application's current step began, and how
  // long each stretch usually takes. Absent or failing: no estimate, everything else as before.
  stepStarts?: (applicationIds: string[]) => Promise<Map<string, Date>>;
  usualMinutes?: () => Promise<Record<StepStretch, { minutes: number; measured: boolean }>>;
  // Next worker checks for eligible applications, never a submission deadline.
  pickups?: (eligible: PickupCandidates) => Promise<Map<string, Date>>;
  // Paul's queue actions (NS-405 slice 2): "Remove from queue" (removeFromQueue) and "Keep"
  // (setKept), and which applications he starred (readKept). Absent: the routes answer 503, and
  // every application reads as not starred.
  remove?: (applicationId: string) => Promise<"removed" | "not_found" | "not_in_queue">;
  keep?: (
    applicationId: string,
    kept: boolean,
  ) => Promise<"changed" | "unchanged" | "not_found" | "not_in_queue">;
  kept?: (applicationIds: string[]) => Promise<Set<string>>;
  // "Put it back" (NS-417, putBackInQueue) and which removed applications may be put back
  // (readPutBackable). Absent: the route answers 503, and nothing offers it.
  putBack?: (
    applicationId: string,
  ) => Promise<"put_back" | "not_found" | "not_removed" | "posting_closed" | "linked_application">;
  putBackable?: (applicationIds: string[]) => Promise<Set<string>>;
  // The newest needs_human submission stop per application (fixed reason/step codes only).
  stops?: (applicationIds: string[]) => Promise<Map<string, ApplicationStopView>>;
  // Open dead letters tied to these applications, newest first per application.
  failures?: (applicationIds: string[]) => Promise<Map<string, DeadLetterView[]>>;
  // Non-failure blockers stopping an application at awaiting_approval from auto-submitting.
  blockers?: (applicationIds: string[]) => Promise<Map<string, ApplicationBlocker>>;
  // Fixed reason when a withdrawn application was automatically skipped (e.g. CAPTCHA).
  skipReasons?: (applicationIds: string[]) => Promise<Map<string, ApplicationSkipReason>>;
};

const Rate = z.object({
  k: z.number(),
  n: z.number(),
  enough: z.boolean(),
  rate: z.number().nullable(),
  low: z.number().nullable(),
  high: z.number().nullable(),
});
const Group = z.object({ key: z.string(), rate: Rate });
const Median = z.object({ days: z.number().nullable(), n: z.number() });
// Counts, rates and keys only: nothing names a job or company.
const Metrics = z.object({
  funnel: z.array(
    z.object({ stage: z.enum(FUNNEL_STAGES), count: z.number(), fromPrevious: Rate.nullable() }),
  ),
  timeInStage: z.object({ toApply: Median, toResponse: Median }),
  responseBy: z.object({
    source: z.array(Group),
    band: z.array(Group),
    timeToApply: z.array(Group),
  }),
});

// "Your results" (NS-414): counts, a fixed estimate, rates and codes only.
const ResultGroup = z.object({ key: z.string(), replies: Rate, interviews: Rate });
const ResultsBody = z.object({
  week: z.object({
    since: z.string(),
    sent: z.number(),
    byNorthstar: z.number(),
    auto: z.number(),
  }),
  saved: z.object({ applications: z.number(), minutes: z.number(), perApplication: z.number() }),
  bySource: z.array(ResultGroup),
  byVariant: z.array(ResultGroup.extend({ key: z.enum(RESUME_VARIANTS) })),
});

const SubmissionStop = z.object({
  relatedThreadId: z
    .string()
    .regex(/^[0-9a-f]{1,32}$/)
    .optional(),
  reason: z.enum(NEEDS_HUMAN_REASONS),
  pressed: z.boolean(),
  steps: z
    .array(z.object({ step: z.enum(DIAGNOSTIC_STEPS), outcome: z.enum(DIAGNOSTIC_OUTCOMES) }))
    .optional(),
  // What the job site answered (NS-562, ADR-0094): a fixed code the page words, `unreadable` for
  // a stored value off the list. Never a URL, status or page text; it decides nothing.
  siteAnswer: z.enum([...SITE_ANSWERS, "unreadable"]).optional(),
});

const OpenFailure = z.object({
  deadLetterId: z.string(),
  kind: z.string(),
  reasonCode: z.string(),
  attempts: z.number(),
  deadAt: z.string(),
});

const AutoSubmitBlocker = z.object({
  stage: z.enum(["approved_waiting", "needs_approval"]),
  reasons: z.array(z.enum(AUTO_SUBMIT_BLOCKER_CODES)).min(1),
  retryAt: z.string().nullable().optional(),
});

const Application = z.object({
  applicationId: z.string(),
  // The job it is for, so the page links to the job's own page (the job queue, slice 1).
  jobId: z.string(),
  status: z.enum(APPLICATION_STATUSES),
  jobTitle: z.string().nullable(),
  company: z.string().nullable(),
  ats: z.string().nullable(),
  fitScore: z.number().nullable(),
  fitBand: z.enum(["queue", "suggest", "skip"]).nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  // Where it is right now (NS-318 slice 2b); null when that couldn't be read.
  progress: Progress.nullable(),
  submittedAt: z.iso.datetime().optional(),
  pickedUpAt: z.iso.datetime().optional(),
  pendingSince: z.iso.datetime().optional(),
  readySince: z.iso.datetime().optional(),
  pickup: z.object({ at: z.iso.datetime(), kind: z.enum(["estimated", "scheduled"]) }).optional(),
  // Paul starred it to keep it in his queue (NS-405 slice 2); false when that couldn't be read.
  kept: z.boolean(),
  // Specific submission stop codes when status is needs_human, so rows and drawers say why.
  stop: SubmissionStop.optional(),
  // Newest open failure (dead letter) for this application, when any exists.
  openFailure: OpenFailure.optional(),
  // Non-failure auto-submit blocker when status is awaiting_approval (approved but held, or waiting
  // for manual OK with specific reasons why it did not auto-send).
  blocker: AutoSubmitBlocker.optional(),
  // Fixed reason when a withdrawn application was automatically skipped (e.g. CAPTCHA).
  skipReason: z.enum(APPLICATION_SKIP_REASONS).optional(),
});

// A calendar day as YYYY-MM-DD that is a real date.
const Day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => {
    // An impossible date parses to NaN (2026-13-01) or rolls over (2026-02-30 → March).
    const ms = Date.parse(`${d}T00:00:00Z`);
    return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(d);
  });

// The pipeline's filters (NS-207, DSH-001): every field optional and checked here, then applied
// in packages/db's SQL as parameters.
const Filter = z
  .object({
    company: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((c) => !/\p{Cc}/u.test(c))
      .optional(),
    band: z.enum(["queue", "suggest", "skip"]).optional(),
    // An ATS name, or "other" for a job with none.
    source: z
      .string()
      .regex(/^[a-z]{2,30}$/)
      .optional(),
    from: Day.optional(),
    to: Day.optional(),
  })
  .refine((f) => f.from === undefined || f.to === undefined || f.from <= f.to, {
    message: "from must not be after to",
  });

const Item = z.object({
  occurredAt: z.string(),
  type: z.string(),
  actor: z.string(),
  line: z.string(),
});

// Built field by field, so nothing the read adds later leaks out.
const toOpenFailure = (f: DeadLetterView) => ({
  deadLetterId: f.deadLetterId,
  kind: f.kind,
  reasonCode: f.reasonCode,
  attempts: f.attempts,
  deadAt: f.deadAt.toISOString(),
});

const toApplication = (
  a: ApplicationRow,
  progress: ProgressView | null,
  kept = false,
  stop?: ApplicationStopView,
  openFailure?: DeadLetterView,
  blocker?: ApplicationBlocker,
  skipReason?: ApplicationSkipReason,
  pickupAt?: Date,
) => ({
  applicationId: a.applicationId,
  jobId: a.jobId,
  status: a.status,
  jobTitle: a.jobTitle,
  company: a.company,
  ats: a.ats,
  fitScore: a.fitScore,
  fitBand: a.fitBand,
  createdAt: a.createdAt.toISOString(),
  updatedAt: a.updatedAt.toISOString(),
  ...(a.submittedAt ? { submittedAt: a.submittedAt.toISOString() } : {}),
  ...(a.pickedUpAt ? { pickedUpAt: a.pickedUpAt.toISOString() } : {}),
  ...(a.status === "awaiting_approval" &&
  blocker?.stage === "needs_approval" &&
  blocker.pendingSince
    ? { pendingSince: blocker.pendingSince.toISOString() }
    : {}),
  ...(a.status === "awaiting_approval" && blocker?.queuedApproval
    ? { readySince: blocker.queuedApproval.effectiveAt.toISOString() }
    : {}),
  // Neither a pending pickup nor a stopped application is active work.
  progress:
    (pickupAt || openFailure) && progress
      ? { step: progress.step, needs: progress.needs }
      : progress,
  ...(pickupAt ? { pickup: { at: pickupAt.toISOString(), kind: "estimated" as const } } : {}),
  kept,
  ...(a.status === "needs_human" && stop
    ? {
        stop: {
          reason: stop.reason,
          pressed: stop.pressed,
          ...(stop.pressed && stop.relatedThreadId
            ? { relatedThreadId: stop.relatedThreadId }
            : {}),
          ...(stop.steps && stop.steps.length > 0
            ? { steps: stop.steps.map((s) => ({ step: s.step, outcome: s.outcome })) }
            : {}),
          ...(stop.siteAnswer ? { siteAnswer: stop.siteAnswer } : {}),
        },
      }
    : {}),
  ...(openFailure ? { openFailure: toOpenFailure(openFailure) } : {}),
  ...(a.status === "awaiting_approval" && blocker && blocker.reasons.length > 0
    ? {
        blocker: {
          stage: blocker.stage,
          reasons: [...blocker.reasons],
          ...(blocker.retryAt ? { retryAt: blocker.retryAt.toISOString() } : {}),
        },
      }
    : {}),
  ...(a.status === "withdrawn" && skipReason ? { skipReason } : {}),
});

export function pipelineEndpoints(ports: PipelinePorts): AnyEndpoint[] {
  // Each row's progress. A failed read is null progress, never a failed page: the board and
  // timeline still answer.
  const progressFor = async (rows: ApplicationRow[]) => {
    const ids = rows.map((r) => r.applicationId);
    const [facts, preparing, running, starts, usual] = await Promise.all([
      (ports.progress?.(ids) ?? Promise.resolve(null)).catch(() => null),
      (ports.preparing?.() ?? Promise.resolve(null)).catch(() => null),
      (ports.running?.() ?? Promise.resolve(true)).catch(() => null),
      (ports.stepStarts?.(ids) ?? Promise.resolve(null)).catch(() => null),
      (ports.usualMinutes?.() ?? Promise.resolve(null)).catch(() => null),
    ]);
    const viewFor = (r: ApplicationRow): ProgressView | null => {
      if (facts === null) return null;
      const fact = facts.get(r.applicationId);
      const view = progressOf(r.status, fact, preparing, running);
      if (view === null) return null;
      const enteredAt = starts?.get(r.applicationId);
      const start = preparationStart(view.step, enteredAt, fact?.tailoredAt);
      const estimate = estimateOf(view, r.status, enteredAt, usual);
      return {
        ...view,
        ...(start ? { stepStartedAt: start.toISOString() } : {}),
        ...(estimate ? { estimate } : {}),
      };
    };
    return { viewFor, running: ports.running !== undefined && running === true };
  };

  // Which of these Paul starred (NS-405); a failed read stars none, and the page still answers.
  const keptOf = async (ids: string[]): Promise<Set<string>> => {
    try {
      return (await ports.kept?.(ids)) ?? new Set();
    } catch {
      return new Set();
    }
  };

  // Submission stop details for needs_human applications; fails small so the page still answers.
  const stopsOf = async (rows: ApplicationRow[]): Promise<Map<string, ApplicationStopView>> => {
    const ids = rows.filter((r) => r.status === "needs_human").map((r) => r.applicationId);
    if (!ports.stops || ids.length === 0) return new Map();
    try {
      return await ports.stops(ids);
    } catch {
      return new Map();
    }
  };

  // Open dead letters tied to these applications; fails small so the page still answers.
  const failuresOf = async (ids: string[]): Promise<Map<string, DeadLetterView[]> | null> => {
    if (!ports.failures || ids.length === 0) return null;
    try {
      return await ports.failures(ids);
    } catch {
      // We can't rule out an open failure, so omit pickup estimates too.
      return null;
    }
  };

  // Auto-submit blockers for awaiting_approval applications; fails small so the page still answers.
  const blockersOf = async (rows: ApplicationRow[]): Promise<Map<string, ApplicationBlocker>> => {
    const ids = rows.filter((r) => r.status === "awaiting_approval").map((r) => r.applicationId);
    if (!ports.blockers || ids.length === 0) return new Map();
    try {
      return await ports.blockers(ids);
    } catch {
      return new Map();
    }
  };

  // Automatic skip reasons (e.g. CAPTCHA) for withdrawn applications; fails small so the page still answers.
  const skipReasonsOf = async (
    rows: ApplicationRow[],
  ): Promise<Map<string, ApplicationSkipReason>> => {
    const ids = rows.filter((r) => r.status === "withdrawn").map((r) => r.applicationId);
    if (!ports.skipReasons || ids.length === 0) return new Map();
    try {
      return await ports.skipReasons(ids);
    } catch {
      return new Map();
    }
  };

  // One projection for the list and timeline. Estimate only the next queue check while all
  // the relevant reads are healthy. A timer for a blocker is not a worker appointment.
  const applicationViews = async (rows: ApplicationRow[]) => {
    const ids = rows.map((r) => r.applicationId);
    const [{ viewFor, running }, kept, stops, failures, blockers, skipReasons] = await Promise.all([
      progressFor(rows),
      keptOf(ids),
      stopsOf(rows),
      failuresOf(ids),
      blockersOf(rows),
      skipReasonsOf(rows),
    ]);
    const progress = rows.map(viewFor);
    const eligible: PickupCandidates = { queued: [], approved: [] };
    if (running && failures && ports.pickups) {
      rows.forEach(({ applicationId: id, status }, index) => {
        if (failures.get(id)?.length) return;
        const step = progress[index]?.step;
        if (status === "queued" && step === "tailoring") eligible.queued.push(id);
        const blocker = blockers.get(id);
        if (
          status === "awaiting_approval" &&
          step === "waiting" &&
          blocker?.stage === "approved_waiting" &&
          blocker.reasons.length === 1 &&
          blocker.reasons[0] === "approved_queued" &&
          !blocker.retryAt &&
          blocker.queuedApproval
        )
          eligible.approved.push({
            applicationId: id,
            requestId: blocker.queuedApproval.requestId,
          });
      });
    }
    const pickups =
      eligible.queued.length || eligible.approved.length
        ? await ports.pickups?.(eligible).catch(() => null)
        : null;
    const items = rows.map((r, index) => {
      const id = r.applicationId;
      return toApplication(
        r,
        progress[index] ?? null,
        kept.has(id),
        stops.get(id),
        failures?.get(id)?.[0],
        blockers.get(id),
        skipReasons.get(id),
        pickups?.get(id),
      );
    });
    return { items, failures };
  };

  const list = endpoint({
    method: "GET",
    path: "/applications",
    auth: "session",
    input: Filter,
    output: z.object({ items: z.array(Application) }),
    handler: async (filter) => {
      let rows: ApplicationRow[];
      try {
        // Fields picked by name: nothing else in the query reaches the read.
        rows = await ports.list({
          ...(filter.company === undefined ? {} : { company: filter.company }),
          ...(filter.band === undefined ? {} : { band: filter.band }),
          ...(filter.source === undefined ? {} : { source: filter.source }),
          ...(filter.from === undefined ? {} : { from: filter.from }),
          ...(filter.to === undefined ? {} : { to: filter.to }),
        });
      } catch {
        // The pipeline can't be read (Postgres down): the page says so.
        return { ok: false, status: 503, error: "unavailable" };
      }
      const { items } = await applicationViews(rows);
      return { ok: true, body: { items } };
    },
  });

  const timeline = endpoint({
    method: "GET",
    path: "/applications/timeline",
    auth: "session",
    input: z.object({ id: z.uuid() }),
    output: z.object({
      application: Application,
      items: z.array(Item),
      postingUrl: z.string().nullable().optional(),
      // NS-393: where Paul applies himself (Google careers, Deloitte, Apple); absent or null otherwise.
      byHandUrl: z.string().nullable().optional(),
      copilot: z.boolean().optional(),
      // NS-488: Paul applies on this page himself and the extension may not fill it.
      noFill: z.literal(true).optional(),
      // Paul turned its package down and can send it back to be prepared (NS-293).
      canPrepareAgain: z.boolean(),
      // Paul removed it from his queue and may put it back (NS-417).
      canPutBack: z.boolean(),
      // Open dead letters for this application, newest first, when any exist.
      openFailures: z.array(OpenFailure).optional(),
    }),
    handler: async ({ id }) => {
      let found: Awaited<ReturnType<PipelinePorts["timeline"]>>;
      try {
        found = await ports.timeline(id);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (found === null) return { ok: false, status: 404, error: "not_found" };
      // A failed read only hides the button: the timeline still answers.
      const [again, { items, failures }] = await Promise.all([
        (ports.canPrepareAgain?.(id) ?? Promise.resolve(false)).catch(() => false),
        applicationViews([found.application]),
      ]);
      const appFailures = failures?.get(id) ?? [];
      const [application] = items;
      if (!application) return { ok: false, status: 503, error: "unavailable" };
      return {
        ok: true,
        body: {
          application,
          items: found.items.map((i) => ({
            occurredAt: i.occurredAt.toISOString(),
            type: i.type,
            actor: i.actor,
            line: i.line,
          })),
          canPrepareAgain: again,
          // Paul removed it and may put it back (NS-417); a failed read only hides the button.
          canPutBack: await (ports.putBackable?.([id]) ?? Promise.resolve(new Set<string>()))
            .then((ids) => ids.has(id))
            .catch(() => false),
          postingUrl: found.postingUrl,
          byHandUrl: found.byHandUrl,
          ...(found.copilot ? { copilot: true } : {}),
          ...(found.noFill ? { noFill: true as const } : {}),
          ...(appFailures.length > 0 ? { openFailures: appFailures.map(toOpenFailure) } : {}),
        },
      };
    },
  });

  const metrics = endpoint({
    method: "GET",
    path: "/pipeline/metrics",
    auth: "session",
    input: z.object({}),
    output: Metrics,
    handler: async () => {
      try {
        return { ok: true, body: await ports.metrics() };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const resultsRoute = endpoint({
    method: "GET",
    path: "/pipeline/results",
    auth: "session",
    input: z.object({}),
    output: ResultsBody,
    handler: async () => {
      if (!ports.results) return { ok: false, status: 503, error: "unavailable" };
      try {
        return { ok: true, body: await ports.results() };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  // "Prepare it again" (NS-293): a turned-down application goes back to be prepared, as a new
  // package for Paul's approval. Nothing is sent from here.
  const requeue = endpoint({
    method: "POST",
    path: "/applications/requeue",
    auth: "session",
    input: z.object({ applicationId: z.uuid() }),
    output: z.object({ result: z.literal("queued") }),
    handler: async ({ applicationId }) => {
      if (!ports.requeue) return { ok: false, status: 503, error: "unavailable" };
      let answer: Awaited<ReturnType<NonNullable<PipelinePorts["requeue"]>>>;
      try {
        answer = await ports.requeue(applicationId);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (answer === "queued") return { ok: true, body: { result: "queued" } };
      if (answer === "not_found") return { ok: false, status: 404, error: "not_found" };
      return { ok: false, status: 409, error: "not_turned_down" };
    },
  });

  // "Remove from queue" (NS-405 slice 2): an application that hasn't gone out leaves the queue
  // for good, and anything of it waiting for Paul's OK is closed. Nothing is sent from here.
  const remove = endpoint({
    method: "POST",
    path: "/applications/remove",
    auth: "session",
    input: z.object({ applicationId: z.uuid() }),
    output: z.object({ result: z.literal("removed") }),
    handler: async ({ applicationId }) => {
      if (!ports.remove) return { ok: false, status: 503, error: "unavailable" };
      let answer: Awaited<ReturnType<NonNullable<PipelinePorts["remove"]>>>;
      try {
        answer = await ports.remove(applicationId);
      } catch {
        // Never the database's message. The move may have stood: a second click finishes it.
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (answer === "removed") return { ok: true, body: { result: "removed" } };
      if (answer === "not_found") return { ok: false, status: 404, error: "not_found" };
      return { ok: false, status: 409, error: "not_in_queue" };
    },
  });

  // "Keep" (NS-405 slice 2): a star that puts the application first in Northstar's order.
  const keep = endpoint({
    method: "POST",
    path: "/applications/keep",
    auth: "session",
    input: z.object({ applicationId: z.uuid(), kept: z.boolean() }),
    output: z.object({ kept: z.boolean() }),
    handler: async ({ applicationId, kept }) => {
      if (!ports.keep) return { ok: false, status: 503, error: "unavailable" };
      let answer: Awaited<ReturnType<NonNullable<PipelinePorts["keep"]>>>;
      try {
        answer = await ports.keep(applicationId, kept);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (answer === "not_found") return { ok: false, status: 404, error: "not_found" };
      if (answer === "not_in_queue") return { ok: false, status: 409, error: "not_in_queue" };
      return { ok: true, body: { kept } };
    },
  });

  // "Put it back" (NS-417): a job Paul removed goes back in his queue, to be prepared again.
  // Nothing is sent from here.
  const putBack = endpoint({
    method: "POST",
    path: "/applications/put-back",
    auth: "session",
    input: z.object({ applicationId: z.uuid() }),
    output: z.object({ result: z.literal("put_back") }),
    handler: async ({ applicationId }) => {
      if (!ports.putBack) return { ok: false, status: 503, error: "unavailable" };
      let answer: Awaited<ReturnType<NonNullable<PipelinePorts["putBack"]>>>;
      try {
        answer = await ports.putBack(applicationId);
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (answer === "put_back") return { ok: true, body: { result: "put_back" } };
      if (answer === "not_found") return { ok: false, status: 404, error: "not_found" };
      if (answer === "posting_closed") return { ok: false, status: 409, error: "posting_closed" };
      if (answer === "linked_application") return { ok: false, status: 409, error: answer };
      return { ok: false, status: 409, error: "not_removed" };
    },
  });

  const prepareNow = endpoint({
    method: "POST",
    path: "/applications/prepare-now",
    auth: "session",
    input: z.object({ applicationId: z.uuid() }),
    output: z.object({
      startedNow: z.boolean(),
      reason: z.enum(["not_started", "not_running"]).optional(),
    }),
    handler: async ({ applicationId }) => {
      const startedNow = (await ports.wake?.(applicationId).catch(() => false)) === true;
      if (startedNow) return { ok: true, body: { startedNow } };

      // A saved stop stays visible even when preparation has since been switched off.
      // Only name a cause we can verify. A failed start alone says nothing about health.
      if ((await ports.preparing?.().catch(() => null)) === false) {
        return { ok: true, body: { startedNow, reason: "not_started" as const } };
      }
      if ((await ports.running?.().catch(() => null)) === false) {
        return { ok: true, body: { startedNow, reason: "not_running" as const } };
      }
      return { ok: true, body: { startedNow } };
    },
  });

  return [list, timeline, metrics, resultsRoute, requeue, remove, keep, putBack, prepareNow];
}
