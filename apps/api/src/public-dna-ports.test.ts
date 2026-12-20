import { readFileSync } from "node:fs";
import {
  type CallGuard,
  type CallRecord,
  HeldBack,
  type LlmGateway,
  type LlmOutcome,
  LlmTransportError,
  type MessagesClient,
} from "@northstar/llm";
import { careerDnaPreviewRoute, type PreviewExtract, type PreviewText } from "@northstar/profile";
import { describe, expect, it } from "vitest";
import type { PreviewParser } from "./preview-parse.js";
import {
  PREVIEW_CALL_START_MS,
  PREVIEW_DEPENDENCY,
  PREVIEW_ROUTE,
  previewBudget,
  previewGateway,
  publicDnaPorts,
} from "./public-dna-ports.js";

// The public preview's ports (NS-540, ADR-0086 items 4, 6 and 7) with a fake parser and gateway:
// no model, no database, no network. A synthetic resume only.

const RESUME = [
  "Alex Example",
  "Built a payments service in Go and Postgres for the checkout team.",
  "Led the migration of three services to Kubernetes on AWS.",
  "Wrote the on-call runbook and trained four new engineers.",
].join("\n");

const EXTRACT: PreviewExtract = {
  atoms: [
    {
      sourceQuote: "Built a payments service in Go and Postgres for the checkout team.",
      how: ["Go", "Postgres"],
    },
    {
      sourceQuote: "Led the migration of three services to Kubernetes on AWS.",
      how: ["Kubernetes", "AWS"],
    },
    { sourceQuote: "Wrote the on-call runbook and trained four new engineers.", how: [] },
  ],
};

const RECORD: CallRecord = {
  route: "career-dna-preview",
  promptId: "career-dna-preview",
  promptVersion: 2,
  modelRequested: "claude-sonnet-5-5",
  modelServed: "claude-sonnet-5-5",
  effort: "medium",
  inputTokens: 2000,
  outputTokens: 400,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  latencyMs: 1200,
  costUsd: 0.008,
  stopReason: "end_turn",
  refusalCategory: null,
  fallbackUsed: false,
};

const PDF = new TextEncoder().encode("%PDF-1.4 synthetic");

// A parser that answers this text, recording the bytes it was handed.
const parsed = (answer: PreviewText) => {
  const seen: Uint8Array[] = [];
  const parse: PreviewParser = async ({ bytes }) => {
    seen.push(bytes);
    return answer;
  };
  return { parse, seen };
};

// A gateway that answers one outcome, or throws one error.
const answering = (answer: LlmOutcome<PreviewExtract> | Error): LlmGateway => ({
  call: (async () => {
    if (answer instanceof Error) throw answer;
    return answer;
  }) as LlmGateway["call"],
});

const ports = (gateway: LlmGateway, answer: PreviewText = { ok: true, text: RESUME, pages: 1 }) =>
  publicDnaPorts({ paused: async () => false, parse: parsed(answer).parse, gateway });

describe("the public preview's ports (NS-540)", () => {
  it("shows the view built from quotes the resume holds, with the page count and the cost", async () => {
    const result = await ports(answering({ kind: "Ok", output: EXTRACT, record: RECORD })).preview({
      kind: "pdf",
      bytes: PDF,
    });
    expect([
      result.ok,
      result.ok && result.view.footer.length > 0,
      result.pages,
      result.costUsd,
    ]).toEqual([true, true, 1, 0.008]);
  });

  it("hands the parser an exact copy of the upload, never the caller's buffer", async () => {
    const { parse, seen } = parsed({ ok: false });
    const pooled = Buffer.from("xx%PDF-1.4 synthetic yy");
    const view = new Uint8Array(pooled.buffer, pooled.byteOffset + 2, 18);
    await publicDnaPorts({
      paused: async () => false,
      parse,
      gateway: answering(new Error("unused")),
    }).preview({
      kind: "pdf",
      bytes: view,
    });
    expect([
      seen[0] === view,
      seen[0]?.buffer.byteLength,
      Buffer.from(seen[0] ?? []).toString(),
    ]).toEqual([false, 18, "%PDF-1.4 synthetic"]);
  });

  it("answers unreadable when the parse refuses, without calling the model", async () => {
    let called = false;
    const gateway: LlmGateway = {
      call: (async () => {
        called = true;
        throw new Error("never");
      }) as LlmGateway["call"],
    };
    expect([
      await ports(gateway, { ok: false }).preview({ kind: "pdf", bytes: PDF }),
      called,
    ]).toEqual([{ ok: false, code: "unreadable" }, false]);
  });

  it("answers each model outcome with its fixed code", async () => {
    const outcomes: LlmOutcome<PreviewExtract>[] = [
      { kind: "Truncated", record: RECORD },
      { kind: "Refused", category: "cyber", record: RECORD },
      { kind: "InvalidOutput", reason: "schema", fields: [], record: RECORD },
      { kind: "Ok", output: { atoms: [] }, record: RECORD },
    ];
    const answers = [];
    for (const outcome of outcomes) {
      const r = await ports(answering(outcome)).preview({ kind: "docx", bytes: PDF });
      answers.push(r.ok ? "shown" : r.code);
    }
    expect(answers).toEqual(["too_long", "unreadable", "unreadable", "no_evidence"]);
  });

  it("answers off when the kill switch holds the call, paused at the route cap, and busy for a breaker or failure", async () => {
    const answers = await Promise.all(
      [
        new HeldBack("kill_switch", "agent:career-dna-preview"),
        new HeldBack("breaker", "anthropic-preview", new Date(0)),
        new HeldBack("budget", "route"),
        new LlmTransportError({ status: 529, retryable: true }),
      ].map(async (e) => {
        const r = await ports(answering(e)).preview({ kind: "pdf", bytes: PDF });
        return r.ok ? "shown" : r.code;
      }),
    );
    expect(answers).toEqual(["off", "busy", "paused", "busy"]);
  });
});

