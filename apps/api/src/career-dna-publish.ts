import { type CARD_FIELDS, CardView } from "@northstar/domain";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// The Career DNA share card's session endpoints (NS-525 part 4b, ADR-0081 items 1, 2, 3 and 7):
// the only API code that asks the Publish Gateway's write path (packages/db's
// career-dna-publish-write.ts) to file, publish or revoke. Every one needs Paul's session; a POST
// also needs the web app's Origin (server.ts). bin.ts binds the ports to the write path; tests fake
// them. The public read is public-card.ts, never here.

export type CardStatusView = {
  live: { publishedAt: Date; views: number; outOfDate: boolean } | null;
  ready: { decisionId: string; effectiveAt: Date } | null;
  waiting: { requestId: string } | null;
};

type Choices = Record<(typeof CARD_FIELDS)[number], boolean>;

export type CardPublishPorts = {
  status: () => Promise<CardStatusView>;
  request: (input: {
    choices: Choices;
    clickKey: string;
  }) => Promise<{ ok: true; requestId: string } | { ok: false; code: string }>;
  publish: (
    decisionId: string,
  ) => Promise<
    | { ok: true; kind: "published"; token: string }
    | { ok: true; kind: "already"; state: "published" | "revoked" }
    | { ok: false; code: string }
  >;
  revoke: () => Promise<{ revoked: boolean }>;
  // To approve's preview: the stored view of the candidate's own request, or null.
  requestView: (requestId: string) => Promise<unknown | null>;
};

// The refusals a page can word; anything else reads as `refused`.
const REQUEST_CODES = ["off", "paused", "no_report", "cant_show", "already_waiting"] as const;
const PUBLISH_CODES = [
  "off",
  "paused",
  "daily_limit",
  "not_found",
  "wait",
  "not_approved",
  "changed",
] as const;

// Lowercase, as crypto.randomUUID writes them and the write path checks them.
const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const ChoicesInput = z
  .object({ employers: z.boolean(), role_years: z.boolean(), figures: z.boolean() })
  .strict();

export function cardPublishEndpoints(ports: CardPublishPorts): AnyEndpoint[] {
  const status = endpoint({
    method: "GET",
    path: "/career-dna/share",
    auth: "session",
    input: z.object({}),
    output: z.object({
      live: z
        .object({ publishedAt: z.string(), views: z.number().int(), outOfDate: z.boolean() })
        .nullable(),
      ready: z.object({ decisionId: z.string(), effectiveAt: z.string() }).nullable(),
      waiting: z.object({ requestId: z.string() }).nullable(),
    }),
    handler: async () => {
      let s: CardStatusView;
      try {
        s = await ports.status();
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      return {
        ok: true,
        body: {
          live: s.live
            ? {
                publishedAt: s.live.publishedAt.toISOString(),
                views: s.live.views,
                outOfDate: s.live.outOfDate,
              }
            : null,
          ready: s.ready
            ? { decisionId: s.ready.decisionId, effectiveAt: s.ready.effectiveAt.toISOString() }
            : null,
          waiting: s.waiting,
        },
      };
    },
  });

  // Paul's "Ask to publish": files the card he chose for To approve. Nothing is public yet.
  const request = endpoint({
    method: "POST",
    path: "/career-dna/share/request",
    auth: "session",
    input: z.object({ choices: ChoicesInput, clickKey: Uuid }).strict(),
    output: z.object({ requestId: z.string() }),
    handler: async (input) => {
      const filed = await ports.request(input);
      if (filed.ok) return { ok: true, body: { requestId: filed.requestId } };
      const code = (REQUEST_CODES as readonly string[]).includes(filed.code)
        ? filed.code
        : "refused";
      return { ok: false, status: 409, error: code };
    },
  });

  // Paul's "Publish" after his approval's undo window: the link's token, shown once. The answer
  // is never cached (server.ts sends no-store) and the token is never logged.
  const publish = endpoint({
    method: "POST",
    path: "/career-dna/share/publish",
    auth: "session",
    input: z.object({ decisionId: Uuid }).strict(),
    output: z.object({
      outcome: z.enum(["published", "already_published", "already_revoked"]),
      token: z.string().nullable(),
    }),
    handler: async ({ decisionId }) => {
      const done = await ports.publish(decisionId);
      if (done.ok && done.kind === "published") {
        return { ok: true, body: { outcome: "published" as const, token: done.token } };
      }
      if (done.ok) {
        const outcome =
          done.state === "published"
            ? ("already_published" as const)
            : ("already_revoked" as const);
        return { ok: true, body: { outcome, token: null } };
      }
      const code = (PUBLISH_CODES as readonly string[]).includes(done.code) ? done.code : "refused";
      return { ok: false, status: 409, error: code };
    },
  });

  // Paul's Revoke (ADR-0081 item 7): never refused while a link is live.
  const revoke = endpoint({
    method: "POST",
    path: "/career-dna/share/revoke",
    auth: "session",
    input: z.object({}).strict(),
    output: z.object({ revoked: z.boolean() }),
    handler: async () => ({ ok: true, body: await ports.revoke() }),
  });

  // To approve's "Show the card": exactly the stored view, parsed strictly again.
  const preview = endpoint({
    method: "GET",
    path: "/approvals/career-dna",
    auth: "session",
    input: z.object({ requestId: Uuid }).strict(),
    output: z.object({ view: CardView }),
    handler: async ({ requestId }) => {
      const stored = await ports.requestView(requestId);
      const view = CardView.safeParse(stored);
      if (!view.success) return { ok: false, status: 404, error: "not_found" };
      return { ok: true, body: { view: view.data } };
    },
  });

  return [status, request, publish, revoke, preview];
}
