import type { DeadLetterView, FeedNames } from "@northstar/db";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import { JobFit } from "./job-fit.js";

// The dead-letter view (NS-215, RES-007): work that exhausted its retries, behind Paul's session,
// and his retry, skip or hand-off. A letter's subject is left out: it names a row, which the page
// has no use for. bin.ts wires packages/db's store, tests fake it.

const ACTIONS = ["retry", "skip", "hand_off"] as const;

export type DeadLetterPorts = {
  list: () => Promise<DeadLetterView[]>;
  // Resolves application subjects (`application:<uuid>`) to job title and company, so Status can
  // name which job stopped and link to it without exposing raw subjects.
  names?: (subjects: string[]) => Promise<Map<string, FeedNames>>;
  resolve: (input: {
    deadLetterId: string;
    action: (typeof ACTIONS)[number];
    actor: "user";
  }) => Promise<
    | { ok: true; value: { kind: string; subject: string } }
    | { ok: false; error: { kind: "NotFound" } | { kind: "AlreadyResolved" } }
  >;
};

const APP_SUBJECT = /^application:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

const Letter = z.object({
  deadLetterId: z.string(),
  kind: z.string(),
  reasonCode: z.string(),
  attempts: z.number(),
  deadAt: z.string(),
  // Present only for letters about a specific application, never the raw subject string.
  application: z
    .object({
      applicationId: z.string(),
      fit: JobFit,
      jobTitle: z.string().nullable(),
      company: z.string().nullable(),
    })
    .optional(),
});

const Resolve = z.object({
  deadLetterId: z.string().uuid(),
  action: z.enum(ACTIONS),
});

export function deadLetterEndpoints(ports: DeadLetterPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/dead-letters",
    auth: "session",
    input: z.object({}),
    output: z.object({ items: z.array(Letter) }),
    handler: async () => {
      try {
        const letters = await ports.list();
        const appSubjects = letters
          .map((l) => l.subject)
          .filter((subject) => APP_SUBJECT.test(subject));
        let named = new Map<string, FeedNames>();
        if (ports.names && appSubjects.length > 0) {
          try {
            named = await ports.names(appSubjects);
          } catch {
            named = new Map();
          }
        }
        return {
          ok: true,
          body: {
            // Fields picked by name: the subject never leaves the server.
            items: letters.map((l) => {
              const match = APP_SUBJECT.exec(l.subject);
              const info = match ? named.get(l.subject) : undefined;
              return {
                deadLetterId: l.deadLetterId,
                kind: l.kind,
                reasonCode: l.reasonCode,
                attempts: l.attempts,
                deadAt: l.deadAt.toISOString(),
                ...(match?.[1] && info
                  ? {
                      application: {
                        applicationId: match[1],
                        fit: info.fit,
                        jobTitle:
                          info.jobTitle === null ? null : postingText(info.jobTitle) || null,
                        company: info.company === null ? null : postingText(info.company) || null,
                      },
                    }
                  : {}),
              };
            }),
          },
        };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  const resolve = endpoint({
    method: "POST",
    path: "/dead-letters/resolve",
    auth: "session",
    input: Resolve,
    output: z.object({ kind: z.string(), action: z.enum(ACTIONS) }),
    handler: async ({ deadLetterId, action }) => {
      try {
        // Only Paul's signed-in path reaches this, so the resolution is his, whatever the body says.
        const r = await ports.resolve({ deadLetterId, action, actor: "user" });
        if (!r.ok) {
          return r.error.kind === "NotFound"
            ? { ok: false, status: 404, error: "not_found" }
            : { ok: false, status: 409, error: "already_resolved" };
        }
        return { ok: true, body: { kind: r.value.kind, action } };
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });

  return [list, resolve];
}
