import { createServer, type Server } from "node:http";
import type {
  FinishAccountRefusal,
  HandoffOutcome,
  HandoffView,
  MissingFields,
  RetryHandoffRefusal,
} from "@northstar/db";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { type HandoffPorts, handoffEndpoints, handoffSubmittedKey } from "./handoffs.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The "Needs your hands" endpoints over a real http server, with the database faked the way
// packages/db behaves: an outcome is stored once, and a move under a used key replays.
// Synthetic ids and example links only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const T = new Date("2026-11-25T12:00:00Z");
const HANDOFF = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const APPLICATION = "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e";

const OPEN: HandoffView = {
  handoffId: HANDOFF,
  submissionId: "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a",
  applicationId: APPLICATION,
  ats: "greenhouse",
  reason: "captcha",
  applyUrl: "https://boards.greenhouse.io/example/jobs/123",
  stage: "form",
  pressed: true,
  createdAt: T,
};

let extensionReady = false;
// NS-602: the one-click switch as the port reads it; a throw stands for a failed read.
let oneClick: boolean | "fails" = false;
let server: Server;
let cookie: string;
let stored: Map<string, HandoffOutcome>;
let moves: string[];
// Applications whose one-click arm the handoff's closing ended (NS-522).
let disarmed: string[];
let movedKeys: Set<string>;
let moveFails: boolean;
let open: HandoffView[];
let leftNeedsHuman: boolean;
let missingFields: Map<string, MissingFields>;
let missingFails: boolean;
let listFails: boolean;
let finished: string[];
let finishRefusal: FinishAccountRefusal | null;
let retried: string[];
let woken: string[];
let wakeWorks: boolean;
let retryRefusal: RetryHandoffRefusal | null;

