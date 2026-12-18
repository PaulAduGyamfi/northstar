// The SDK types the gateway uses, imported in one place so the rest of the package doesn't
// depend on the SDK's file layout.

export type {
  BetaMessage,
  BetaUsage,
  MessageCreateParamsNonStreaming as MessageCreateParams,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";

// The request options the gateway sets: the per-route timeout in milliseconds and, for a route
// that opts out of retries (ADR-0086), the SDK's per-request `maxRetries`.
export type RequestOptions = { timeout: number; maxRetries?: number };
