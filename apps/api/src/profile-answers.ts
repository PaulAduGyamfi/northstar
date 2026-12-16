import { CANONICAL_QUESTIONS } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

const reusable = CANONICAL_QUESTIONS.filter((q) => q.kind === "reusable_narrative");
const Answer = z.object({
  canonicalId: z.string(),
  question: z.string(),
  text: z.string().nullable(),
});

export type ProfileAnswerPorts = {
  read: (canonicalId: string) => Promise<string | null>;
  save: (
    canonicalId: string,
    text: string,
  ) => Promise<{ saved: boolean; matched?: number; started?: number } | null>;
};

// A signed-in user writes reusable narrative answers in advance. The catalog, not a caller's
// arbitrary id, controls which answers can later be reused on an application.
export function profileAnswerEndpoints(ports: ProfileAnswerPorts): AnyEndpoint[] {
  return [
    endpoint({
      method: "GET",
      path: "/profile/answers",
      auth: "session",
      input: z.object({}),
      output: z.object({ items: z.array(Answer) }),
      handler: async () => ({
        ok: true,
        body: {
          items: await Promise.all(
            reusable.map(async (q) => ({
              canonicalId: q.id,
              question: q.text,
              text: await ports.read(q.id),
            })),
          ),
        },
      }),
    }),
    endpoint({
      method: "POST",
      path: "/profile/answers",
      auth: "session",
      input: z.object({ canonicalId: z.string(), text: z.string().trim().min(1).max(5000) }),
      output: z.object({
        saved: z.boolean(),
        matched: z.number().int().nonnegative().optional(),
        started: z.number().int().nonnegative().optional(),
      }),
      handler: async ({ canonicalId, text }) => {
        if (!reusable.some((q) => q.id === canonicalId))
          return { ok: false, status: 400, error: "unknown_question" };
        const result = await ports.save(canonicalId, text);
        return result === null
          ? { ok: false, status: 400, error: "invalid_answer" }
          : { ok: true, body: result };
      },
    }),
  ];
}
