import { LlmTransportError } from "@northstar/llm";
import { FetchRefused } from "@northstar/sources";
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

  it("names a fetch refusal every try gets, never one a later lookup may clear (NS-357 slice 2)", () => {
    expect([
      permanentReason(new FetchRefused("the page is larger than 2 MB", "too_large")),
      permanentReason(new FetchRefused("more than 5 redirects", "too_many_redirects")),
      permanentReason(new FetchRefused("boards-api.example.com can't be found", "not_found")),
      permanentReason(
        new FetchRefused("x resolves to a private or local address", "private_address"),
      ),
    ]).toEqual(["fetch_refused", "fetch_refused", null, null]);
  });

  it("is the type workflows list as non-retryable", () => {
    expect(PERMANENT).toBe("PermanentFailure");
  });
});
