import { createServer, request, type Server } from "node:http";
import { buildPreviewView, PUBLIC_CARD_HEADERS } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import {
  clientBucket,
  PREVIEW_MAX_BODY_BYTES,
  PREVIEW_MAX_FILE_BYTES,
  PREVIEWS_PER_UTC_DAY,
  type PreviewMeta,
  type PreviewRefusal,
  type PublicDnaPorts,
  previewAdmission,
  publicDnaEndpoints,
} from "./public-dna.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The public Career DNA preview (NS-540, ADR-0086 items 2, 3, 5 and 7) over a real node:http
// server on loopback, with fake ports. Synthetic data only.

const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const PATH = "/try/career-dna";

const VIEW = buildPreviewView({
  archetypeLabel: "The Builder",
  dimensions: [{ key: "engineering", band: "high" }],
});

const b64 = (text: string) => Buffer.from(text, "latin1").toString("base64");
const PDF = b64("%PDF-1.4 synthetic test file");
const DOCX = b64("PK\u0003\u0004synthetic test file");

let server: Server;
let paused: boolean;
let answer: ({ ok: true; view: NonNullable<typeof VIEW> } | { ok: false; code: PreviewRefusal }) &
  PreviewMeta;
let seen: { kind: string; text: string }[];
let clock: number;
let throwing: boolean;
// When set, the preview never answers, like a hung worker or model call.
let hanging: boolean;

beforeEach(async () => {
  paused = false;
  throwing = false;
  hanging = false;
  answer = { ok: true, view: VIEW as NonNullable<typeof VIEW> };
  seen = [];
  clock = Date.UTC(2026, 11, 19, 12, 0, 0);
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  const sessions = createSessions(() => 0);
  const extra = publicDnaEndpoints(
    ports(),
    previewAdmission(() => clock),
  );
  // Short deadlines, so a test can see a stalled or hung request free its place.
  const publicPostDeadlines = { bodyMs: 200, totalMs: 400 };
  server.on("request", createApi({ config, sessions, extra, publicPostDeadlines }));
});

// Fake ports over this test's `paused`, `answer`, `throwing` and `seen`.
const ports = (): PublicDnaPorts => ({
  paused: async () => paused,
  preview: async ({ kind, bytes }) => {
    seen.push({ kind, text: Buffer.from(bytes).toString("latin1") });
    if (throwing) throw new Error("synthetic failure");
    if (hanging) return new Promise(() => {});
    return answer;
  },
});

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
  exporter.reset();
});

