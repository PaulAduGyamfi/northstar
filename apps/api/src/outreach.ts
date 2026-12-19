import type { OutreachTargetView, TargetInput, TargetRefusal } from "@northstar/db";
import { HeldBack } from "@northstar/llm";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import type { DraftNoteOutcome } from "./outreach-draft.js";
import type { ReadMarks } from "./read-marks.js";

// People Paul writes to about his applications, and the notes he approves (NS-538, OUT-001,
// OUT-002, OUT-005, ADR-0085). Session only, the candidate's own. The address shows here, to Paul
// with its status (`verified` or `pattern_guess`, ADR-0085 item 2), and nowhere else: spans carry
// roles, statuses and codes only. bin.ts binds packages/db; tests fake it.

const ROLES = ["hiring_manager", "recruiter", "team_engineer", "connection"] as const;
const KNOWN_FROM = ["linkedin", "contacts", "none"] as const;
// The browser may say an address is Paul's own, or ask for the guess code builds (and checks). An
// email the company sent (`company_mail`) is never the browser's word.
const SOURCES = ["paul", "pattern"] as const;

export type OutreachNoteView = {
  to: string;
  emailStatus: "verified" | "pattern_guess";
  subject: string;
  body: string;
  cites: string[];
};

export type OutreachPorts = {
  targets: (applicationId: string) => Promise<OutreachTargetView[]>;
  add: (
    input: Omit<TargetInput, "candidateId">,
  ) => Promise<{ ok: true; id: string } | { ok: false; error: TargetRefusal }>;
  optOut: (targetId: string) => Promise<"opted_out" | "already" | "not_found">;
  forget: (targetId: string) => Promise<boolean>;
  // The stored note behind an `outreach` request, for To approve; null for none or opted out.
  note: (requestId: string) => Promise<OutreachNoteView | null>;
  // "Draft a note" (slice 4b-3): bound only while OUTREACH_DRAFT is on with a real Claude key.
  // Without it the endpoint isn't served and `GET /outreach/drafting` says `on: false`.
  draftNote?: (targetId: string) => Promise<DraftNoteOutcome>;
};

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;

const Target = z.object({
  id: z.string(),
  firstName: z.string(),
  lastName: z.string(),
  role: z.enum(ROLES),
  knownFrom: z.enum(KNOWN_FROM),
  email: z.string(),
  emailStatus: z.enum(["verified", "pattern_guess"]),
  fromList: z.boolean(),
  optedOut: z.boolean(),
  addedAt: z.string(),
});

// Field by field, so nothing else a row may carry reaches the browser.
const shown = (t: OutreachTargetView): z.infer<typeof Target> => ({
  id: t.id,
  firstName: t.firstName,
  lastName: t.lastName,
  role: t.role,
  knownFrom: t.knownFrom,
  email: t.email,
  emailStatus: t.emailStatus,
  fromList: t.contactId !== null,
  optedOut: t.optedOut,
  addedAt: t.createdAt.toISOString(),
});

// A refusal's code: snake case of its kind, never a value.
const REFUSALS: Record<TargetRefusal["kind"], { status: 400 | 404 | 409; error: string }> = {
  InvalidTarget: { status: 400, error: "invalid_target" },
  OptedOut: { status: 409, error: "opted_out" },
  NotAGuess: { status: 400, error: "not_a_guess" },
  ApplicationNotFound: { status: 404, error: "not_found" },
  ContactNotFound: { status: 404, error: "contact_not_found" },
  TooManyAtCompany: { status: 409, error: "too_many_at_company" },
  AlreadyTarget: { status: 409, error: "already_target" },
};

