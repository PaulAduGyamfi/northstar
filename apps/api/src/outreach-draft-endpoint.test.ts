import { createServer, type Server } from "node:http";
import { HeldBack } from "@northstar/llm";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type OutreachPorts, outreachEndpoints } from "./outreach.js";
import type { DraftNoteOutcome } from "./outreach-draft.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Draft a note" over a real http server (NS-538 slice 4b-3), with drafting faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const TARGET = "33333333-3333-4333-8333-333333333333";
const REQUEST = "44444444-4444-4444-8444-444444444444";

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => trace.disable());

const base: OutreachPorts = {
  targets: async () => [],
  add: async () => ({ ok: true, id: TARGET }),
  optOut: async () => "not_found",
  forget: async () => false,
  note: async () => null,
};

let server: Server | undefined;
let cookie: string;

async function start(ports: OutreachPorts): Promise<void> {
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  const s = createServer();
  server = s;
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(s), webOrigin: WEB };
  s.on("request", createApi({ config, sessions, extra: outreachEndpoints(ports) }));
}

afterEach(async () => {
  exporter.reset();
  const s = server;
  server = undefined;
  if (s) await new Promise<void>((done) => s.close(() => done()));
});

const draft = (withCookie = true): Promise<Sent> =>
  send(server as Server, {
    method: "POST",
    path: "/outreach/draft",
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify({ targetId: TARGET }),
  });
const drafting = (): Promise<Sent> =>
  send(server as Server, { method: "GET", path: "/outreach/drafting", headers: { cookie } });

const answering = (outcome: DraftNoteOutcome | Error) => ({
  ...base,
  draftNote: async () => {
    if (outcome instanceof Error) throw outcome;
    return outcome;
  },
});

describe("POST /outreach/draft (NS-538 slice 4b-3)", () => {
  it("is not served while drafting is off, and says so", async () => {
    await start(base);
    const res = await draft();
    expect([res.status, JSON.parse((await drafting()).body)]).toEqual([404, { on: false }]);
  });

  it("files a note and answers its request id", async () => {
    await start(answering({ kind: "filed", requestId: REQUEST }));
    const res = await draft();
    expect([res.status, JSON.parse(res.body), JSON.parse((await drafting()).body)]).toEqual([
      200,
      { requestId: REQUEST },
      { on: true },
    ]);
  });

  it("needs a session", async () => {
    await start(answering({ kind: "filed", requestId: REQUEST }));
    expect((await draft(false)).status).toBe(401);
  });

  it("answers each outcome that files nothing with a fixed code", async () => {
    const codes: [number, string][] = [];
    for (const kind of [
      "not_found",
      "opted_out",
      "ended",
      "daily_limit",
      "already_waiting",
      "no_evidence",
      "not_drafted",
      "off",
    ] as const) {
      await start(answering({ kind }));
      const res = await draft();
      codes.push([res.status, JSON.parse(res.body).error]);
      const s = server as Server;
      server = undefined;
      await new Promise<void>((done) => s.close(() => done()));
    }
    expect(codes).toEqual([
      [404, "not_found"],
      [409, "opted_out"],
      [409, "ended"],
      [409, "daily_limit"],
      [409, "already_waiting"],
      [409, "no_evidence"],
      [409, "not_drafted"],
      [503, "off"],
    ]);
  });

  it("says paused when the model call was held back", async () => {
    await start(answering(new HeldBack("kill_switch", "agent:outreach-draft")));
    const res = await draft();
    expect([res.status, JSON.parse(res.body).error]).toEqual([503, "paused"]);
  });

  it("keeps an unexpected error's class on its span, never its message", async () => {
    await start(answering(new TypeError("dana.quill@initech.example")));
    const res = await draft();
    const attributes = JSON.stringify(exporter.getFinishedSpans().map((s) => s.attributes));
    expect([
      res.status,
      JSON.parse(res.body).error,
      attributes.includes('"northstar.outreach.draft_error":"TypeError"'),
      attributes.includes("initech"),
    ]).toEqual([503, "unavailable", true, false]);
  });

  it("answers busy to a second press while a draft is under way", async () => {
    let release = () => {};
    const held = new Promise<void>((done) => {
      release = done;
    });
    await start({
      ...base,
      draftNote: async () => {
        await held;
        return { kind: "filed", requestId: REQUEST };
      },
    });
    const first = draft();
    // Let the first press reach the port before the second.
    await new Promise((done) => setImmediate(done));
    const second = await draft();
    release();
    expect([second.status, JSON.parse(second.body).error, (await first).status]).toEqual([
      409,
      "busy",
      200,
    ]);
  });

  it("puts only the outcome code in its span, never the target", async () => {
    await start(answering({ kind: "filed", requestId: REQUEST }));
    await draft();
    const spans = exporter.getFinishedSpans();
    const span = spans.find((s) => s.attributes["northstar.outreach.draft"] !== undefined);
    const attributes = JSON.stringify(spans.map((s) => s.attributes));
    expect([span?.attributes["northstar.outreach.draft"], attributes.includes(TARGET)]).toEqual([
      "filed",
      false,
    ]);
  });
});
