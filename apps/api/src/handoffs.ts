import type {
  FinishAccountRefusal,
  HandoffView,
  MissingFields,
  Resolved,
  ResolveError,
  RetryHandoffRefusal,
} from "@northstar/db";
import {
  DIAGNOSTIC_OUTCOMES,
  DIAGNOSTIC_STEPS,
  type Result,
  SITE_ANSWERS,
} from "@northstar/domain";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// "Needs your hands" (NS-121, APPLY-006, ACC-007): the applications a CAPTCHA, sign-in or
// verification step stopped, and Paul's word on what he did with each. Both need his session: an
// outcome of "submitted" moves his application. bin.ts wires packages/db, tests fake it.

export type HandoffPorts = {
  listOpen: () => Promise<HandoffView[]>;
  resolve: (
    handoffId: string,
    outcome: "submitted" | "gave_up",
  ) => Promise<Result<Resolved, ResolveError>>;
  // What each open `unmapped_required` handoff still needs (NS-361), by handoff id.
  missing?: () => Promise<Map<string, MissingFields>>;
  // needs_human → submitted through transitionApplication under this key; ok on a replay.
  markSubmitted: (applicationId: string, idempotencyKey: string) => Promise<{ ok: boolean }>;
  // NS-522: Paul closed the handoff ("I submitted it" or "I gave up"), so a one-click arm for its
  // application ends.
  onResolved?: (applicationId: string) => void;
  // Paul's "My account is ready" on an account step's handoff (NS-322 slice 3d-2d):
  // finishAccountHandoff marks the account ready and sends the application back to be prepared.
  // Unbound, the route isn't served.
  finishAccount?: (
    handoffId: string,
  ) => Promise<Result<{ applicationId: string; replayed: boolean }, FinishAccountRefusal>>;
  // Paul's "Prepare it again" on a form's stop (NS-420): retryHandoff closes the handoff and
  // sends the application back to be prepared, under a new approval. `notSent` is his own "It
  // didn't go through", needed once submit was pressed. Unbound, the route isn't served.
  retry?: (
    handoffId: string,
    notSent: boolean,
  ) => Promise<Result<{ applicationId: string; replayed: boolean }, RetryHandoffRefusal>>;
  // Best-effort immediate start after the durable needs_human → queued move. The starter's
  // next pass remains the fallback if the worker cannot be reached right now.
  wake?: (applicationId: string) => Promise<boolean>;
  // Whether the browser extension can work at all (NS-432): an extension key is set. The card
  // offers Pre-fill only then. Unset reads as no.
  extensionReady?: boolean;
  // Whether one-click filling is on (NS-602 item 4, ADR-0080's switch): the card leads with "Fill
  // it and open the site" only then. Unset or a failed read reads as off.
  oneClickOn?: () => Promise<boolean>;
};

// The key for Paul's "I submitted it": one per handoff, so a retried click never moves twice.
export const handoffSubmittedKey = (applicationId: string, handoffId: string) =>
  `application:${applicationId}:handoff:${handoffId}:submitted`;

// Only an https link is ever handed to the page (the database refuses anything else too).
const HttpsUrl = z.string().regex(/^https:\/\/[^\s]+$/);

