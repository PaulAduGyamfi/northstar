import type {
  HandoffOutcome,
  HandoffView,
  MissingFields,
  Resolved,
  ResolveError,
} from "@northstar/db";
import type { Result } from "@northstar/domain";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Needs your hands" (NS-121, APPLY-006, ACC-007): the applications a CAPTCHA, sign-in or
// verification step stopped, and Paul's word on what he did with each. Both need his session: an
// outcome of "submitted" moves his application. bin.ts wires packages/db, tests fake it.

export type HandoffPorts = {
  listOpen: () => Promise<HandoffView[]>;
  resolve: (handoffId: string, outcome: HandoffOutcome) => Promise<Result<Resolved, ResolveError>>;
  // What each open `unmapped_required` handoff still needs (NS-361), by handoff id.
  missing?: () => Promise<Map<string, MissingFields>>;
  // needs_human → submitted through transitionApplication under this key; ok on a replay.
  markSubmitted: (applicationId: string, idempotencyKey: string) => Promise<{ ok: boolean }>;
};

// The key for Paul's "I submitted it": one per handoff, so a retried click never moves twice.
export const handoffSubmittedKey = (applicationId: string, handoffId: string) =>
  `application:${applicationId}:handoff:${handoffId}:submitted`;

// Only an https link is ever handed to the page (the database refuses anything else too).
const HttpsUrl = z.string().regex(/^https:\/\/[^\s]+$/);

const Handoffs = z.object({
  items: z.array(
    z.object({
      handoffId: z.string(),
      applicationId: z.string(),
      ats: z.string(),
      reason: z.string(),
      applyUrl: HttpsUrl,
      createdAt: z.string(),
      // Only on a handoff for required fields (NS-361): the labels shown, and how many more.
      missing: z
        .object({
          labels: z.array(z.string().min(1).max(200)).max(10),
          others: z.number().int().min(0),
        })
        .optional(),
    }),
  ),
});

// A label cleaned like posting text, then cut to MAX_LABEL UTF-16 units by whole characters:
// `postingText` counts characters, the output schema counts units, and an employer's label full
// of emoji must never fail the whole list (fail small).
const MAX_LABEL = 200;
function fitLabel(label: string): string {
  let out = "";
  for (const ch of postingText(label)) {
    if (out.length + ch.length > MAX_LABEL) break;
    out += ch;
  }
  return out;
}

// The most labels a card lists; the rest are counted.
export const MAX_MISSING_LABELS = 10;

// The employer's labels, cleaned like any posting text, at most ten, the rest counted with the
// fields no stored form named.
export function missingView(m: MissingFields): { labels: string[]; others: number } {
  const labels = [...new Set(m.labels.map(fitLabel).filter((l) => l !== ""))];
  const shown = labels.slice(0, MAX_MISSING_LABELS);
  return { labels: shown, others: m.unnamed + (labels.length - shown.length) };
}

const Resolve = z.object({
  handoffId: z.uuid(),
  outcome: z.enum(["submitted", "gave_up"]),
});

export function handoffEndpoints(ports: HandoffPorts): AnyEndpoint[] {
  const list = endpoint({
    method: "GET",
    path: "/handoffs",
    auth: "session",
    input: z.object({}),
    output: Handoffs,
    handler: async () => {
      const open = await ports.listOpen();
      // A failed read drops the names only: the card still shows its reason (fail small).
      let missing = new Map<string, MissingFields>();
      if (ports.missing && open.some((h) => h.reason === "unmapped_required")) {
        try {
          missing = await ports.missing();
        } catch {
          missing = new Map();
        }
      }
      return {
        ok: true,
        body: {
          items: open.map((h) => {
            const m = h.reason === "unmapped_required" ? missing.get(h.handoffId) : undefined;
            return {
              handoffId: h.handoffId,
              applicationId: h.applicationId,
              ats: h.ats,
              reason: h.reason,
              applyUrl: h.applyUrl,
              createdAt: h.createdAt.toISOString(),
              ...(m === undefined ? {} : { missing: missingView(m) }),
            };
          }),
        },
      };
    },
  });

  const resolve = endpoint({
    method: "POST",
    path: "/handoffs/resolve",
    auth: "session",
    input: Resolve,
    output: z.object({ outcome: z.enum(["submitted", "gave_up"]), replayed: z.boolean() }),
    handler: async ({ handoffId, outcome }) => {
      const r = await ports.resolve(handoffId, outcome);
      if (!r.ok && r.error.kind === "NotFound")
        return { ok: false, status: 404, error: "not_found" };
      // "I submitted it" for an application no longer waiting on Paul: nothing is stored, and the
      // handoff stays open so he can say "I gave up" instead.
      if (!r.ok) return { ok: false, status: 409, error: "not_needs_human" };
      // The stored outcome decides, not this request's: a "gave up" can't be turned into a
      // submission by a second click. A replay retries the move under the same key, so a move
      // that failed the first time (a 500) is finished by sending the click again.
      if (r.value.outcome === "submitted") {
        const key = handoffSubmittedKey(r.value.applicationId, handoffId);
        const moved = await ports.markSubmitted(r.value.applicationId, key);
        if (!moved.ok) throw new Error("handoff: application status move failed");
      }
      return { ok: true, body: { outcome: r.value.outcome, replayed: r.value.replayed } };
    },
  });

  return [list, resolve];
}
