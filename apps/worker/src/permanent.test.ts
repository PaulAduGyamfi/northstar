import { LlmTransportError } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { PERMANENT, permanentReason } from "./permanent.js";
import { googleRefusal } from "./test/google-refusal.js";

// Permanent errors (NS-357): which upstream answers won't change on a retry. Fakes only.

describe("permanentReason", () => {
  it("names Google refusing a read and Claude refusing a request", async () => {
    expect([
      permanentReason(await googleRefusal(404)),
      permanentReason(await googleRefusal(400)),
      permanentReason(new LlmTransportError({ status: 400, retryable: false })),
    ]).toEqual(["google_refused", "google_refused", "model_refused"]);
  });

  it("leaves everything else retryable: a retryable model error, a plain error, a 401, nothing", async () => {
    expect([
      permanentReason(new LlmTransportError({ status: 529, retryable: true })),
      permanentReason(new Error("database down")),
      permanentReason(await googleRefusal(503)),
      permanentReason(await googleRefusal(401)),
      permanentReason(undefined),
    ]).toEqual([null, null, null, null, null]);
  });

  it("is the type workflows list as non-retryable", () => {
    expect(PERMANENT).toBe("PermanentFailure");
  });
});
