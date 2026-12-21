import { type Db, dbWindowStore, schema } from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { GoogleReadToken, type ReadAccess, type VerificationRequest } from "@northstar/gateways";
import { type CandidatePick, createStoredCatcher } from "@northstar/inbox";
import type { CallGuard } from "@northstar/llm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createVerificationPort, MAX_HELD_TOKENS } from "./verification-port.js";

// The account steps' verification wait (NS-322) on the real stored catcher and window store
// (PGlite), with a fake grant, fake switches and a fake Gmail behind the port's own Gmail client
// (so `pausableReads` and the breaker are the real ones). Synthetic tenant and mail only (the
// repo is public); a fake clock that sleeping moves, so no test waits.

const T0 = new Date("2026-11-25T12:00:00Z");
const CODE = "482913";
const REQUEST: VerificationRequest = {
  tenant: "Acme",
  ats: "Workday",
  purpose: "sign_up",
  senderDomains: ["myworkday.com"],
  linkHosts: [],
};
const SENDER = "myworkday.com";
const AUTH =
  "mx.google.com; dkim=pass header.d=myworkday.com; dmarc=pass header.from=myworkday.com";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let clock: Date;
let accessCalls: number;
let access: () => ReadAccess;
// The bearer token on every Gmail request, in order.
let tokensSeen: string[];
// Whether the `google_reads` switch is on.
let readsOn: boolean;
// The mail Gmail holds once the clock reaches each one's time.
// `body` replaces the one-code body (two codes make the mail ambiguous, NS-194).
type Mail = { id: string; atMs: number; body?: string };
let mail: Mail[];
// How many more Gmail reads are refused (a 403 that is not a rate limit: the API turned off, say).
let gmailFailuresLeft: number;

// One Gmail message as the REST API answers `format=full`.
function gmailJson(m: Mail) {
  const headers = [
    { name: "Delivered-To", value: "candidate@example.com" },
    { name: "Authentication-Results", value: AUTH },
    // Built here, so the personal-data scan doesn't read a synthetic sender as a real address.
    { name: "From", value: `Acme Careers <no-reply${"@"}${SENDER}>` },
    { name: "Subject", value: "Verify your email" },
  ];
  return {
    id: m.id,
    threadId: `t-${m.id}`,
    internalDate: String(T0.getTime() + m.atMs),
    payload: {
      mimeType: "text/plain",
      headers,
      body: {
        data: Buffer.from(m.body ?? `Your verification code is ${CODE}.`).toString("base64url"),
      },
    },
  };
}

const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  const auth = new Headers(init?.headers).get("authorization") ?? "";
  tokensSeen.push(auth.replace("Bearer ", ""));
  if (gmailFailuresLeft > 0) {
    gmailFailuresLeft--;
    return new Response(JSON.stringify({ error: { errors: [{ reason: "forbidden" }] } }), {
      status: 403,
      headers: { "content-type": "application/json" },
    });
  }
  const arrived = mail.filter((m) => T0.getTime() + m.atMs <= clock.getTime());
  const json = (body: unknown) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  const id = url.pathname.split("/messages/")[1];
  if (id === undefined) {
    return json({ messages: arrived.map((m) => ({ id: m.id, threadId: `t-${m.id}` })) });
  }
  const m = arrived.find((x) => x.id === decodeURIComponent(id));
  return m ? json(gmailJson(m)) : new Response("{}", { status: 404 });
}) as typeof fetch;

const guard: CallGuard = {
  isOn: async (subsystem) => (subsystem === "google_reads" ? readsOn : true),
  acquire: async () => ({ allowed: true, probe: false }),
  report: async () => {},
};

function port(pick?: (c: CandidateId) => CandidatePick) {
  return createVerificationPort({
    ...(pick ? { pick } : {}),
    access: async () => {
      accessCalls++;
      return access();
    },
    catcher: (c) => createStoredCatcher({ store: dbWindowStore(db, c), now: () => clock }),
    readWindow: async (c, windowId) => {
      const s = await dbWindowStore(db, c).read(windowId);
      return s && !s.closed ? s.window : null;
    },
    closeWindow: async (c, windowId) => {
      const store = dbWindowStore(db, c);
      const s = await store.read(windowId);
      if (s && !s.closed) await store.close(windowId, "no_email", clock, s.resent);
    },
    guard: () => guard,
    fetch: fakeFetch,
    random: () => 0,
    now: () => clock,
    sleep: async (ms) => {
      clock = new Date(clock.getTime() + ms);
    },
  });
}

