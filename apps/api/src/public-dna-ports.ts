import {
  type CallGuard,
  createLlmGateway,
  HeldBack,
  type LlmBudget,
  type LlmGateway,
  type LlmOutcome,
  LlmTransportError,
  type MessagesClient,
  type SpendMeter,
} from "@northstar/llm";
import { careerDnaPreviewRoute, type PreviewExtract, previewFromExtract } from "@northstar/profile";
import type { PreviewParser } from "./preview-parse.js";
import type { PublicDnaPorts } from "./public-dna.js";

// The public preview's ports (NS-540, ADR-0086 items 4, 6 and 7): the parse process, then the
// preview's own gateway, then plain code. Nothing here reads anything of Paul's: no atom, story,
// job, profile or card choice (a boundary test pins this file's imports). The bytes, the text and
// the extraction live only in this call.

export const PREVIEW_ROUTE = careerDnaPreviewRoute().name;
// The preview's own breaker, so strangers' failures never open the `anthropic` one Paul's routes
// share (item 4).
export const PREVIEW_DEPENDENCY = "anthropic-preview";

// The preview's budget: its route's own daily cap and nothing else (item 6). Paul's daily and
// monthly caps never apply to it, and his sums leave its spend out (`STRANGER_ROUTES`).
export function previewBudget(capUsd: number): LlmBudget {
  return { dailyUsd: null, monthlyUsd: null, routeDailyUsd: { [PREVIEW_ROUTE]: capUsd } };
}

// The one place the preview's gateway is built: its own breaker and the route cap alone.
export function previewGateway(deps: {
  client: MessagesClient;
  now: () => number;
  guard: CallGuard;
  meter: SpendMeter;
  capUsd: number;
}): LlmGateway {
  return createLlmGateway({
    client: deps.client,
    now: deps.now,
    guard: deps.guard,
    budget: { caps: previewBudget(deps.capUsd), meter: deps.meter },
    dependency: PREVIEW_DEPENDENCY,
  });
}

export function publicDnaPorts(deps: {
  // True while the `agent:career-dna-preview` kill switch pauses the preview.
  paused: () => Promise<boolean>;
  // One parser for the whole process, so one parse runs at a time.
  parse: PreviewParser;
  gateway: LlmGateway;
}): PublicDnaPorts {
  return {
    paused: deps.paused,
    preview: async ({ kind, bytes }) => {
      // An exact copy: the parse process gets only this upload's bytes, never a pooled buffer's.
      const read = await deps.parse({ kind, bytes: new Uint8Array(bytes) });
      if (!read.ok) return { ok: false, code: "unreadable" };
      const meta = { pages: read.pages };
      let outcome: LlmOutcome<PreviewExtract>;
      try {
        outcome = await deps.gateway.call(careerDnaPreviewRoute(), { text: read.text });
      } catch (error) {
        // Held back or unreachable: a fixed code, never retried (item 5).
        if (error instanceof HeldBack) {
          return { ok: false, code: error.by === "kill_switch" ? "paused" : "busy", ...meta };
        }
        if (error instanceof LlmTransportError) return { ok: false, code: "busy", ...meta };
        throw error;
      }
      const cost = { ...meta, costUsd: outcome.record.costUsd };
      // Cut off at the token cap: never shown partly (item 4).
      if (outcome.kind === "Truncated") return { ok: false, code: "too_long", ...cost };
      if (outcome.kind !== "Ok") return { ok: false, code: "unreadable", ...cost };
      const shown = previewFromExtract(outcome.output, read.text);
      if (!shown.ok) {
        return {
          ok: false,
          code: shown.reason === "no_evidence" ? "no_evidence" : "unreadable",
          ...cost,
        };
      }
      return { ok: true, view: shown.view, ...cost };
    },
  };
}
