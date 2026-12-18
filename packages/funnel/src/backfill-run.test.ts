import { createGmailClient, GmailAccess, GmailError } from "@northstar/inbox";
import { type CallGuard, HeldBack, LlmTransportError } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import { backfillStop, pausableGmail } from "./backfill-run.js";

// A guard with every switch at `on` and every breaker closed, recording what it was asked.
function openGuard(on: boolean) {
  const asked: string[] = [];
  const guard: CallGuard = {
    isOn: async (subsystem) => {
      asked.push(subsystem);
      return on;
    },
    acquire: async () => ({ allowed: true, probe: false }),
    report: async () => undefined,
  };
  return { guard, asked };
}

describe("pausableGmail (NS-510)", () => {
  it("holds a Gmail read back while Gmail reads are paused, and nothing is fetched", async () => {
    const { guard } = openGuard(false);
    const fetched: string[] = [];
    const gmail = createGmailClient({
      access: new GmailAccess("test-key"),
      fetch: async (url) => {
        fetched.push(String(url));
        return new Response("{}", { status: 200 });
      },
      sleep: async () => undefined,
      random: () => 0,
      guard: pausableGmail(guard),
    });
    const error = await gmail.listIds("in:anywhere").catch((e: unknown) => e);
    expect([error instanceof HeldBack, fetched.length]).toEqual([true, 0]);
  });

  it("asks only about Gmail reads, so the model's own switches are left to the guard", async () => {
    const { guard, asked } = openGuard(false);
    const decision = await pausableGmail(guard).acquire("anthropic");
    expect([decision.allowed, asked]).toEqual([true, []]);
  });
});

describe("backfillStop (NS-510)", () => {
  it("reads a held-back call as paused", () => {
    expect(backfillStop(new HeldBack("kill_switch", "google_reads"))).toBe("paused");
  });

  it("reads Google refusing the read as a connection to check, not Gmail being down", async () => {
    const { guard } = openGuard(true);
    const body = JSON.stringify({
      error: {
        code: 403,
        errors: [{ reason: "insufficientPermissions" }],
        status: "PERMISSION_DENIED",
      },
    });
    const gmail = createGmailClient({
      access: new GmailAccess("test-key"),
      fetch: async () => new Response(body, { status: 403 }),
      sleep: async () => undefined,
      random: () => 0,
      guard,
    });
    const error = await gmail.listIds("in:anywhere").catch((e: unknown) => e);
    expect(backfillStop(error)).toBe("access");
  });

  it("reads Gmail failing to answer as gmail", () => {
    expect(backfillStop(new GmailError("Gmail answered 503", 503))).toBe("gmail");
  });

  it("reads Claude failing to answer as claude", () => {
    expect(backfillStop(new LlmTransportError({ status: 529, retryable: true }))).toBe("claude");
  });

  it("reads anything else as failed", () => {
    expect(backfillStop(new Error("boom"))).toBe("failed");
  });
});
