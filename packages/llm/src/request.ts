import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { hasServerFallback, MODEL_TIERS, modelOf, type Route } from "./route.js";
import type { MessageCreateParams, RequestOptions } from "./sdk-types.js";

// Opus 5.5 declines some requests; the API then retries on a fallback model it picks by
// refusal category (ADR-0006 "enable server-side fallbacks").
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

// How each model turns thinking off (ADR-0086 item 4). Sonnet 5.5 refuses `disabled` with a 400
// and takes `between_tools` instead (at effort high or below, no other field); Haiku 5.5 takes
// `disabled`. Opus 5.5 can't turn it off at all, so a route asking for that is a mistake.
function thinkingOff(
  model: string,
  effort: string,
): { type: "between_tools" } | { type: "disabled" } {
  // Both models refuse thinking off above effort `high`: say so here, not in a 400 per call.
  if (effort === "xhigh" || effort === "max") {
    throw new Error(`thinking can't be turned off at effort ${effort}`);
  }
  if (model === MODEL_TIERS.mid) return { type: "between_tools" };
  if (model === MODEL_TIERS.small) return { type: "disabled" };
  throw new Error(`thinking can't be turned off on ${model}`);
}

// Builds the exact request for one call. Pure and deterministic: the same input gives the same
// bytes, which prompt caching and fixture keys both depend on (ADR-0013).
export function buildRequest<I, O>(
  route: Route<I, O>,
  input: I,
): { params: MessageCreateParams; options: RequestOptions } {
  const { stable, volatile } = route.render(input);
  // Stable first: the prompt, then each stable context block (llm.md caching order).
  const systemTexts = [route.prompt.text, ...stable];
  const lastIndex = systemTexts.length - 1;
  // Keep only the JSON schema; the gateway validates the reply with the Zod schema itself.
  const { type, schema } = betaZodOutputFormat(route.output);

  const model = modelOf(route);
  const params: MessageCreateParams = {
    model,
    max_tokens: route.maxTokens,
    thinking: route.thinking === "off" ? thinkingOff(model, route.effort) : { type: "adaptive" },
    output_config: { effort: route.effort, format: { type, schema } },
    // One breakpoint, on the last stable block: everything before it is reused across calls.
    system: systemTexts.map((text, index) =>
      index === lastIndex
        ? { type: "text", text, cache_control: { type: "ephemeral" } }
        : { type: "text", text },
    ),
    messages: [{ role: "user", content: volatile }],
    // Same key order as before tiers existed, so a top-tier request's bytes (and fixture keys)
    // don't change. A model with no server-side fallback gets neither field.
    ...(hasServerFallback(model) && route.serverFallback !== false
      ? { betas: [FALLBACK_BETA], fallbacks: "default" as const }
      : {}),
  };
  const options: RequestOptions = { timeout: route.timeoutMs };
  // Only when the route opts out, so other routes keep the client's own retries.
  if (route.retries === 0) options.maxRetries = 0;
  return { params, options };
}