export function outreachEndpoints(
  ports: OutreachPorts,
  // Notes this route served, shared with approvalEndpoints, which approves one only once it was
  // shown (NS-538, ADR-0085 item 2).
  notesRead?: ReadMarks,
): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/outreach/targets",
    auth: "session",
    input: z.object({ applicationId: z.string().uuid() }),
    output: z.object({ targets: z.array(Target) }),
    handler: async ({ applicationId }, { span }) => {
      try {
        const targets = await ports.targets(applicationId);
        span.setAttribute("northstar.outreach.targets", targets.length);
        return { ok: true, body: { targets: targets.map(shown) } };
      } catch {
        return unavailable;
      }
    },
  });

  const add = endpoint({
    method: "POST",
    path: "/outreach/targets",
    auth: "session",
    input: z.object({
      applicationId: z.string().uuid(),
      contactId: z.string().uuid().nullable(),
      firstName: z.string().max(200),
      lastName: z.string().max(200),
      role: z.enum(ROLES),
      knownFrom: z.enum(KNOWN_FROM),
      email: z.string().max(254),
      emailSource: z.enum(SOURCES),
    }),
    output: z.object({ id: z.string() }),
    handler: async (input, { span }) => {
      span.setAttribute("northstar.outreach.role", input.role);
      try {
        // Field by field, so nothing else the body may carry reaches the write path.
        const added = await ports.add({
          applicationId: input.applicationId,
          contactId: input.contactId,
          firstName: input.firstName,
          lastName: input.lastName,
          role: input.role,
          knownFrom: input.knownFrom,
          email: input.email,
          emailSource: input.emailSource,
        });
        if (!added.ok) {
          span.setAttribute("northstar.outreach.refused", added.error.kind);
          const r = REFUSALS[added.error.kind];
          return { ok: false, status: r.status, error: r.error } as const;
        }
        return { ok: true, body: { id: added.id } };
      } catch {
        return unavailable;
      }
    },
  });

  const optOut = endpoint({
    method: "POST",
    path: "/outreach/opt-out",
    auth: "session",
    input: z.object({ targetId: z.string().uuid() }),
    output: z.object({ result: z.enum(["opted_out", "already"]) }),
    handler: async ({ targetId }) => {
      try {
        const result = await ports.optOut(targetId);
        if (result === "not_found") return { ok: false, status: 404, error: "not_found" } as const;
        return { ok: true, body: { result } };
      } catch {
        return unavailable;
      }
    },
  });

  const forget = endpoint({
    method: "POST",
    path: "/outreach/forget",
    auth: "session",
    input: z.object({ targetId: z.string().uuid() }),
    output: z.object({ forgotten: z.literal(true) }),
    handler: async ({ targetId }) => {
      try {
        if (!(await ports.forget(targetId))) {
          return { ok: false, status: 404, error: "not_found" } as const;
        }
        return { ok: true, body: { forgotten: true as const } };
      } catch {
        return unavailable;
      }
    },
  });

  // To approve's "Show the note": the stored note, its address and whether that is a guess, which
  // Paul sees before he approves (ADR-0085 item 2).
  const note = endpoint({
    method: "GET",
    path: "/approvals/outreach",
    auth: "session",
    input: z.object({ requestId: z.string().uuid() }),
    output: z.object({
      to: z.string(),
      emailStatus: z.enum(["verified", "pattern_guess"]),
      subject: z.string(),
      body: z.string(),
      cites: z.array(z.string()),
    }),
    handler: async ({ requestId }) => {
      try {
        const n = await ports.note(requestId);
        if (n === null) return { ok: false, status: 404, error: "not_found" } as const;
        notesRead?.mark(requestId);
        return {
          ok: true,
          body: {
            to: n.to,
            emailStatus: n.emailStatus,
            subject: n.subject,
            body: n.body,
            cites: [...n.cites],
          },
        };
      } catch {
        return unavailable;
      }
    },
  });

  return [list, add, optOut, forget, note, ...draftEndpoint(ports.draftNote)];
}

// Each outcome that files nothing, as a status and a fixed code (never a value).
const NOT_FILED: Record<
  Exclude<DraftNoteOutcome["kind"], "filed">,
  { status: 404 | 409 | 503; error: string }
> = {
  not_found: { status: 404, error: "not_found" },
  opted_out: { status: 409, error: "opted_out" },
  ended: { status: 409, error: "ended" },
  daily_limit: { status: 409, error: "daily_limit" },
  already_waiting: { status: 409, error: "already_waiting" },
  no_evidence: { status: 409, error: "no_evidence" },
  not_drafted: { status: 409, error: "not_drafted" },
  off: { status: 503, error: "off" },
};

// "Draft a note" (NS-538 slice 4b-3): on Paul's press only. The note is filed for his approval in
// To approve; nothing is sent. The span carries the outcome code only.
function draftEndpoint(draftNote: OutreachPorts["draftNote"]): AnyEndpoint[] {
  // Whether the page may offer "Draft a note": a yes or no, never why.
  const drafting = endpoint({
    method: "GET",
    path: "/outreach/drafting",
    auth: "session",
    input: z.object({}),
    output: z.object({ on: z.boolean() }),
    handler: async () => ({ ok: true, body: { on: draftNote !== undefined } }),
  });
  if (draftNote === undefined) return [drafting];
  // One draft at a time: a second press (a double click, another tab) spends no second model call.
  let running = false;
  return [
    drafting,
    endpoint({
      method: "POST",
      path: "/outreach/draft",
      auth: "session",
      input: z.object({ targetId: z.string().uuid() }),
      output: z.object({ requestId: z.string() }),
      handler: async ({ targetId }, { span }) => {
        if (running) return { ok: false, status: 409, error: "busy" } as const;
        running = true;
        try {
          const outcome = await draftNote(targetId);
          span.setAttribute("northstar.outreach.draft", outcome.kind);
          if (outcome.kind === "filed") return { ok: true, body: { requestId: outcome.requestId } };
          const r = NOT_FILED[outcome.kind];
          return { ok: false, status: r.status, error: r.error } as const;
        } catch (error) {
          // Paused, over the spend cap or the breaker open: nothing drafted, the page says so.
          // The span keeps the error's class only, never its message.
          span.setAttribute(
            "northstar.outreach.draft_error",
            error instanceof Error ? error.name : "unknown",
          );
          const paused = error instanceof HeldBack;
          return { ok: false, status: 503, error: paused ? "paused" : "unavailable" } as const;
        } finally {
          running = false;
        }
      },
    }),
  ];
}