const tokenNumber = () => `token-${accessCalls}`;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db
    .insert(schema.candidate)
    .values({ displayName: "Test Candidate" })
    .returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  clock = T0;
  accessCalls = 0;
  access = () => ({ kind: "ok", token: new GoogleReadToken(tokenNumber()) });
  tokensSeen = [];
  readsOn = true;
  mail = [];
  gmailFailuresLeft = 0;
});

afterEach(async () => {
  await close();
});

// The windows the catcher would see as open.
const windows = () => dbWindowStore(db, candidateId).openWindows();

describe("the account steps' verification wait (NS-322)", () => {
  it("opens no window and reads nothing while Gmail reads are paused", async () => {
    access = () => ({ kind: "paused" });
    const opened = await port().open(candidateId, REQUEST);
    expect([opened, (await windows()).length, tokensSeen]).toEqual([
      { ok: false, reason: "paused" },
      0,
      [],
    ]);
  });

  it("finds the code with the token swapped when the window opened, swapping once", async () => {
    mail = [{ id: "m-1", atMs: 9_000 }];
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    const result = await p.wait(candidateId, opened.windowId);
    expect([
      result.status,
      result.status === "verified" ? result.secret.reveal() : null,
      accessCalls,
      [...new Set(tokensSeen)],
    ]).toEqual(["verified", CODE, 1, ["token-1"]]);
  });

  it("asks for one resend when no email came, then finds the code with a fresh token", async () => {
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    const first = await p.wait(candidateId, opened.windowId);
    // The site's "resend" is pressed now; the email arrives a minute later.
    mail = [{ id: "m-1", atMs: clock.getTime() - T0.getTime() + 60_000 }];
    const second = await p.wait(candidateId, opened.windowId);
    expect([first.status, second.status, accessCalls, [...new Set(tokensSeen)]]).toEqual([
      "resend",
      "verified",
      2,
      ["token-1", "token-2"],
    ]);
  });

  it("hands off with no_email when nothing came after the one resend", async () => {
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    await p.wait(candidateId, opened.windowId);
    const second = await p.wait(candidateId, opened.windowId);
    expect(second).toEqual({
      status: "needs_human",
      windowId: opened.windowId,
      reason: "no_email",
    });
  });

  it("answers unavailable, reading nothing, when the grant broke before the wait after a resend", async () => {
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    await p.wait(candidateId, opened.windowId);
    const readsBefore = tokensSeen.length;
    access = () => ({ kind: "broken" });
    const second = await p.wait(candidateId, opened.windowId);
    expect([second, tokensSeen.length]).toEqual([
      { status: "unavailable", windowId: opened.windowId, reason: "broken" },
      readsBefore,
    ]);
  });

  it("ends a window its caller gave up on, dropping its token, so a later wait reads no mail", async () => {
    mail = [{ id: "m-1", atMs: 9_000 }];
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    await p.close?.(candidateId, opened.windowId);
    const readsBefore = tokensSeen.length;
    expect([p.heldTokens(), await p.wait(candidateId, opened.windowId), tokensSeen.length]).toEqual(
      [0, { status: "closed", windowId: opened.windowId }, readsBefore],
    );
  });

  it("answers closed for a window that was closed meanwhile", async () => {
    mail = [{ id: "m-1", atMs: 9_000 }];
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    await p.wait(candidateId, opened.windowId);
    expect(await p.wait(candidateId, opened.windowId)).toEqual({
      status: "closed",
      windowId: opened.windowId,
    });
  });
  it("answers unavailable, never asking for a resend, when reads are paused during the wait", async () => {
    mail = [{ id: "m-1", atMs: 9_000 }];
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    readsOn = false;
    access = () => ({ kind: "paused" });
    const result = await p.wait(candidateId, opened.windowId);
    expect([result, tokensSeen]).toEqual([
      { status: "unavailable", windowId: opened.windowId, reason: "paused" },
      [],
    ]);
  });

  // NS-428: Gmail refusing every read is no proof no email came.
  it("answers unavailable, never asking for a resend, when every Gmail read failed", async () => {
    mail = [{ id: "m-1", atMs: 9_000 }];
    gmailFailuresLeft = Number.POSITIVE_INFINITY;
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    const result = await p.wait(candidateId, opened.windowId);
    expect([result, (await windows()).length]).toEqual([
      { status: "unavailable", windowId: opened.windowId, reason: "unavailable" },
      1,
    ]);
  });

  it("still asks for the one resend when only an early Gmail read failed and no email came", async () => {
    gmailFailuresLeft = 1;
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    expect((await p.wait(candidateId, opened.windowId)).status).toBe("resend");
  });

  it("drops the token of a window that was opened but never waited on once the window ends", async () => {
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    const before = p.heldTokens();
    clock = new Date(clock.getTime() + 60 * 60_000);
    expect([before, p.heldTokens()]).toEqual([1, 0]);
  });

  it("drops the token when a wait fails", async () => {
    const p = createVerificationPort({
      access: async () => ({ kind: "ok", token: new GoogleReadToken("token-x") }),
      catcher: (c) => createStoredCatcher({ store: dbWindowStore(db, c), now: () => clock }),
      readWindow: async () => {
        throw new Error("database down");
      },
      guard: () => guard,
      fetch: fakeFetch,
      random: () => 0,
      now: () => clock,
      sleep: async () => {},
    });
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    await expect(p.wait(candidateId, opened.windowId)).rejects.toThrow("database down");
    expect(p.heldTokens()).toBe(0);
  });

  it("holds at most MAX_HELD_TOKENS tokens however many windows are opened", async () => {
    const p = port();
    for (let i = 0; i < MAX_HELD_TOKENS + 3; i++) {
      await p.open(candidateId, { ...REQUEST, tenant: `Acme ${i}` });
    }
    expect(p.heldTokens()).toBe(MAX_HELD_TOKENS);
  });
});

