import { HeldBack } from "@northstar/llm";
import {
  type EvidenceItem,
  PROFILE_COPY_KINDS,
  type ProfileCopyKind,
  type ProfileCopyRequest,
  type ProfileCopyResult,
  profileCopyText,
} from "@northstar/profile";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// Drafted replacements for the Profile grade's text fixes (NS-558 slice 2, GRD-003): a LinkedIn
// About section or a GitHub profile README, drafted on Paul's press only and checked by code
// (`draftProfileCopy`). The answer is the copy as Paul pastes it and how many of his items it
// cites: never the model's record, the evidence or the check's failures. Nothing is stored or
// sent: Paul copies it and applies it himself (ADR-0003). The route stays off until Paul records
// it (PROFILE_COPY_DRAFT, ADR-0016 item 8). Nothing here logs: the outcome is a fixed code.

export type ProfileCopyOutcome =
  | { kind: "drafted"; text: string; cites: number }
  // Paul has no approved stories or resume lines yet: no copy without evidence.
  | { kind: "no_evidence" }
  // The model refused, or its draft failed the check: nothing is shown.
  | { kind: "not_drafted" }
  | { kind: "off" };

export type DraftCopyDeps = {
  // Paul's approved stories and current resume atoms, his voice guide, the phrases he keeps
  // deleting, and his saved roles (which only order the evidence).
  evidence: () => Promise<{
    items: EvidenceItem[];
    voiceGuide: string;
    avoid: string[];
    focus: string;
  }>;
  // draftProfileCopy through the API's gateway. Throws HeldBack while paused or over the cap.
  draft: (request: ProfileCopyRequest) => Promise<ProfileCopyResult>;
};

// One draft for one kind: the evidence read, the route called, the result reduced to the copy's
// text and a count of the distinct items it cites.
export async function draftCopy(
  deps: DraftCopyDeps,
  kind: ProfileCopyKind,
): Promise<ProfileCopyOutcome> {
  const { items, voiceGuide, avoid, focus } = await deps.evidence();
  const result = await deps.draft({ kind, focus, voiceGuide, avoid, items });
  switch (result.kind) {
    case "off":
      return { kind: "off" };
    case "no_evidence":
      return { kind: "no_evidence" };
    case "needs_human":
      return { kind: "not_drafted" };
    case "drafted": {
      const cited = new Set(result.draft.sentences.flatMap((s) => s.cites.map((c) => c.id)));
      return { kind: "drafted", text: profileCopyText(result.draft), cites: cited.size };
    }
  }
}

// Each outcome that shows nothing, as a fixed code the page words.
const NOT_DRAFTED: Record<
  Exclude<ProfileCopyOutcome["kind"], "drafted">,
  { status: 409 | 503; error: string }
> = {
  no_evidence: { status: 409, error: "no_evidence" },
  not_drafted: { status: 409, error: "not_drafted" },
  off: { status: 503, error: "off" },
};

// `draft` is bound only while PROFILE_COPY_DRAFT is on with a real Claude key (bin.ts).
export function profileCopyEndpoints(
  draft?: (kind: ProfileCopyKind) => Promise<ProfileCopyOutcome>,
): AnyEndpoint[] {
  // Whether the page should offer "Draft it" at all.
  const drafting = endpoint({
    method: "GET",
    path: "/profile/grade/drafting",
    auth: "session",
    input: z.object({}),
    output: z.object({ on: z.boolean() }),
    handler: async () => ({ ok: true, body: { on: draft !== undefined } }),
  });
  if (draft === undefined) return [drafting];
  // One draft at a time: a second press while one runs would pay for the same copy twice.
  let running = false;
  return [
    drafting,
    endpoint({
      method: "POST",
      path: "/profile/grade/draft",
      auth: "session",
      input: z.object({ kind: z.enum(PROFILE_COPY_KINDS) }).strict(),
      output: z.object({ text: z.string(), cites: z.number().int().nonnegative() }),
      handler: async ({ kind }, { span }) => {
        if (running) return { ok: false, status: 409, error: "busy" } as const;
        running = true;
        try {
          const outcome = await draft(kind);
          span.setAttribute("northstar.profile_copy.kind", kind);
          span.setAttribute("northstar.profile_copy.outcome", outcome.kind);
          if (outcome.kind === "drafted") {
            return { ok: true, body: { text: outcome.text, cites: outcome.cites } };
          }
          const r = NOT_DRAFTED[outcome.kind];
          return { ok: false, status: r.status, error: r.error } as const;
        } catch (error) {
          // Paused, over the spend cap or the breaker open: nothing drafted, the page says so.
          // The span keeps the error's class only, never its message.
          span.setAttribute(
            "northstar.profile_copy.error",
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
