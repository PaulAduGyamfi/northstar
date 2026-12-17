// Public entry of @northstar/llm: the only package that talks to Claude (ADR-0006, ADR-0013), and
// since NS-129 to OpenAI's embeddings endpoint (ADR-0033), for job text only.
export { anthropicClientOptions, createAnthropicClient } from "./anthropic-client.js";
// The LLM spend cap (NS-176, ADR-0021).
export {
  type BudgetHold,
  budgetHold,
  HOLD_AT,
  isCapped,
  type LlmBudget,
  loadLlmBudget,
  pausedPriorities,
  type RoutePriority,
  routeCap,
  type SpendMeter,
  type Spent,
  spendHold,
} from "./budget.js";
export type { MessagesClient } from "./client.js";
export { type LlmConfig, loadLlmConfig } from "./config.js";
// Job embeddings through OpenAI (NS-129, ADR-0033): off unless JOB_EMBEDDINGS=on (or, since NS-319, Paul's setting
// in the app, read by embeddingSettings in packages/sources).
export {
  createEmbedClient,
  EMBED_DIMENSIONS,
  EMBED_MODEL,
  EMBED_PRIORITY,
  EMBED_ROUTE,
  type EmbedClient,
  type EmbedFetch,
  EmbedResponseError,
  EmbedTransportError,
  MAX_EMBED_CHARS,
  MAX_EMBED_INPUTS,
  OPENAI_DEPENDENCY,
} from "./embed/client.js";
export { type EmbedConfig, loadEmbedConfig } from "./embed/config.js";
export { LlmTransportError } from "./errors.js";
export {
  canonicalJson,
  createRecordingClient,
  createReplayClient,
  MissingFixture,
  requestKey,
} from "./fixtures.js";
export {
  ANTHROPIC_DEPENDENCY,
  agentSwitch,
  createLlmGateway,
  type LlmGateway,
} from "./gateway.js";
export {
  type Admission,
  admit,
  type CallGuard,
  describeHeldBack,
  type GuardDecision,
  type GuardOutcome,
  HeldBack,
  type HeldBy,
} from "./guard.js";
export type { CallRecord, LlmOutcome } from "./outcome.js";
export { costUsd, type TokenUsage } from "./pricing.js";
export {
  DEFAULT_MODEL,
  type Effort,
  MODEL_TIERS,
  type ModelTier,
  modelOf,
  type Route,
} from "./route.js";
export { untrustedBlock } from "./untrusted.js";