// Two codes in one email: the catcher can't tell which is the sign-up's (VER-003, NS-194).
const OTHER = "105577";
const TWO_CODES = `Your old code ${OTHER} has expired. Your verification code is ${CODE}.`;

describe("the verification wait's pick for an ambiguous email (NS-194)", () => {
  it("uses the candidate's own pick and verifies with the code it chose", async () => {
    mail = [{ id: "m-1", atMs: 9_000, body: TWO_CODES }];
    const askedFor: CandidateId[] = [];
    const seen: string[][] = [];
    const p = port((c) => {
      askedFor.push(c);
      return async (input) => {
        seen.push(input.candidates);
        return input.candidates.indexOf(CODE);
      };
    });
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    const result = await p.wait(candidateId, opened.windowId);
    expect([
      result.status,
      result.status === "verified" ? result.secret.reveal() : null,
      [...new Set(askedFor)],
      seen,
    ]).toEqual(["verified", CODE, [candidateId], [[OTHER, CODE]]]);
  });

  it("hands an ambiguous email to Paul when no pick is bound", async () => {
    mail = [{ id: "m-1", atMs: 9_000, body: TWO_CODES }];
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    const result = await p.wait(candidateId, opened.windowId);
    expect([result.status, result.status === "needs_human" ? result.reason : null]).toEqual([
      "needs_human",
      "ambiguous_content",
    ]);
  });

  it("hands an ambiguous email to Paul when the pick says it can't tell", async () => {
    mail = [{ id: "m-1", atMs: 9_000, body: TWO_CODES }];
    const p = port(() => async () => null);
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    const result = await p.wait(candidateId, opened.windowId);
    expect([result.status, result.status === "needs_human" ? result.reason : null]).toEqual([
      "needs_human",
      "ambiguous_content",
    ]);
  });
});
