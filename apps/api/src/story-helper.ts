import {
  answerText,
  type DraftRequest,
  type DraftResult,
  type EvidenceItem,
} from "@northstar/profile";
import { isSpanContextValid } from "@opentelemetry/api";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// A suggestion is a one-use preview. Keeping a source and the person's own
// notes is an independent decision. No endpoint accepts the model's prose as
// an approved story or a reusable answer.
const Source = z.object({ id: z.uuid(), kind: z.enum(["atom", "story"]), text: z.string() });
const Notes = z.object({
  sourceId: z.uuid(),
  contribution: z.string().trim().max(1000),
  outcome: z.string().trim().max(600),
});
const Keep = Notes.extend({
  contribution: z.string().trim().min(1).max(1000),
  role: z.enum(["ownership", "collaboration", "leadership", "learning"]),
  remember: z.literal(true),
}).strict();
export type StoryHelperPorts = {
  sources: () => Promise<EvidenceItem[]>;
  suggest: (
    input: Pick<DraftRequest, "question" | "items" | "selectedIds" | "limit">,
  ) => Promise<DraftResult>;
  remember: (
    facts: Omit<z.infer<typeof Keep>, "remember" | "sourceId"> & {
      atomId: string;
      traceId: string | null;
    },
  ) => Promise<"saved" | "changed" | "open">;
  refreshCareerDna: () => Promise<boolean>;
};

const unavailable = { ok: false, status: 503, error: "unavailable" } as const;
export function storyHelperEndpoints(ports: StoryHelperPorts): AnyEndpoint[] {
  const sources = endpoint({
    method: "GET",
    path: "/profile/interview/sources",
    auth: "session",
    input: z.object({}),
    output: z.object({ sources: z.array(Source) }),
    handler: async () => {
      try {
        return {
          ok: true,
          body: {
            sources: (await ports.sources()).map(({ id, kind, text, checkText }) => ({
              id,
              kind,
              text: checkText ?? text,
            })),
          },
        };
      } catch {
        return unavailable;
      }
    },
  });
  // One in flight in this single-owner pilot. The regular draft route also
  // checks the feature, daily allowance, spend cap, citations and voice.
  let drafting = false;
  const suggest = endpoint({
    method: "POST",
    path: "/profile/interview/suggest",
    auth: "session",
    input: Notes.extend({
      question: z.string().trim().min(1).max(4000),
      limit: z.number().int().positive().max(50000).nullable(),
    }).strict(),
    output: z.union([
      z.object({ kind: z.literal("draft"), text: z.string() }),
      z.object({ kind: z.enum(["off", "follow_up", "unavailable"]) }),
    ]),
    handler: async ({ sourceId, contribution, outcome, question, limit }) => {
      if (drafting) return { ok: false, status: 409 as const, error: "busy" };
      drafting = true;
      try {
        const source = (await ports.sources()).find((s) => s.id === sourceId);
        if (!source) return { ok: false, status: 409 as const, error: "changed" };
        const items = [source];
        const notes = [contribution, outcome].filter(Boolean).join("\n");
        if (notes) items.push({ kind: "story", id: "personal-notes", text: notes });
        const result = await ports.suggest({
          question,
          items,
          selectedIds: items.map((s) => s.id),
          limit,
        });
        if (result.kind === "off") return { ok: true, body: { kind: "off" as const } };
        if (result.kind === "needs_human")
          return { ok: true, body: { kind: "unavailable" as const } };
        if (result.draft.followUps.length)
          return { ok: true, body: { kind: "follow_up" as const } };
        return { ok: true, body: { kind: "draft" as const, text: answerText(result.draft) } };
      } catch {
        return unavailable;
      } finally {
        drafting = false;
      }
    },
  });
  const remember = endpoint({
    method: "POST",
    path: "/profile/interview/remember",
    auth: "session",
    input: Keep,
    output: z.object({ status: z.literal("saved") }),
    handler: async ({ sourceId, contribution, outcome, role }, { span }) => {
      try {
        const ctx = span.spanContext();
        const result = await ports.remember({
          atomId: sourceId,
          contribution,
          outcome,
          role,
          traceId: isSpanContextValid(ctx) ? ctx.traceId : null,
        });
        if (result !== "saved") return { ok: false, status: 409 as const, error: result };
        await ports.refreshCareerDna().catch(() => false);
        return { ok: true, body: { status: "saved" as const } };
      } catch {
        return unavailable;
      }
    },
  });
  return [sources, suggest, remember];
}