const post = (
  body: unknown,
  headers: Record<string, string> = { "content-type": "application/json" },
) =>
  send(server, {
    method: "POST",
    path: PATH,
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const upload = (over: Record<string, unknown> = {}) =>
  post({ fileName: "resume.pdf", contentBase64: PDF, consent: true, ...over });

// The public headers a response carries, by name.
const publicHeaders = (r: Sent) =>
  Object.fromEntries(Object.keys(PUBLIC_CARD_HEADERS).map((h) => [h, r.headers[h]]));

// A request that sends its headers and part of a body, then stops; resolves when the server cuts
// the connection.
const stalled = (body: string, length: number) =>
  new Promise<void>((done) => {
    const port = portOf(server);
    const req = request({
      host: "127.0.0.1",
      port,
      method: "POST",
      path: PATH,
      headers: {
        host: `127.0.0.1:${port}`,
        "content-type": "application/json",
        "content-length": String(length),
      },
    });
    req.on("error", () => done());
    req.on("response", (res) => {
      res.resume();
      res.on("close", () => done());
    });
    req.write(body);
  });

const answered = (r: Sent) => ({ status: r.status, body: JSON.parse(r.body) as unknown });

describe("the public preview endpoint (NS-540)", () => {
  it("shows the view for a consented PDF, with the public headers and no cookie", async () => {
    const r = await upload();
    expect({
      ...answered(r),
      type: r.headers["content-type"],
      cookie: r.headers["set-cookie"],
      headers: publicHeaders(r),
      seen,
    }).toEqual({
      status: 200,
      body: { view: VIEW },
      type: "application/json; charset=utf-8",
      cookie: undefined,
      headers: PUBLIC_CARD_HEADERS,
      seen: [{ kind: "pdf", text: "%PDF-1.4 synthetic test file" }],
    });
  });

  it("passes a DOCX to the preview as a DOCX", async () => {
    await upload({ fileName: "resume.docx", contentBase64: DOCX });
    expect(seen.map((s) => s.kind)).toEqual(["docx"]);
  });

  it("needs no session cookie and no matching Origin", async () => {
    const r = await upload();
    const other = await post(
      { fileName: "resume.pdf", contentBase64: PDF, consent: true },
      { "content-type": "application/json", origin: "https://elsewhere.example.com" },
    );
    expect([r.status, other.status]).toEqual([200, 200]);
  });

  it("refuses an upload without consent and never reads the file", async () => {
    const r = await upload({ consent: false });
    expect([answered(r), seen]).toEqual([{ status: 400, body: { error: "no_consent" } }, []]);
  });

  it("refuses a text file, a renamed file, an empty file and bad base64 alike, unread", async () => {
    const bad = [
      { fileName: "resume.txt", contentBase64: b64("plain text resume") },
      { fileName: "resume.pdf", contentBase64: DOCX },
      { fileName: "resume.docx", contentBase64: PDF },
      { contentBase64: "" },
      { contentBase64: "not base64!" },
      { fileName: "noextension" },
    ];
    const answers = [];
    for (const over of bad) {
      // A new hour each time, so the per-client limit never answers first.
      clock += 3_600_000;
      answers.push(answered(await upload(over)));
    }
    expect([answers, seen]).toEqual([
      Array(6).fill({ status: 400, body: { error: "bad_file" } }),
      [],
    ]);
  });

  it("refuses a file over 2 MiB as a bad file", async () => {
    // One byte over: its base64 still fits the schema, so only the handler's size check refuses it.
    const big = Buffer.alloc(PREVIEW_MAX_FILE_BYTES + 1, 0x20);
    big.write("%PDF-1.4", 0, "latin1");
    const r = await upload({ contentBase64: big.toString("base64") });
    expect([answered(r), seen]).toEqual([{ status: 400, body: { error: "bad_file" } }, []]);
  });

  it("answers 404 while the kill switch pauses it, before any other check", async () => {
    paused = true;
    const good = await upload();
    const noConsent = await upload({ consent: false });
    const badFile = await upload({ fileName: "resume.txt" });
    expect([[good, noConsent, badFile].map(answered), seen]).toEqual([
      Array(3).fill({ status: 404, body: { error: "not_found" } }),
      [],
    ]);
  });

  it("answers each of the preview's refusals with its fixed code", async () => {
    const codes: PreviewRefusal[] = [
      "unreadable",
      "no_evidence",
      "too_long",
      "busy",
      "paused",
      "off",
    ];
    const answers = [];
    for (const code of codes) {
      answer = { ok: false, code };
      // A new hour each time, so the per-client limit never answers first.
      clock += 3_600_000;
      answers.push(answered(await upload()));
    }
    expect(answers).toEqual([
      { status: 422, body: { error: "unreadable" } },
      { status: 422, body: { error: "unreadable" } },
      { status: 422, body: { error: "too_long" } },
      { status: 429, body: { error: "busy" } },
      { status: 503, body: { error: "paused" } },
      { status: 404, body: { error: "not_found" } },
    ]);
  });

  it("refuses a fourth upload in an hour from one address with 429 and closes the connection", async () => {
    for (let i = 0; i < 3; i++) await upload();
    const fourth = await upload();
    expect({
      ...answered(fourth),
      connection: fourth.headers.connection,
      headers: publicHeaders(fourth),
      previews: seen.length,
    }).toEqual({
      status: 429,
      body: { error: "busy" },
      connection: "close",
      headers: PUBLIC_CARD_HEADERS,
      previews: 3,
    });
  });

  it("takes the same address again in the next hour", async () => {
    for (let i = 0; i < 3; i++) await upload();
    clock += 3_600_000;
    expect((await upload()).status).toBe(200);
  });

  it("refuses a body that isn't JSON with the public headers", async () => {
    const wrongType = await post("x", { "content-type": "text/plain" });
    const malformed = await post("{not json");
    const extraField = await upload({ email: "someone@example.com" });
    expect([wrongType, malformed, extraField].map((r) => [answered(r), publicHeaders(r)])).toEqual([
      [{ status: 415, body: { error: "bad_file" } }, PUBLIC_CARD_HEADERS],
      [{ status: 400, body: { error: "bad_file" } }, PUBLIC_CARD_HEADERS],
      [{ status: 400, body: { error: "bad_file" } }, PUBLIC_CARD_HEADERS],
    ]);
  });

  it("closes the connection after refusing a body that isn't JSON", async () => {
    const r = await post("x", { "content-type": "text/plain" });
    expect(r.headers.connection).toBe("close");
  });

  it("answers another method on its path with the public headers", async () => {
    const r = await send(server, { method: "GET", path: PATH });
    expect([answered(r), publicHeaders(r), r.headers["set-cookie"]]).toEqual([
      { status: 405, body: { error: "method_not_allowed" } },
      PUBLIC_CARD_HEADERS,
      undefined,
    ]);
  });

  it("refuses a body over its limit with 413 and closes the connection", async () => {
    const r = await post("x".repeat(PREVIEW_MAX_BODY_BYTES + 1));
    expect([answered(r), r.headers.connection, publicHeaders(r)]).toEqual([
      { status: 413, body: { error: "bad_file" } },
      "close",
      PUBLIC_CARD_HEADERS,
    ]);
  });

  it("answers a failure as the public 500 and frees its place", async () => {
    throwing = true;
    const failed = await upload();
    await upload();
    throwing = false;
    // Only 2 fit at once: had either failure kept its place, this third would be refused.
    const next = await upload();
    expect([answered(failed), publicHeaders(failed), next.status]).toEqual([
      { status: 500, body: { error: "internal" } },
      PUBLIC_CARD_HEADERS,
      200,
    ]);
  });

  it("cuts off two stalled uploads at the body deadline and frees both places", async () => {
    await Promise.all([stalled("{", 1000), stalled("{", 1000)]);
    expect((await upload()).status).toBe(200);
  });

  it("cuts off two hung previews at the overall deadline and frees both places", async () => {
    hanging = true;
    const body = JSON.stringify({ fileName: "resume.pdf", contentBase64: PDF, consent: true });
    await Promise.all([stalled(body, body.length), stalled(body, body.length)]);
    hanging = false;
    expect((await upload()).status).toBe(200);
  });

  it("answers a misdirected request on its path with the public headers", async () => {
    const r = await post(
      { fileName: "resume.pdf", contentBase64: PDF, consent: true },
      { "content-type": "application/json", host: "elsewhere.example.com" },
    );
    expect([answered(r), publicHeaders(r)]).toEqual([
      { status: 421, body: { error: "misdirected" } },
      PUBLIC_CARD_HEADERS,
    ]);
  });

  it("puts only the route and an outcome code on the span, never the file's name or text", async () => {
    await upload({ fileName: "jane-doe-resume.pdf" });
    const attributes = exporter.getFinishedSpans().flatMap((s) => Object.entries(s.attributes));
    const text = JSON.stringify(attributes);
    expect([
      attributes.find(([k]) => k === "http.route")?.[1],
      attributes.find(([k]) => k === "northstar.preview.outcome")?.[1],
      text.includes("jane-doe"),
      text.includes("synthetic test file"),
      text.includes("127.0.0.1"),
    ]).toEqual([PATH, "shown", false, false, false]);
  });
  it("adds the page count and the cost to the span when the preview gives them", async () => {
    answer = { ok: false, code: "too_long", pages: 3, costUsd: 0.02 };
    await upload();
    const attributes = Object.fromEntries(
      exporter.getFinishedSpans().flatMap((s) => Object.entries(s.attributes)),
    );
    expect([
      attributes["northstar.preview.pages"],
      attributes["northstar.preview.cost_usd"],
      attributes["northstar.preview.outcome"],
    ]).toEqual([3, 0.02, "too_long"]);
  });
});

describe("the preview's admission limits (ADR-0086 item 5)", () => {
  it("admits two at once and refuses a third until one is released", () => {
    const admit = previewAdmission(() => 0);
    const a = admit("192.0.2.1");
    const b = admit("192.0.2.2");
    const refused = admit("192.0.2.3");
    a?.();
    const after = admit("192.0.2.3");
    expect([a !== null, b !== null, refused, after !== null]).toEqual([true, true, null, true]);
  });

  it("frees one place however many times a release runs", () => {
    const admit = previewAdmission(() => 0);
    const a = admit("192.0.2.1");
    a?.();
    a?.();
    admit("192.0.2.2");
    admit("192.0.2.3");
    expect(admit("192.0.2.4")).toBe(null);
  });

  it("refuses the 201st report of a UTC day and takes one the next day", () => {
    let t = Date.UTC(2026, 11, 19, 0, 0, 0);
    const admit = previewAdmission(() => t);
    let admitted = 0;
    // 200 different addresses, so no single client's limit answers first.
    for (let i = 0; i < PREVIEWS_PER_UTC_DAY; i++) {
      const release = admit(`198.51.100.${i}`);
      if (release !== null) admitted += 1;
      release?.();
    }
    const refused = admit("203.0.113.9");
    t = Date.UTC(2026, 11, 20, 0, 0, 1);
    const tomorrow = admit("203.0.113.9");
    expect([admitted, refused, tomorrow !== null]).toEqual([PREVIEWS_PER_UTC_DAY, null, true]);
  });

  it("counts every IPv6 address in one /64 as one client", () => {
    const admit = previewAdmission(() => 0);
    const answers = [
      "2001:db8:1:2::1",
      "2001:db8:1:2::2",
      "2001:db8:1:2:aaaa::3",
      "2001:db8:1:2::4",
    ].map((a) => {
      const release = admit(a);
      release?.();
      return release !== null;
    });
    expect(answers).toEqual([true, true, true, false]);
  });
});

describe("the client bucket", () => {
  it("is an IPv4 address itself, mapped or not", () => {
    expect([clientBucket("192.0.2.7"), clientBucket("::ffff:192.0.2.7")]).toEqual([
      "192.0.2.7",
      "192.0.2.7",
    ]);
  });

  it("is an IPv6 address's first 64 bits, written out in full", () => {
    expect([clientBucket("2001:db8::1"), clientBucket("2001:DB8:0:0:ffff::1%eth0")]).toEqual([
      "2001:0db8:0000:0000",
      "2001:0db8:0000:0000",
    ]);
  });

  it("is one shared bucket for anything that isn't an address", () => {
    expect([clientBucket(""), clientBucket("not-an-address")]).toEqual(["unknown", "unknown"]);
  });
});