beforeEach(async () => {
  stored = new Map();
  moves = [];
  disarmed = [];
  movedKeys = new Set();
  moveFails = false;
  open = [OPEN];
  leftNeedsHuman = false;
  missingFields = new Map();
  missingFails = false;
  listFails = false;
  finished = [];
  finishRefusal = null;
  retried = [];
  woken = [];
  wakeWorks = true;
  retryRefusal = null;
  extensionReady = false;
  oneClick = false;
  const ports: HandoffPorts = {
    oneClickOn: async () => {
      if (oneClick === "fails") throw new Error("database down");
      return oneClick;
    },
    // Read when the list is served, so a test can turn it on after setup.
    get extensionReady() {
      return extensionReady;
    },
    listOpen: async () => {
      if (listFails) throw new Error("database down");
      return open;
    },
    missing: async () => {
      if (missingFails) throw new Error("read failed");
      return missingFields;
    },
    resolve: async (handoffId, outcome) => {
      if (handoffId !== HANDOFF) return { ok: false, error: { kind: "NotFound" } };
      if (leftNeedsHuman && outcome === "submitted" && !stored.has(handoffId)) {
        return { ok: false, error: { kind: "NotNeedsHuman" } };
      }
      const before = stored.get(handoffId);
      if (before) {
        return {
          ok: true,
          value: { applicationId: APPLICATION, outcome: before, replayed: true },
        };
      }
      stored.set(handoffId, outcome);
      return { ok: true, value: { applicationId: APPLICATION, outcome, replayed: false } };
    },
    onResolved: (applicationId) => disarmed.push(applicationId),
    markSubmitted: async (applicationId, key) => {
      if (moveFails) return { ok: false };
      // A used key replays: the application moves once however often it is called.
      if (!movedKeys.has(key)) moves.push(applicationId);
      movedKeys.add(key);
      return { ok: true };
    },
    finishAccount: async (handoffId) => {
      if (finishRefusal) return { ok: false, error: finishRefusal };
      finished.push(handoffId);
      return { ok: true, value: { applicationId: APPLICATION, replayed: finished.length > 1 } };
    },
    retry: async (handoffId, notSent) => {
      if (retryRefusal) return { ok: false, error: retryRefusal };
      retried.push(`${handoffId} ${notSent}`);
      return { ok: true, value: { applicationId: APPLICATION, replayed: retried.length > 1 } };
    },
    wake: async (applicationId) => {
      woken.push(applicationId);
      return wakeWorks;
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on("request", createApi({ config, sessions, extra: handoffEndpoints(ports) }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const list = (withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path: "/handoffs", headers: withCookie ? { cookie } : {} });

const resolve = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/handoffs/resolve",
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

describe("who may call them", () => {
  it("each endpoint refuses a request without a session with 401 and touches nothing", async () => {
    expect((await list(false)).status).toBe(401);
    expect((await resolve({ handoffId: HANDOFF, outcome: "submitted" }, false)).status).toBe(401);
    expect([stored.size, moves]).toEqual([0, []]);
  });
});

describe("GET /handoffs", () => {
  it("answers 503, never 500, when the handoffs can't be read (NS-430)", async () => {
    listFails = true;
    const res = await list();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("lists the open handoffs with their https link and time as ISO text", async () => {
    const res = await list();
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({
      extensionReady: false,
      oneClickOn: false,
      items: [
        {
          handoffId: HANDOFF,
          applicationId: APPLICATION,
          ats: "greenhouse",
          reason: "captcha",
          applyUrl: "https://boards.greenhouse.io/example/jobs/123",
          stage: "form",
          pressed: true,
          createdAt: "2026-11-25T12:00:00.000Z",
        },
      ],
    });
  });

  it("says whether the extension can pre-fill, a yes or no only (NS-432)", async () => {
    const before = JSON.parse((await list()).body).extensionReady;
    extensionReady = true;
    expect([before, JSON.parse((await list()).body).extensionReady]).toEqual([false, true]);
  });

  it("says whether one-click filling is on, and off when the switch can't be read (NS-602)", async () => {
    const read = async () => JSON.parse((await list()).body).oneClickOn;
    const off = await read();
    oneClick = true;
    const on = await read();
    oneClick = "fails";
    expect([off, on, await read()]).toEqual([false, true, false]);
  });

  // NS-602 slice 2: an unclear stop's card shows what the job site answered, a code only.
  it("passes on the site's answer as a code, and nothing for a stop without one", async () => {
    open = [{ ...OPEN, reason: "no_confirmation", siteAnswer: "lever_guard_refused" }];
    const withAnswer = JSON.parse((await list()).body).items[0]?.siteAnswer;
    open = [{ ...OPEN, reason: "no_confirmation" }];
    const without = JSON.parse((await list()).body).items[0];
    expect([withAnswer, "siteAnswer" in without]).toEqual(["lever_guard_refused", false]);
  });

  it("says when submit was never pressed, so the form can't have gone out", async () => {
    open = [{ ...OPEN, reason: "outcome_unknown", pressed: false }];
    expect(JSON.parse((await list()).body).items[0].pressed).toBe(false);
  });

  it("says when an account step stopped before the form", async () => {
    open = [{ ...OPEN, reason: "account", stage: "account" }];
    expect(JSON.parse((await list()).body).items[0].stage).toBe("account");
  });

  it("never hands out a link that isn't https", async () => {
    open = [{ ...OPEN, applyUrl: "javascript:alert(1)" }];
    expect((await list()).status).toBe(500);
  });
});

describe("POST /handoffs/resolve", () => {
  it("'I submitted it' moves the application once under the handoff's key", async () => {
    const res = await resolve({ handoffId: HANDOFF, outcome: "submitted" });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { outcome: "submitted", replayed: false },
    ]);
    expect([...movedKeys]).toEqual([handoffSubmittedKey(APPLICATION, HANDOFF)]);
    expect(moves).toEqual([APPLICATION]);
  });

  it("ends a one-click arm when Paul says he submitted it (NS-522)", async () => {
    await resolve({ handoffId: HANDOFF, outcome: "submitted" });
    expect(disarmed).toEqual([APPLICATION]);
  });

  it("ends a one-click arm when Paul gives up on the handoff (NS-522)", async () => {
    await resolve({ handoffId: HANDOFF, outcome: "gave_up" });
    expect(disarmed).toEqual([APPLICATION]);
  });

  it("sending 'I submitted it' twice moves the application once", async () => {
    await resolve({ handoffId: HANDOFF, outcome: "submitted" });
    const again = await resolve({ handoffId: HANDOFF, outcome: "submitted" });
    expect(JSON.parse(again.body)).toEqual({ outcome: "submitted", replayed: true });
    expect(moves).toEqual([APPLICATION]);
  });

  it("'I gave up' stores the outcome and moves nothing", async () => {
    const res = await resolve({ handoffId: HANDOFF, outcome: "gave_up" });
    expect(JSON.parse(res.body)).toEqual({ outcome: "gave_up", replayed: false });
    expect(moves).toEqual([]);
  });

  it("a later 'I submitted it' can't overturn 'I gave up'", async () => {
    await resolve({ handoffId: HANDOFF, outcome: "gave_up" });
    const res = await resolve({ handoffId: HANDOFF, outcome: "submitted" });
    expect(JSON.parse(res.body)).toEqual({ outcome: "gave_up", replayed: true });
    expect(moves).toEqual([]);
  });

  it("answers 500 when the move fails, and a resend finishes it", async () => {
    moveFails = true;
    expect((await resolve({ handoffId: HANDOFF, outcome: "submitted" })).status).toBe(500);
    moveFails = false;
    expect((await resolve({ handoffId: HANDOFF, outcome: "submitted" })).status).toBe(200);
    expect(moves).toEqual([APPLICATION]);
  });

  it("answers 409 to 'I submitted it' once the application left needs_human, moving nothing", async () => {
    leftNeedsHuman = true;
    const res = await resolve({ handoffId: HANDOFF, outcome: "submitted" });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "not_needs_human" }]);
    expect(moves).toEqual([]);
  });

  it("answers 404 for an unknown handoff", async () => {
    const res = await resolve({
      handoffId: "00000000-0000-4000-8000-000000000000",
      outcome: "gave_up",
    });
    expect([res.status, JSON.parse(res.body)]).toEqual([404, { error: "not_found" }]);
  });

  it("refuses an outcome it doesn't know, or a handoff id that isn't a uuid, with 400", async () => {
    expect((await resolve({ handoffId: HANDOFF, outcome: "withdrawn" })).status).toBe(400);
    expect((await resolve({ handoffId: "1 or 1=1", outcome: "gave_up" })).status).toBe(400);
    expect(stored.size).toBe(0);
  });
});

describe("the fields a handoff still needs (NS-361)", () => {
  const unmapped: HandoffView = { ...OPEN, reason: "unmapped_required" };

  it("lists each missing field's label and counts the unnamed ones", async () => {
    open = [unmapped];
    missingFields = new Map([[HANDOFF, { labels: ["Why Globex?", "Start date"], unnamed: 2 }]]);
    const body = JSON.parse((await list()).body);
    expect(body.items[0].missing).toEqual({ labels: ["Why Globex?", "Start date"], others: 2 });
  });

  it("removes hidden characters from a label and drops one left empty", async () => {
    open = [unmapped];
    missingFields = new Map([[HANDOFF, { labels: ["Start\u200b date", "\u200b"], unnamed: 0 }]]);
    const body = JSON.parse((await list()).body);
    expect(body.items[0].missing).toEqual({ labels: ["Start date"], others: 0 });
  });

  it("shows at most ten labels and counts the rest", async () => {
    open = [unmapped];
    const labels = Array.from({ length: 13 }, (_, i) => `Question ${i + 1}`);
    missingFields = new Map([[HANDOFF, { labels, unnamed: 1 }]]);
    const body = JSON.parse((await list()).body);
    expect(body.items[0].missing).toEqual({ labels: labels.slice(0, 10), others: 4 });
  });

  it("cuts a label full of emoji to fit, rather than failing the list", async () => {
    open = [unmapped];
    missingFields = new Map([[HANDOFF, { labels: ["😀".repeat(150)], unnamed: 0 }]]);
    const res = await list();
    expect([res.status, JSON.parse(res.body).items[0].missing.labels[0].length]).toEqual([
      200, 200,
    ]);
  });

  it("gives no missing fields for a challenge", async () => {
    missingFields = new Map([[HANDOFF, { labels: ["Start date"], unnamed: 0 }]]);
    const body = JSON.parse((await list()).body);
    expect(body.items[0]).not.toHaveProperty("missing");
  });

  it("still lists the handoff when the missing fields can't be read", async () => {
    open = [unmapped];
    missingFails = true;
    const res = await list();
    expect([res.status, JSON.parse(res.body).items[0].missing]).toEqual([200, undefined]);
  });
});

const accountDone = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/handoffs/account-done",
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

describe("POST /handoffs/account-done (NS-322 slice 3d-2d)", () => {
  it("isn't served when nothing finishes an account", () => {
    const paths = handoffEndpoints({
      listOpen: async () => [],
      resolve: async () => ({ ok: false, error: { kind: "NotFound" } }),
      markSubmitted: async () => ({ ok: true }),
    }).map((e) => e.path);
    expect(paths).toEqual(["/handoffs", "/handoffs/resolve"]);
  });

  it("refuses a request without a session with 401 and finishes nothing", async () => {
    expect([(await accountDone({ handoffId: HANDOFF }, false)).status, finished]).toEqual([
      401,
      [],
    ]);
  });

  it("finishes the account step and says whether it was a replay", async () => {
    const first = await accountDone({ handoffId: HANDOFF });
    const again = await accountDone({ handoffId: HANDOFF });
    expect([first.status, JSON.parse(first.body), JSON.parse(again.body), finished]).toEqual([
      200,
      { replayed: false },
      { replayed: true },
      [HANDOFF, HANDOFF],
    ]);
  });

  it("refuses an id that isn't a uuid before calling anything", async () => {
    expect([(await accountDone({ handoffId: "nope" })).status, finished]).toEqual([400, []]);
  });

  it("answers 404 for an unknown handoff", async () => {
    finishRefusal = { kind: "NotFound" };
    const res = await accountDone({ handoffId: HANDOFF });
    expect([res.status, JSON.parse(res.body).error]).toEqual([404, "not_found"]);
  });

  it("answers each refusal as its own 409 code", async () => {
    const codes: string[] = [];
    for (const kind of [
      "NotAccountStage",
      "AlreadyResolved",
      "NotNeedsHuman",
      "NoAccount",
      "PaulsOwnAccount",
      "NoPassword",
      "AccountChanged",
    ] as const) {
      finishRefusal = { kind };
      const res = await accountDone({ handoffId: HANDOFF });
      codes.push(`${res.status} ${JSON.parse(res.body).error}`);
    }
    expect(codes).toEqual([
      "409 not_account_stage",
      "409 already_resolved",
      "409 not_needs_human",
      "409 no_account",
      "409 own_account",
      "409 no_password",
      "409 account_changed",
    ]);
  });
});

const retryPost = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/handoffs/retry",
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

describe("POST /handoffs/retry (NS-420)", () => {
  it("refuses a request without a session with 401 and sends nothing back", async () => {
    expect([
      (await retryPost({ handoffId: HANDOFF, notSent: false }, false)).status,
      retried,
    ]).toEqual([401, []]);
  });

  it("passes Paul's word on whether it went through and says whether it was a replay", async () => {
    const first = await retryPost({ handoffId: HANDOFF, notSent: true });
    const again = await retryPost({ handoffId: HANDOFF, notSent: true });
    expect([first.status, JSON.parse(first.body), JSON.parse(again.body), retried]).toEqual([
      200,
      { replayed: false, startedNow: true },
      { replayed: true, startedNow: true },
      [`${HANDOFF} true`, `${HANDOFF} true`],
    ]);
  });

  it("keeps the retry queued when the immediate worker start is unavailable", async () => {
    wakeWorks = false;
    const res = await retryPost({ handoffId: HANDOFF, notSent: false });
    expect([res.status, JSON.parse(res.body), woken]).toEqual([
      200,
      { replayed: false, startedNow: false },
      [APPLICATION],
    ]);
  });

  it("refuses a body without Paul's word before calling anything", async () => {
    expect([(await retryPost({ handoffId: HANDOFF })).status, retried]).toEqual([400, []]);
  });

  it("answers 404 for an unknown handoff", async () => {
    retryRefusal = { kind: "NotFound" };
    const res = await retryPost({ handoffId: HANDOFF, notSent: false });
    expect([res.status, JSON.parse(res.body).error]).toEqual([404, "not_found"]);
  });

  it("answers each refusal as its own 409 code", async () => {
    const codes: string[] = [];
    for (const kind of [
      "AccountStage",
      "MayHaveGone",
      "AlreadyResolved",
      "NotNeedsHuman",
    ] as const) {
      retryRefusal = { kind };
      const res = await retryPost({ handoffId: HANDOFF, notSent: false });
      codes.push(`${res.status} ${JSON.parse(res.body).error}`);
    }
    expect(codes).toEqual([
      "409 account_stage",
      "409 may_have_gone",
      "409 already_resolved",
      "409 not_needs_human",
    ]);
  });
});

describe("POST /handoffs/resolve after another way of closing", () => {
  it("answers 409 already_resolved, moving nothing, when the handoff was sent back", async () => {
    stored.set(HANDOFF, "retry");
    const res = await resolve({ handoffId: HANDOFF, outcome: "submitted" });
    expect([res.status, JSON.parse(res.body).error, moves]).toEqual([409, "already_resolved", []]);
  });
});

describe("GET /handoffs diagnostic steps and job context", () => {
  it("includes diagnostic step codes and job context when provided", async () => {
    open = [
      {
        ...OPEN,
        reason: "driver_error",
        pressed: false,
        jobTitle: "Backend Engineer",
        company: "Example Co",
        diagnosticSteps: [{ step: "open", outcome: "timed_out" }],
      },
    ];
    const res = await list();
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body).items[0]).toMatchObject({
      reason: "driver_error",
      pressed: false,
      jobTitle: "Backend Engineer",
      company: "Example Co",
      diagnosticSteps: [{ step: "open", outcome: "timed_out" }],
    });
  });
});
