// Token prices in US cents per million tokens. Every price is a whole or half cent, so the
// arithmetic stays exact for any whole number of tokens.
// Source: Anthropic API reference model table (claude-api skill, cached 2026-11-03).
// Cache reads are 0.1x input for Haiku 5.5 and the listed price for Opus and Sonnet; a cache write
// is 1.25x input (5-minute TTL; spec NS-106 open question 4).
// One entry per tier (ADR-0076): a test keeps every tier's model priced.
// Update this table by hand when prices change (ADR-0013).
type Card = { input: number; output: number; cacheRead: number; cacheWrite: number };

// Haiku 5.5 has a second card for a prompt over 100K tokens (input, cache reads and cache writes
// together); the other models price every prompt length the same.
const CENTS_PER_MILLION: Readonly<
  Record<string, { card: Card; long?: { above: number; card: Card } }>
> = {
  "claude-opus-5-5": { card: { input: 400, output: 2000, cacheRead: 20, cacheWrite: 500 } },
  "claude-sonnet-5-5": { card: { input: 200, output: 1000, cacheRead: 10, cacheWrite: 250 } },
  "claude-haiku-5-5": {
    card: { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
    long: { above: 100_000, card: { input: 50, output: 250, cacheRead: 5, cacheWrite: 62.5 } },
  },
};

// The models with a price, for the tier test.
export const PRICED_MODELS: readonly string[] = Object.keys(CENTS_PER_MILLION);

export type TokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

// Cost of one call in USD, or null for a model with no known price (never a guess).
export function costUsd(model: string, usage: TokenUsage): number | null {
  const entry = CENTS_PER_MILLION[model];
  if (!entry) return null;
  const promptTokens = usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens;
  const price = entry.long && promptTokens > entry.long.above ? entry.long.card : entry.card;
  // tokens × cents-per-million is a whole or half number of "millionths of a cent": exact.
  const millionthsOfCent =
    usage.inputTokens * price.input +
    usage.outputTokens * price.output +
    usage.cacheReadTokens * price.cacheRead +
    usage.cacheWriteTokens * price.cacheWrite;
  return millionthsOfCent / 100_000_000;
}

// What a call would cost at the most expensive known model. The spend cap (NS-176, ADR-0021)
// meters an unpriced reply (a fallback model the API chose, a new id) at this, never at zero, so
// a model missing from the table can only over-count, never let spend through unmetered.
export function ceilingCostUsd(usage: TokenUsage): number {
  return Math.max(...Object.keys(CENTS_PER_MILLION).map((m) => costUsd(m, usage) ?? 0));
}