const Handoffs = z.object({
  // A yes or no only (NS-432): whether Pre-fill can work here, never the key.
  extensionReady: z.boolean(),
  // A yes or no only (NS-602): whether one-click filling is on.
  oneClickOn: z.boolean(),
  items: z.array(
    z.object({
      handoffId: z.string(),
      applicationId: z.string(),
      ats: z.string(),
      reason: z.string(),
      applyUrl: HttpsUrl,
      // `account`: an account step stopped before the form was opened (NS-322), so nothing was
      // sent and "My account is ready" applies; `form` otherwise.
      stage: z.enum(["form", "account"]),
      // Whether submit was pressed or may have been (a press row, NS-389). False: the form can't
      // have gone out, so the card never says it may have (the wording sweep, 2026-12-10).
      pressed: z.boolean(),
      createdAt: z.string(),
      // Optional job context so cards on Activity name which job stopped.
      jobTitle: z.string().nullable().optional(),
      company: z.string().nullable().optional(),
      // Fixed step/outcome codes from submission_diagnostic (never a screenshot or page text),
      // so the card can tell a timeout from a page read failure.
      diagnosticSteps: z
        .array(z.object({ step: z.enum(DIAGNOSTIC_STEPS), outcome: z.enum(DIAGNOSTIC_OUTCOMES) }))
        .optional(),
      // What the job site answered (NS-562), a fixed code, for the card of a stop that may have
      // gone out (NS-602 slice 2). `unreadable` for a stored value off the list; absent with none.
      siteAnswer: z.enum([...SITE_ANSWERS, "unreadable"]).optional(),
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
      let open: Awaited<ReturnType<HandoffPorts["listOpen"]>>;
      try {
        open = await ports.listOpen();
      } catch {
        // The handoffs can't be read (Postgres down): a 503 the page words, never a 500 (NS-430).
        return { ok: false, status: 503, error: "unavailable" };
      }
      // A failed read drops the names only: the card still shows its reason (fail small).
      let missing = new Map<string, MissingFields>();
      if (ports.missing && open.some((h) => h.reason === "unmapped_required")) {
        try {
          missing = await ports.missing();
        } catch {
          missing = new Map();
        }
      }
      // Off unless the switch says on: a failed read never offers a button that would refuse.
      const oneClickOn = ports.oneClickOn ? await ports.oneClickOn().catch(() => false) : false;
      return {
        ok: true,
        body: {
          extensionReady: ports.extensionReady === true,
          oneClickOn: oneClickOn === true,
          items: open.map((h) => {
            const m = h.reason === "unmapped_required" ? missing.get(h.handoffId) : undefined;
            return {
              handoffId: h.handoffId,
              applicationId: h.applicationId,
              ats: h.ats,
              reason: h.reason,
              applyUrl: h.applyUrl,
              stage: h.stage,
              pressed: h.pressed,
              createdAt: h.createdAt.toISOString(),
              ...(h.jobTitle !== undefined
                ? { jobTitle: h.jobTitle === null ? null : fitLabel(h.jobTitle) || null }
                : {}),
              ...(h.company !== undefined
                ? { company: h.company === null ? null : fitLabel(h.company) || null }
                : {}),
              ...(h.diagnosticSteps && h.diagnosticSteps.length > 0
                ? {
                    diagnosticSteps: h.diagnosticSteps.map((s) => ({
                      step: s.step,
                      outcome: s.outcome,
                    })),
                  }
                : {}),
              ...(h.siteAnswer ? { siteAnswer: h.siteAnswer } : {}),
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
      // Closed another way already ("My account is ready", "Prepare it again"): nothing to do.
      const stored = r.value.outcome;
      if (stored !== "submitted" && stored !== "gave_up") {
        return { ok: false, status: 409, error: "already_resolved" };
      }
      // The stored outcome decides, not this request's: a "gave up" can't be turned into a
      // submission by a second click. A replay retries the move under the same key, so a move
      // that failed the first time (a 500) is finished by sending the click again.
      if (stored === "submitted") {
        const key = handoffSubmittedKey(r.value.applicationId, handoffId);
        const moved = await ports.markSubmitted(r.value.applicationId, key);
        if (!moved.ok) throw new Error("handoff: application status move failed");
      }
      ports.onResolved?.(r.value.applicationId);
      return { ok: true, body: { outcome: stored, replayed: r.value.replayed } };
    },
  });

  const served: AnyEndpoint[] = [list, resolve];
  const retry = ports.retry;
  if (retry !== undefined) {
    served.push(
      endpoint({
        method: "POST",
        path: "/handoffs/retry",
        auth: "session",
        input: z.object({ handoffId: z.uuid(), notSent: z.boolean() }),
        output: z.object({ replayed: z.boolean(), startedNow: z.boolean() }),
        handler: async ({ handoffId, notSent }) => {
          const r = await retry(handoffId, notSent);
          if (r.ok) {
            const startedNow = await ports.wake?.(r.value.applicationId).catch(() => false);
            return {
              ok: true,
              body: { replayed: r.value.replayed, startedNow: startedNow === true },
            };
          }
          if (r.error.kind === "NotFound") return { ok: false, status: 404, error: "not_found" };
          // Every other refusal is a fixed code the page words; nothing was moved.
          return { ok: false, status: 409, error: RETRY_CODES[r.error.kind] };
        },
      }),
    );
  }
  const finish = ports.finishAccount;
  if (finish === undefined) return served;
  const accountDone = endpoint({
    method: "POST",
    path: "/handoffs/account-done",
    auth: "session",
    input: z.object({ handoffId: z.uuid() }),
    output: z.object({ replayed: z.boolean() }),
    handler: async ({ handoffId }) => {
      const r = await finish(handoffId);
      if (r.ok) return { ok: true, body: { replayed: r.value.replayed } };
      if (r.error.kind === "NotFound") return { ok: false, status: 404, error: "not_found" };
      // Every other refusal is a fixed code the page words; nothing was moved.
      return { ok: false, status: 409, error: ACCOUNT_DONE_CODES[r.error.kind] };
    },
  });
  return [...served, accountDone];
}

// retryHandoff's refusals as the codes the page words (apps/web/src/handoffs.ts).
export const RETRY_CODES: Record<Exclude<RetryHandoffRefusal["kind"], "NotFound">, string> = {
  AccountStage: "account_stage",
  MayHaveGone: "may_have_gone",
  AlreadyResolved: "already_resolved",
  NotNeedsHuman: "not_needs_human",
};

// finishAccountHandoff's refusals as the codes the page words (apps/web/src/handoffs.ts).
export const ACCOUNT_DONE_CODES: Record<
  Exclude<FinishAccountRefusal["kind"], "NotFound">,
  string
> = {
  NotAccountStage: "not_account_stage",
  AlreadyResolved: "already_resolved",
  NotNeedsHuman: "not_needs_human",
  NoAccount: "no_account",
  PaulsOwnAccount: "own_account",
  NoPassword: "no_password",
  AccountChanged: "account_changed",
};