describe("the public preview's ports, beyond the happy paths (NS-540)", () => {
  it("lets an unexpected error through to the server's public 500, never calling it busy", async () => {
    const failure = new Error("synthetic database failure");
    const error = await ports(answering(failure))
      .preview({ kind: "pdf", bytes: PDF })
      .catch((e: unknown) => e);
    expect(error).toBe(failure);
  });

  it("carries the call's cost on a refusal too", async () => {
    const result = await ports(answering({ kind: "Truncated", record: RECORD })).preview({
      kind: "pdf",
      bytes: PDF,
    });
    expect([result.ok ? "shown" : result.code, result.pages, result.costUsd]).toEqual([
      "too_long",
      1,
      0.008,
    ]);
  });

  it("never starts a model call after its start window, so it can't outlive its request", async () => {
    let clock = 0;
    let called = false;
    const gateway: LlmGateway = {
      call: (async () => {
        called = true;
        throw new Error("never");
      }) as LlmGateway["call"],
    };
    const slowParse: PreviewParser = async () => {
      clock += PREVIEW_CALL_START_MS + 1;
      return { ok: true, text: RESUME, pages: 1 };
    };
    const result = await publicDnaPorts({
      paused: async () => false,
      parse: slowParse,
      gateway,
      now: () => clock,
    }).preview({ kind: "pdf", bytes: PDF });
    expect([result.ok ? "shown" : result.code, called]).toEqual(["busy", false]);
  });
});

describe("the preview's own gateway (NS-540)", () => {
  // A client that must never be reached once the cap holds the call.
  const unreachable: MessagesClient & { calls: number } = {
    calls: 0,
    async create() {
      unreachable.calls += 1;
      throw new Error("the model must not be called");
    },
  };

  // A guard that lets everything through and records which breaker it was asked about.
  const asked: string[] = [];
  const guard: CallGuard = {
    isOn: async () => true,
    acquire: async (dependency) => {
      asked.push(dependency);
      return { allowed: true, probe: false };
    },
    report: async () => undefined,
  };

  it("has a budget of its route cap alone, never a daily or monthly cap", () => {
    expect(previewBudget(5)).toEqual({
      dailyUsd: null,
      monthlyUsd: null,
      routeDailyUsd: { "career-dna-preview": 5 },
    });
  });

  it("refuses a call once the route's spend today reaches its cap, before the breaker or the model", async () => {
    asked.length = 0;
    const gateway = previewGateway({
      client: unreachable,
      now: () => 0,
      guard,
      capUsd: 5,
      meter: {
        // Paul's own sums are never asked: this would hold the call if they were.
        spent: async () => ({ todayUsd: 1_000, monthUsd: 1_000 }),
        record: async () => undefined,
        routeSpentToday: async (route) => (route === PREVIEW_ROUTE ? 5 : 0),
      },
    });
    const result = await publicDnaPorts({
      paused: async () => false,
      parse: parsed({ ok: true, text: RESUME, pages: 1 }).parse,
      gateway,
    }).preview({ kind: "pdf", bytes: PDF });
    expect([result.ok ? "shown" : result.code, unreachable.calls, asked]).toEqual([
      "paused",
      0,
      [],
    ]);
  });

  it("asks its own breaker, never the anthropic one, under its cap", async () => {
    asked.length = 0;
    const gateway = previewGateway({
      client: unreachable,
      now: () => 0,
      guard,
      capUsd: 5,
      meter: {
        spent: async () => ({ todayUsd: 1_000, monthUsd: 1_000 }),
        record: async () => undefined,
        routeSpentToday: async () => 0,
      },
    });
    await gateway.call(careerDnaPreviewRoute(), { text: RESUME }).catch(() => undefined);
    expect([asked, PREVIEW_DEPENDENCY]).toEqual([["anthropic-preview"], "anthropic-preview"]);
  });
});

describe("the preview's ports file", () => {
  it("imports nothing that reads Paul's data: only the gateway, the reader, the parser and the endpoint", () => {
    const source = readFileSync(new URL("./public-dna-ports.ts", import.meta.url), "utf8");
    const imports = [...source.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    expect(imports).toEqual([
      "@northstar/llm",
      "@northstar/profile",
      "./preview-parse.js",
      "./public-dna.js",
    ]);
  });
});
