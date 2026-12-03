import { type Db, dbWindowStore, schema } from "@northstar/db";
import { createTestDb } from "@northstar/db/testing";
import { CandidateId } from "@northstar/domain";
import { GoogleReadToken, type ReadAccess, type VerificationRequest } from "@northstar/gateways";
import { createStoredCatcher, type FullMessage, type PollGmail } from "@northstar/inbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createVerificationPort } from "./verification-port.js";

// The account steps' verification wait (NS-322) on the real stored catcher and window store
// (PGlite), with a fake grant and a fake Gmail. Synthetic tenant and mail only (the repo is
// public); a fake clock that sleeping moves, so no test waits.

const T0 = new Date("2026-11-25T12:00:00Z");
const CODE = "482913";
const REQUEST: VerificationRequest = {
  tenant: "Acme",
  ats: "Workday",
  purpose: "sign_up",
  senderDomains: ["myworkday.com"],
  linkHosts: [],
};
const AUTH =
  "mx.google.com; dkim=pass header.d=myworkday.com; dmarc=pass header.from=myworkday.com";

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let clock: Date;
let accessCalls: number;
let access: () => ReadAccess;
let tokensSeen: string[];
// The mail Gmail holds once the clock reaches each one's time.
let mail: FullMessage[];

function message(id: string, atMs: number): FullMessage {
  return {
    id,
    threadId: `t-${id}`,
    from: "Acme Careers <no-reply@example.com>",
    senderDomain: "myworkday.com",
    subject: "Verify your email",
    deliveredTo: "candidate@example.com",
    authenticationResults: AUTH,
    receivedAt: new Date(T0.getTime() + atMs),
    body: `Your verification code is ${CODE}.`,
  };
}

function port() {
  const gmail = (_c: CandidateId, token: GoogleReadToken): PollGmail => {
    tokensSeen.push(token.value());
    const arrived = () => mail.filter((m) => m.receivedAt.getTime() <= clock.getTime());
    return {
      listIds: async () => arrived().map((m) => ({ id: m.id, threadId: m.threadId })),
      getFull: async (id) => {
        const m = arrived().find((x) => x.id === id);
        if (!m) throw new Error("not found");
        return m;
      },
    };
  };
  return createVerificationPort({
    access: async () => {
      accessCalls++;
      return access();
    },
    catcher: (c) => createStoredCatcher({ store: dbWindowStore(db, c), now: () => clock }),
    readWindow: async (c, windowId) => {
      const s = await dbWindowStore(db, c).read(windowId);
      return s && !s.closed ? s.window : null;
    },
    gmail,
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
  mail = [];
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
    mail = [message("m-1", 9_000)];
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
    mail = [message("m-1", clock.getTime() - T0.getTime() + 60_000)];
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

  it("answers closed for a window that was closed meanwhile", async () => {
    mail = [message("m-1", 9_000)];
    const p = port();
    const opened = await p.open(candidateId, REQUEST);
    if (!opened.ok) throw new Error("not opened");
    await p.wait(candidateId, opened.windowId);
    expect(await p.wait(candidateId, opened.windowId)).toEqual({
      status: "closed",
      windowId: opened.windowId,
    });
  });
});
