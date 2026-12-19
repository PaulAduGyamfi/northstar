import type { z } from "zod";
import type { RoutePriority } from "./budget.js";

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

// ADR-0076 (amending ADR-0006): three tiers. A route moves off `top` only after its eval is
// re-recorded on the new tier at or above its baseline, and that move is recorded in the ADR.
export type ModelTier = "small" | "mid" | "top";

export const MODEL_TIERS: Readonly<Record<ModelTier, string>> = {
  small: "claude-haiku-5-5",
  mid: "claude-sonnet-5-5",
  top: "claude-opus-5-5",
};

// ADR-0006: one default model, the top tier. Every route runs on it until ADR-0076's rule moves it.
export const DEFAULT_MODEL = MODEL_TIERS.top;

// Haiku 5.5 has no server-side refusal fallback, so a request naming one would be refused.
const NO_SERVER_FALLBACK: ReadonlySet<string> = new Set([MODEL_TIERS.small]);

// Everything the gateway needs to know about one kind of model call.
export type Route<Input, Output> = {
  // kebab-case, also the eval folder name (evals/<name>).
  name: string;
  // Versioned prompt. A changed prompt gets a new version, never an edit (llm.md).
  prompt: { id: string; version: number; text: string };
  // An exact model id. Wins over `tier`; for tests and one-off measurements, not routes.
  model?: string;
  // The route's tier (ADR-0076). Unset means `top`. Moving a route needs its eval re-recorded.
  tier?: ModelTier;
  // Required: Opus 5.5 defaults to medium, so every route chooses deliberately (ADR-0006).
  effort: Effort;
  maxTokens: number;
  // Per-attempt timeout (RES-005). The SDK retries 408/409/429/5xx up to twice, each attempt
  // with this timeout, so the worst case is about 3 × timeoutMs plus backoff.
  timeoutMs: number;
  // Opt-outs for a route strangers can call (ADR-0086 item 4), so one call has a fixed price:
  // `thinking: "off"` sends no thinking (Sonnet 5.5's `between_tools`, Haiku 5.5's `disabled`;
  // refused on the top tier, where it can't be turned off), `serverFallback: false` drops the refusal fallback (a
  // rerun on another model), and `retries: 0` stops the SDK retrying. Unset keeps today's request
  // bytes, so every other route's fixtures stay valid.
  thinking?: "off";
  serverFallback?: false;
  retries?: 0;
  // How the spend cap treats it (ADR-0021): `fresh` runs past the cap up to a ceiling, `low`
  // pauses first. Default `normal`.
  priority?: RoutePriority;
  // Checked again on arrival; the JSON schema sent to the API is made from it.
  output: z.ZodType<Output>;
  // `stable` blocks are cached and must not vary per call. `volatile` is the per-call request,
  // with untrusted text wrapped by untrustedBlock().
  render(input: Input): { stable: string[]; volatile: string };
};

// The model a route runs on: its exact model, else its tier's, else the default.
export function modelOf(route: { model?: string; tier?: ModelTier }): string {
  return route.model ?? (route.tier ? MODEL_TIERS[route.tier] : DEFAULT_MODEL);
}

// Whether a request on this model may carry `fallbacks` (ADR-0006 "enable server-side fallbacks").
export function hasServerFallback(model: string): boolean {
  return !NO_SERVER_FALLBACK.has(model);
}
