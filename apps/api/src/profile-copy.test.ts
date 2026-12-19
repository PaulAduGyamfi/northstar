import { createServer, type Server } from "node:http";
import { HeldBack } from "@northstar/llm";
import type { ProfileCopyDraft, ProfileCopyRequest, ProfileCopyResult } from "@northstar/profile";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { draftCopy, type ProfileCopyOutcome, profileCopyEndpoints } from "./profile-copy.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// "Draft it" on the Profile grade's text fixes (NS-558 slice 2), over a real http server with
// drafting faked. Invented evidence only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => trace.disable());

let server: Server | undefined;
let cookie: string;

async function start(draft?: (kind: string) => Promise<ProfileCopyOutcome>): Promise<void> {
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  const s = createServer();
  server = s;
  await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(s), webOrigin: WEB };
  s.on("request", createApi({ config, sessions, extra: profileCopyEndpoints(draft) }));
}

async function stop(): Promise<void> {
  const s = server;
  server = undefined;
  if (s) await new Promise<void>((done) => s.close(() => done()));
}

afterEach(async () => {
  exporter.reset();
  await stop();
});

const post = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server as Server, {
    method: "POST",
    path: "/profile/grade/draft",
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });
const drafting = (): Promise<Sent> =>
  send(server as Server, {
    method: "GET",
    path: "/profile/grade/drafting",
    headers: { cookie },
  });

const answering = (outcome: ProfileCopyOutcome | Error) => async () => {
  if (outcome instanceof Error) throw outcome;
  return outcome;
};

const DRAFTED: ProfileCopyOutcome = {
  kind: "drafted",
  text: "I wrote the on-call runbook for the payments team.",
  cites: 1,
};

describe("POST /profile/grade/draft (NS-558 slice 2)", () => {
  it("is not served while drafting is off, and says so", async () => {
    await start();
    const res = await post({ kind: "linkedin_about" });
    expect([res.status, JSON.parse((await drafting()).body)]).toEqual([404, { on: false }]);
  });

  it("answers the copy and how many of Paul's items it cites, and nothing else", async () => {
    await start(answering(DRAFTED));
    const res = await post({ kind: "github_readme" });
    expect([res.status, JSON.parse(res.body), JSON.parse((await drafting()).body)]).toEqual([
      200,
      { text: DRAFTED.kind === "drafted" ? DRAFTED.text : "", cites: 1 },
      { on: true },
    ]);
  });

  it("needs a session, and asks nothing without one", async () => {
    let asked = 0;
    await start(async () => {
      asked += 1;
      return DRAFTED;
    });
    expect([(await post({ kind: "linkedin_about" }, false)).status, asked]).toEqual([401, 0]);
  });

  it("refuses a kind it doesn't draft", async () => {
    await start(answering(DRAFTED));
    expect((await post({ kind: "linkedin_headline" })).status).toBe(400);
  });

  it("answers each outcome that shows nothing with a fixed code", async () => {
    const codes: [number, string][] = [];
    for (const kind of ["no_evidence", "not_drafted", "off"] as const) {
      await start(answering({ kind }));
      const res = await post({ kind: "linkedin_about" });
      codes.push([res.status, JSON.parse(res.body).error]);
      await stop();
    }
    expect(codes).toEqual([
      [409, "no_evidence"],
      [409, "not_drafted"],
      [503, "off"],
    ]);
  });

  it("says paused when the model call was held back, then drafts on the next press", async () => {
    let calls = 0;
    await start(async () => {
      calls += 1;
      if (calls === 1) throw new HeldBack("kill_switch", "agent:profile-copy-draft");
      return DRAFTED;
    });
    const held = await post({ kind: "linkedin_about" });
    // A thrown draft frees the one-at-a-time guard: the next press is answered, never "busy".
    const next = await post({ kind: "linkedin_about" });
    expect([held.status, JSON.parse(held.body).error, next.status]).toEqual([503, "paused", 200]);
  });

  it("keeps an unexpected error's class on its span, never its message", async () => {
    await start(answering(new TypeError("Paul's secret line")));
    const res = await post({ kind: "linkedin_about" });
    const attrs = exporter.getFinishedSpans().flatMap((s) => Object.entries(s.attributes));
    expect([res.status, JSON.parse(res.body).error]).toEqual([503, "unavailable"]);
    expect(attrs).toContainEqual(["northstar.profile_copy.error", "TypeError"]);
    expect(JSON.stringify(attrs)).not.toContain("secret");
  });

  it("drafts one at a time", async () => {
    let release: () => void = () => {};
    let reached: () => void = () => {};
    const inHandler = new Promise<void>((done) => {
      reached = done;
    });
    await start(
      () =>
        new Promise<ProfileCopyOutcome>((done) => {
          release = () => done(DRAFTED);
          reached();
        }),
    );
    const first = post({ kind: "linkedin_about" });
    // The second press arrives only once the first is inside the handler.
    await inHandler;
    const second = await post({ kind: "linkedin_about" });
    release();
    expect([second.status, JSON.parse(second.body).error, (await first).status]).toEqual([
      409,
      "busy",
      200,
    ]);
  });
});

// draftCopy over a faked route: the request it builds and the outcome it reduces to.
const DRAFT: ProfileCopyDraft = {
  sentences: [
    { text: "I wrote the runbook.", cites: [{ id: "a-1", quote: "the runbook" }] },
    { text: "I led the review.", cites: [{ id: "s-1", quote: "the review" }] },
    { text: "I wrote it again.", cites: [{ id: "a-1", quote: "the runbook" }] },
  ],
};

function deps(result: ProfileCopyResult) {
  const asked: ProfileCopyRequest[] = [];
  return {
    asked,
    evidence: async () => ({
      items: [{ id: "a-1", kind: "atom" as const, text: "Wrote the runbook." }],
      voiceGuide: "Short sentences.",
      avoid: ["synergy"],
      focus: "Backend engineer",
    }),
    draft: async (request: ProfileCopyRequest) => {
      asked.push(request);
      return result;
    },
  };
}

describe("draftCopy (NS-558 slice 2)", () => {
  it("asks for the kind with Paul's evidence, voice, avoided phrases and roles", async () => {
    const d = deps({ kind: "off" });
    await draftCopy(d, "github_readme");
    expect(d.asked).toEqual([
      {
        kind: "github_readme",
        focus: "Backend engineer",
        voiceGuide: "Short sentences.",
        avoid: ["synergy"],
        items: [{ id: "a-1", kind: "atom", text: "Wrote the runbook." }],
      },
    ]);
  });

  it("gives the copy as Paul pastes it and counts each cited item once", async () => {
    const record = {} as never;
    const outcome = await draftCopy(
      deps({ kind: "drafted", draft: DRAFT, evidence: ["a-1", "s-1"], record }),
      "linkedin_about",
    );
    expect(outcome).toEqual({
      kind: "drafted",
      text: "I wrote the runbook. I led the review. I wrote it again.",
      cites: 2,
    });
  });

  it("shows nothing of a draft that failed its check", async () => {
    const record = {} as never;
    const outcome = await draftCopy(
      deps({
        kind: "needs_human",
        reason: "provenance",
        failures: [{ sentence: 0, problem: "cites nothing" }],
        record,
      }),
      "linkedin_about",
    );
    expect(outcome).toEqual({ kind: "not_drafted" });
  });
});
