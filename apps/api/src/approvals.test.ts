import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type ApprovalPorts, approvalEndpoints, MAX_BATCH } from "./approvals.js";
import type { ApiConfig } from "./config.js";
import { createReadMarks, type ReadMarks } from "./read-marks.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// The SHA-256 of "No", the one tickable value the fake offers (NS-162).
const NO_SHA = "1ea442a134b2a184bd5d40104401f2a37fbc09ccf3f4bc9da161c6099be3691d";

// The approval queue endpoints (NS-139) over a real http server, with the Gate faked. Synthetic
// ids only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
// The real SHA-256 of the token the test sends, so the token is valid: a 401 proves the session
// endpoints ignore it, not that it was wrong (same pair as capture.test.ts).
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";
const T = new Date("2026-11-25T12:00:00Z");
const LATER = new Date("2026-11-25T12:02:00Z");
const R1 = "0b6f3f8e-6a55-4c7e-9a52-5d6b2f8a1c01";
const R2 = "7a2c9e41-1d3b-4f6a-8e5c-2b9d0f1a3c55";
const D1 = "5c1e2a7d-3b4f-4e8a-9c6d-7f0a1b2c3d4e";

const unverified = (requestId: string) => ({ requestId, offers: [], verified: false });
let server: Server;
let cookie: string;
let calls: unknown[];
let ports: ApprovalPorts;
let lettersRead: ReadMarks;
let notesRead: ReadMarks;

beforeEach(async () => {
  calls = [];
  ports = {
    list: async (kind) => {
      calls.push(["list", kind]);
      return [
        {
          requestId: R1,
          kind: "application_package",
          subject: `application_package:${R1}`,
          requestedAt: T,
          edited: false,
        },
      ];
    },
    names: async () => new Map(),
    // NS-353: nothing is routine unless a test says so.
    routine: async () => [],
    decide: async (input) => {
      calls.push(["decide", input]);
      if (input.decision === "reject" && !input.reason?.trim()) {
        return { ok: false, error: { kind: "ReasonRequired" } };
      }
      return {
        ok: true,
        value: input.requestIds.map((requestId) =>
          requestId === R1
            ? {
                requestId,
                result: {
                  ok: true,
                  value: {
                    decisionId: D1,
                    requestId,
                    decision: input.decision === "approve" ? "approved" : "rejected",
                    decidedBy: "user",
                    ruleName: null,
                    decidedAt: T,
                    effectiveAt: LATER,
                  },
                },
              }
            : { requestId, result: { ok: false, error: { kind: "AlreadyDecided" } } },
        ),
      };
    },
    undo: async (decisionId) => {
      calls.push(["undo", decisionId]);
      if (decisionId === D1) return { ok: true, value: { requestId: R1 } };
      return { ok: false, error: { kind: "UndoWindowClosed" } };
    },
    // NS-416: nothing a rule approved unless a test sets it.
    autoApproved: async () => [],
    // NS-419: no stored facts unless a test sets them.
    requestFacts: async () => new Map(),
    urgency: async () => new Map(),
    rewordedResumes: async () => [],
    // NS-237: no reply drafts unless a test sets them; these record nothing.
    readReply: async () => null,
    missingReplies: async () => [],
    otherDomainReplies: async () => [],
    // NS-525: no Career DNA card unless a test sets one.
    cardRequests: async () => [],
    // NS-281 slice 3b: no answer drafts unless a test sets them.
    readAnswer: async () => null,
    missingAnswers: async () => [],
    // #794 audit M1: no request is an answer unless a test says so.
    answerRequests: async () => [],
    outreachRequests: async () => [],
    // NS-316: every package has a stored deterministic package unless a test says otherwise.
    missingPackages: async () => [],
    // NS-203: an edit of R1 files R2; anything else is no longer pending.
    editReply: async (input) => {
      calls.push(["editReply", input]);
      if (input.requestId === R1) {
        return { ok: true, value: { requestId: R2, previousRequestId: R1, replayed: false } };
      }
      return { ok: false, error: { kind: "NotPending" } };
    },
    // NS-203 slice 6: R1's answer is for Globex; an edit of R1 files R2.
    answerContext: async () => ({ company: "Globex", maxLength: 40, reused: true }),
    editAnswer: async (input) => {
      calls.push(["editAnswer", input]);
      return input.requestId === R1
        ? { ok: true, value: { requestId: R2 } }
        : { ok: false, error: { kind: "NotPending" } };
    },
    // NS-203 slice 5: no stored packages unless a test sets them; an edit of R1 files R2.
    readPackage: async () => null,
    // NS-336: no stored general filler packages unless a test sets them.
    readGenericPackage: async () => null,
    sites: async () => [],
    ruleBankedAnswers: async () => [],
    answerLocks: async () => [],
    setAnswerLock: async () => false,
    // NS-390: no package sends a cover letter unless a test says so.
    coverLetters: async () => [],
    // NS-162 slice 3: R1 offers one sponsorship value to tick; ticking it files R2.
    tickableLater: async (id) =>
      id === R1
        ? [
            {
              id: "setting:needs_sponsorship:",
              question: "Will you now or in the future require visa sponsorship?",
              value: "No",
              sha: NO_SHA,
            },
          ]
        : null,
    tickLater: async (input) => {
      calls.push(["tickLater", input]);
      return input.requestId === R1
        ? { ok: true, value: { requestId: R2, previousRequestId: R1, replayed: false } }
        : { ok: false, error: { kind: "NotPending" } };
    },
    extraFiles: async () => [],
    offeredByHand: async () => [],
    editPackage: async (input) => {
      calls.push(["editPackage", input]);
      if (input.requestId === R1) {
        return { ok: true, value: { requestId: R2, previousRequestId: R1, replayed: false } };
      }
      return { ok: false, error: { kind: "NotPending" } };
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  lettersRead = createReadMarks();
  notesRead = createReadMarks();
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extensionTokenSha256: EXT_HASH,
      extra: approvalEndpoints(
        {
          list: (k) => ports.list(k),
          names: (ids) => ports.names(ids),
          routine: (ids) => ports.routine(ids),
          decide: (i) => ports.decide(i),
          undo: (d) => ports.undo(d),
          autoApproved: () => ports.autoApproved(),
          requestFacts: (ids) => ports.requestFacts(ids),
          urgency: (ids) => ports.urgency(ids),
          rewordedResumes: (ids) => ports.rewordedResumes(ids),
          readReply: (id) => ports.readReply(id),
          missingReplies: (ids) => ports.missingReplies(ids),
          otherDomainReplies: (ids) => ports.otherDomainReplies(ids),
          cardRequests: (ids) => ports.cardRequests(ids),
          readAnswer: (id) => ports.readAnswer(id),
          missingAnswers: (ids) => ports.missingAnswers(ids),
          answerRequests: (ids) => ports.answerRequests(ids),
          outreachRequests: (ids) => ports.outreachRequests(ids),
          missingPackages: (ids) => ports.missingPackages(ids),
          editReply: (input) => ports.editReply(input),
          answerContext: (id) => ports.answerContext(id),
          editAnswer: (input) => ports.editAnswer(input),
          readPackage: (id) => ports.readPackage(id),
          readGenericPackage: (id) => ports.readGenericPackage(id),
          sites: (ids) => ports.sites(ids),
          editPackage: (input) => ports.editPackage(input),
          ruleBankedAnswers: (ids) => ports.ruleBankedAnswers(ids),
          answerLocks: () => ports.answerLocks(),
          setAnswerLock: (i) => ports.setAnswerLock(i),
          coverLetters: (ids) => ports.coverLetters(ids),
          tickableLater: (id) => ports.tickableLater(id),
          tickLater: (input) => ports.tickLater(input),
          extraFiles: (ids) => ports.extraFiles(ids),
          offeredByHand: (ids) => ports.offeredByHand(ids),
        },
        Date.now,
        lettersRead,
        notesRead,
      ),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (path: string, headers: Record<string, string> = { cookie }): Promise<Sent> =>
  send(server, { method: "GET", path, headers });

const post = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(withCookie ? { cookie } : {}),
    },
    body: JSON.stringify(body),
  });

describe("who may call them", () => {
  it("each endpoint refuses a request without a session with 401 and reaches nothing", async () => {
    expect((await get("/approvals", {})).status).toBe(401);
    expect(
      (await post("/approvals/decide", { requestIds: [R1], decision: "approve" }, false)).status,
    ).toBe(401);
    expect((await post("/approvals/undo", { decisionId: D1 }, false)).status).toBe(401);
    expect(calls).toEqual([]);
  });

  it("a valid extension token can't open the queue, decide or undo", async () => {
    const bearer = { authorization: "Bearer test-extension-token" };
    const viaToken = (path: string, body: unknown) =>
      send(server, {
        method: "POST",
        path,
        headers: { "content-type": "application/json", origin: WEB, ...bearer },
        body: JSON.stringify(body),
      });
    expect([
      (await get("/approvals", bearer)).status,
      (await viaToken("/approvals/decide", { requestIds: [R1], decision: "approve" })).status,
      (await viaToken("/approvals/undo", { decisionId: D1 })).status,
    ]).toEqual([401, 401, 401]);
    expect(calls).toEqual([]);
  });
});

describe("GET /approvals", () => {
  it("lists the pending queue with times as ISO text", async () => {
    const res = await get("/approvals");
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        items: [
          {
            requestId: R1,
            kind: "application_package",
            subject: `application_package:${R1}`,
            requestedAt: "2026-11-25T12:00:00.000Z",
            edited: false,
            jobTitle: null,
            company: null,
            site: null,
            routine: false,
            readAnswersFirst: false,
            coverLetter: null,
            coverLetterDrafted: false,
            extraFiles: null,
            needs: ["facts_unknown"],
            newAnswers: 0,
            urgency: null,
          },
        ],
      },
    ]);
    expect(calls).toEqual([["list", undefined]]);
  });

  it("names an any-career-site application's site and account step on its card (NS-336)", async () => {
    const long = `careers.globex.com.${"a".repeat(220)}.example`;
    ports.sites = async (ids) =>
      ids.includes(R1)
        ? [{ requestId: R1, host: long, account: "create" as const, oracle: null }]
        : [];
    const item = JSON.parse((await get("/approvals")).body).items[0];
    // Whole, never cut: the end of a host says who owns the site.
    expect(item.site).toEqual({ host: long, account: "create", oracle: null });
  });

  it("fails the queue rather than show an any-career-site card without its site", async () => {
    ports.sites = async () => {
      throw new Error("db down");
    };
    const res = await get("/approvals");
    expect([res.status, res.body.includes("db down")]).toEqual([503, false]);
  });

  it("says who each request is for, in words cleaned like posting text (NS-296 slice 2b)", async () => {
    ports.names = async (ids) =>
      new Map([
        [
          ids[0] ?? "",
          {
            jobTitle: "Backend\u200b Engineer",
            company: "Example Corp",
            jobId: "private",
            fit: { score: 87, band: "queue" },
          },
        ],
      ]);
    const item = JSON.parse((await get("/approvals")).body).items[0];
    expect(item.fit).toEqual({ score: 87, band: "queue" });
    expect(item).not.toHaveProperty("jobId");
    expect([item.jobTitle, item.company]).toEqual(["Backend Engineer", "Example Corp"]);
  });

  it("still lists the queue, without names, when names can't be read", async () => {
    ports.names = async () => {
      throw new Error("db down: select title from job where …");
    };
    const res = await get("/approvals");
    expect([
      res.status,
      JSON.parse(res.body).items[0].jobTitle,
      res.body.includes("db down"),
    ]).toEqual([200, null, false]);
  });

  it("marks the requests the routine read names as routine (NS-353)", async () => {
    ports.routine = async (ids) => ids.filter((id) => id === R1);
    expect(JSON.parse((await get("/approvals")).body).items[0].routine).toBe(true);
  });

  it("lists every request one by one, never routine, when routine can't be read", async () => {
    ports.routine = async () => {
      throw new Error("db down: select body from reply_draft where …");
    };
    const res = await get("/approvals");
    expect([
      res.status,
      JSON.parse(res.body).items[0].routine,
      res.body.includes("db down"),
    ]).toEqual([200, false, false]);
  });

  it("says which waiting request replaced one Paul edited (NS-203 slice 3)", async () => {
    ports.list = async () => [
      {
        requestId: R1,
        kind: "email_reply",
        subject: "email_reply:x",
        requestedAt: T,
        edited: true,
      },
    ];
    const res = await get("/approvals");
    expect(JSON.parse(res.body).items[0].edited).toBe(true);
  });

  it("filters by kind, and refuses a kind the Gate doesn't know", async () => {
    await get("/approvals?kind=answer");
    expect(calls).toEqual([["list", "answer"]]);
    expect((await get("/approvals?kind=anything")).status).toBe(400);
  });

  it("answers 503, never 500, when a package's answers can't be read (NS-430)", async () => {
    ports.readPackage = async () => {
      throw new Error("database down");
    };
    const res = await get(`/approvals/package?requestId=${R1}`);
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("answers 503 when the queue can't be read", async () => {
    ports.list = async () => {
      throw new Error("database down");
    };
    const res = await get("/approvals");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });
});

describe("POST /approvals/decide", () => {
  it("approves a batch and reports each id's outcome", async () => {
    const res = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        outcomes: [
          {
            requestId: R1,
            outcome: "approved",
            decisionId: D1,
            effectiveAt: "2026-11-25T12:02:00.000Z",
          },
          { requestId: R2, outcome: "already_decided" },
        ],
      },
    ]);
    expect(calls).toEqual([["decide", { requestIds: [R1, R2], decision: "approve" }]]);
  });

  it("reports a withdrawn request as no longer in the queue (NS-140)", async () => {
    ports.decide = async (input) => ({
      ok: true,
      value: input.requestIds.map((requestId) => ({
        requestId,
        result: { ok: false, error: { kind: "Withdrawn" } },
      })),
    });
    const res = await post("/approvals/decide", { requestIds: [D1], decision: "approve" });
    expect([res.status, JSON.parse(res.body).outcomes]).toEqual([
      200,
      [{ requestId: D1, outcome: "not_found" }],
    ]);
  });

  it("passes Paul's reject reason through", async () => {
    await post("/approvals/decide", { requestIds: [R1], decision: "reject", reason: "Wrong team" });
    expect(calls).toEqual([
      ["decide", { requestIds: [R1], decision: "reject", reason: "Wrong team" }],
    ]);
  });

  it("refuses a rejection without a reason with 400", async () => {
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "reject" });
    expect([res.status, JSON.parse(res.body)]).toEqual([400, { error: "reason_required" }]);
  });

  it(`refuses more than ${MAX_BATCH} ids, or none, with 400 before reaching the Gate`, async () => {
    const many = Array.from({ length: MAX_BATCH + 1 }, () => R1);
    expect(
      (await post("/approvals/decide", { requestIds: many, decision: "approve" })).status,
    ).toBe(400);
    expect((await post("/approvals/decide", { requestIds: [], decision: "approve" })).status).toBe(
      400,
    );
    expect(calls).toEqual([]);
  });

  it("ignores a decider named in the body: the Gate records Paul", async () => {
    await post("/approvals/decide", { requestIds: [R1], decision: "approve", decidedBy: "policy" });
    expect(calls).toEqual([["decide", { requestIds: [R1], decision: "approve" }]]);
  });
});

describe("POST /approvals/undo", () => {
  it("undoes a decision inside its window", async () => {
    const res = await post("/approvals/undo", { decisionId: D1 });
    expect([res.status, JSON.parse(res.body)]).toEqual([200, { requestId: R1 }]);
  });

  it("answers 409 with the reason when the window has closed", async () => {
    const res = await post("/approvals/undo", { decisionId: R2 });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "undo_window_closed" }]);
  });

  it("maps each refusal to its status and code", async () => {
    const answers = [];
    for (const kind of [
      "NotFound",
      "AlreadyUndone",
      "UndoWindowClosed",
      "SubjectReopened",
    ] as const) {
      ports.undo = async () => ({ ok: false, error: { kind } });
      const res = await post("/approvals/undo", { decisionId: D1 });
      answers.push([res.status, JSON.parse(res.body).error]);
    }
    expect(answers).toEqual([
      [404, "not_found"],
      [409, "already_undone"],
      [409, "undo_window_closed"],
      [409, "subject_reopened"],
    ]);
  });

  it("answers 409 withdrawn for a decision whose request was withdrawn (NS-140)", async () => {
    ports.undo = async () => ({ ok: false, error: { kind: "Withdrawn" } });
    const res = await post("/approvals/undo", { decisionId: D1 });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "withdrawn" }]);
  });
});

describe("reply drafts in the queue (NS-237)", () => {
  const VIEW = {
    to: "jo@acme.example",
    replyToOtherDomain: true,
    subject: "Re: Your application",
    body: "Hi Jo, thank you.",
    cites: ["atom-1"],
    followUps: ["Which week?"],
  };

  it("shows the stored draft behind a reply request, and 404 for none", async () => {
    ports.readReply = async (id) => (id === R1 ? VIEW : null);
    const found = await get(`/approvals/reply?requestId=${R1}`);
    const none = await get(`/approvals/reply?requestId=${R2}`);
    expect([found.status, JSON.parse(found.body), none.status]).toEqual([200, VIEW, 404]);
  });

  it("refuses to show a draft without a session", async () => {
    ports.readReply = async () => VIEW;
    expect((await get(`/approvals/reply?requestId=${R1}`, {})).status).toBe(401);
  });

  it("never approves a reply with no stored draft, and still decides the rest", async () => {
    ports.missingReplies = async (ids) => ids.filter((id) => id === R2);
    const res = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect([
      res.status,
      JSON.parse(res.body).outcomes.map((o: { requestId: string; outcome: string }) => [
        o.requestId,
        o.outcome,
      ]),
      calls.filter((c) => Array.isArray(c) && c[0] === "decide"),
    ]).toEqual([
      200,
      [
        [R2, "missing_draft"],
        [R1, "approved"],
      ],
      [["decide", { requestIds: [R1], decision: "approve" }]],
    ]);
  });

  it("answers missing_draft without reaching the Gate when every id is an empty reply", async () => {
    ports.missingReplies = async (ids) => ids;
    const res = await post("/approvals/decide", { requestIds: [R2], decision: "approve" });
    expect([JSON.parse(res.body), calls]).toEqual([
      { outcomes: [{ requestId: R2, outcome: "missing_draft" }] },
      [],
    ]);
  });

  it("still lets Paul reject an empty reply, to clear it", async () => {
    let asked = false;
    ports.missingReplies = async (ids) => {
      asked = true;
      return ids;
    };
    const res = await post("/approvals/decide", {
      requestIds: [R1],
      decision: "reject",
      reason: "Nothing to send",
    });
    expect([res.status, asked, JSON.parse(res.body).outcomes[0].outcome]).toEqual([
      200,
      false,
      "rejected",
    ]);
  });

  it("approves a reply to another domain only on its own, never in a batch", async () => {
    ports.otherDomainReplies = async (ids) => ids.filter((id) => id === R2);
    const batch = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    const alone = await post("/approvals/decide", { requestIds: [R2], decision: "approve" });
    const pick = (body: string) =>
      JSON.parse(body).outcomes.map((o: { requestId: string; outcome: string }) => [
        o.requestId,
        o.outcome,
      ]);
    // On its own it reaches the Gate (the fake answers already_decided for R2).
    expect([
      pick(batch.body),
      pick(alone.body),
      calls.flatMap((c) => (Array.isArray(c) && c[0] === "decide" ? [c[1]] : [])),
    ]).toEqual([
      [
        [R2, "approve_alone"],
        [R1, "approved"],
      ],
      [[R2, "already_decided"]],
      [
        { requestIds: [R1], decision: "approve" },
        { requestIds: [R2], decision: "approve" },
      ],
    ]);
  });
});

describe("POST /approvals/edit-reply (NS-203)", () => {
  it("passes Paul's edited body to the Gate and answers with the new request", async () => {
    const res = await post("/approvals/edit-reply", { requestId: R1, body: "Hi Jo, thanks." });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { requestId: R2 },
      [["editReply", { requestId: R1, body: "Hi Jo, thanks." }]],
    ]);
  });

  it("answers 409 not_pending for a request that no longer waits", async () => {
    const res = await post("/approvals/edit-reply", { requestId: D1, body: "Hi Jo." });
    expect([res.status, JSON.parse(res.body).error]).toEqual([409, "not_pending"]);
  });

  it("refuses an edit without a session with 401, and an empty body with 400, reaching nothing", async () => {
    expect([
      (await post("/approvals/edit-reply", { requestId: R1, body: "Hi Jo." }, false)).status,
      (await post("/approvals/edit-reply", { requestId: R1, body: "" })).status,
    ]).toEqual([401, 400]);
    expect(calls).toEqual([]);
  });
});

describe("POST /approvals/edit-answer (NS-203 slice 6)", () => {
  it("passes Paul's trimmed text to the edit and answers with the new request", async () => {
    const res = await post("/approvals/edit-answer", { requestId: R1, text: " I built it. " });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { requestId: R2 },
      [["editAnswer", { requestId: R1, text: "I built it." }]],
    ]);
  });

  it("refuses text naming the answer's company, reaching nothing", async () => {
    const res = await post("/approvals/edit-answer", { requestId: R1, text: "I love Globex." });
    expect([res.status, JSON.parse(res.body).error, calls]).toEqual([
      400,
      "invalid:names_company",
      [],
    ]);
  });

  it("lets an answer for one application's own question name its company (NS-374 item 10)", async () => {
    ports.answerContext = async () => ({ company: "Globex", maxLength: 40, reused: false });
    const res = await post("/approvals/edit-answer", { requestId: R1, text: "I love Globex." });
    expect([res.status, calls]).toEqual([
      200,
      [["editAnswer", { requestId: R1, text: "I love Globex." }]],
    ]);
  });

  it("answers 409 not_pending for an answer that no longer waits", async () => {
    const res = await post("/approvals/edit-answer", { requestId: D1, text: "I built it." });
    expect([res.status, JSON.parse(res.body).error]).toEqual([409, "not_pending"]);
  });

  it("refuses an edit without a session with 401, blank text with 400, and text over the form's own limit with 400", async () => {
    expect([
      (await post("/approvals/edit-answer", { requestId: R1, text: "I built it." }, false)).status,
      (await post("/approvals/edit-answer", { requestId: R1, text: "   " })).status,
      (await post("/approvals/edit-answer", { requestId: R1, text: "a".repeat(41) })).status,
    ]).toEqual([401, 400, 400]);
    expect(calls).toEqual([]);
  });
});

describe("any-career-site packages in the queue (NS-336)", () => {
  const VIEW = {
    host: "careers.example.com",
    account: "create" as const,
    fields: [
      {
        label: "First name",
        required: true,
        fill: { from: "contact" as const, field: "firstName" as const },
      },
      {
        label: "Why\u202e us?",
        required: false,
        fill: { from: "value" as const, value: "I like what you build." },
      },
      { label: null, required: true, fill: { from: "resume" as const } },
    ],
    laterPages: [{ fill: { from: "contact" as const, field: "email" as const }, maxUses: 2 }],
    oracle: { signature: "Test Person" },
  };

  it("shows a waiting generic package field by field, with labels cleaned, and 404 for none", async () => {
    ports.readGenericPackage = async (id) => (id === R1 ? VIEW : null);
    const found = await get(`/approvals/generic-package?requestId=${R1}`);
    const none = await get(`/approvals/generic-package?requestId=${R2}`);
    expect([found.status, JSON.parse(found.body), none.status]).toEqual([
      200,
      {
        host: "careers.example.com",
        account: "create",
        fields: [
          { label: "First name", required: true, fill: { from: "contact", field: "firstName" } },
          // The employer's label loses its hidden character before it reaches the page.
          {
            label: "Why us?",
            required: false,
            fill: { from: "value", value: "I like what you build." },
          },
          { label: null, required: true, fill: { from: "resume" } },
        ],
        laterPages: [{ fill: { from: "contact", field: "email" }, maxUses: 2 }],
        oracle: { signature: "Test Person" },
      },
      404,
    ]);
  });

  it("names a generic package's cover letter by name only (NS-390)", async () => {
    ports.readGenericPackage = async () => ({
      ...VIEW,
      fields: [{ label: "Cover letter", required: true, fill: { from: "cover_letter" as const } }],
    });
    const found = await get(`/approvals/generic-package?requestId=${R1}`);
    expect(JSON.parse(found.body).fields).toEqual([
      { label: "Cover letter", required: true, fill: { from: "cover_letter" } },
    ]);
  });

  it("marks a package sending a rule-banked answer, to be read before approving (NS-365)", async () => {
    ports.ruleBankedAnswers = async (ids) => ids.filter((id) => id === R1).map(unverified);
    const res = await get("/approvals");
    expect(JSON.parse(res.body).items[0].readAnswersFirst).toBe(true);
  });

  it("marks a package that sends Paul's current cover letter (NS-390)", async () => {
    ports.coverLetters = async (ids) =>
      ids
        .filter((id) => id === R1)
        .map((requestId) => ({ requestId, current: true, drafted: false }));
    const res = await get("/approvals");
    expect(JSON.parse(res.body).items[0].coverLetter).toBe("current");
  });

  it("marks a package whose cover letter Paul has since removed or replaced (NS-390)", async () => {
    ports.coverLetters = async () => [{ requestId: R1, current: false, drafted: false }];
    const res = await get("/approvals");
    expect(JSON.parse(res.body).items[0].coverLetter).toBe("changed");
  });

  it("never approves a package with a cover letter in a batch (NS-390)", async () => {
    ports.coverLetters = async (ids) =>
      ids
        .filter((id) => id === R2)
        .map((requestId) => ({ requestId, current: true, drafted: false }));
    const res = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect(JSON.parse(res.body).outcomes[0]).toEqual({
      requestId: R2,
      outcome: "approve_alone_letter",
    });
  });

  it("never approves a package whose cover letter Paul has since removed, even alone (NS-390)", async () => {
    ports.coverLetters = async () => [{ requestId: R1, current: false, drafted: false }];
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect([
      JSON.parse(res.body).outcomes,
      calls.filter((c) => Array.isArray(c) && c[0] === "decide").length,
    ]).toEqual([[{ requestId: R1, outcome: "letter_changed" }], 0]);
  });

  it("approves a package with Paul's current cover letter on its own card (NS-390)", async () => {
    ports.coverLetters = async () => [{ requestId: R1, current: true, drafted: false }];
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect(JSON.parse(res.body).outcomes[0].outcome).toBe("approved");
  });

  it("marks a package whose cover letter Northstar drafted (NS-390 slice 3)", async () => {
    ports.coverLetters = async () => [{ requestId: R1, current: true, drafted: true }];
    const item = JSON.parse((await get("/approvals")).body).items[0];
    expect([item.coverLetter, item.coverLetterDrafted]).toEqual(["current", true]);
  });

  it("approves a package with a drafted letter only once the letter was shown (NS-390 slice 3)", async () => {
    ports.coverLetters = async () => [{ requestId: R1, current: true, drafted: true }];
    const unread = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    lettersRead.mark(R1);
    const read = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect([
      JSON.parse(unread.body).outcomes[0].outcome,
      JSON.parse(read.body).outcomes[0].outcome,
    ]).toEqual(["read_letter_first", "approved"]);
  });

  it("reads an uppercase id as the same request, so no refusal is skipped (NS-390 slice 3)", async () => {
    ports.coverLetters = async (ids) =>
      ids
        .filter((id) => id === R1)
        .map((requestId) => ({ requestId, current: true, drafted: true }));
    const alone = await post("/approvals/decide", {
      requestIds: [R1.toUpperCase()],
      decision: "approve",
    });
    const batch = await post("/approvals/decide", {
      requestIds: [R1.toUpperCase(), R2],
      decision: "approve",
    });
    expect([JSON.parse(alone.body).outcomes, JSON.parse(batch.body).outcomes[0]]).toEqual([
      [{ requestId: R1, outcome: "read_letter_first" }],
      { requestId: R1, outcome: "approve_alone_letter" },
    ]);
  });

  it("turns down a package with a drafted letter without showing it (NS-390 slice 3)", async () => {
    ports.coverLetters = async () => [{ requestId: R1, current: true, drafted: true }];
    const res = await post("/approvals/decide", {
      requestIds: [R1],
      decision: "reject",
      reason: "not this letter",
    });
    expect(JSON.parse(res.body).outcomes[0].outcome).toBe("rejected");
  });

  it("still turns down a package whose cover letter changed (NS-390)", async () => {
    ports.coverLetters = async () => [{ requestId: R1, current: false, drafted: false }];
    const res = await post("/approvals/decide", {
      requestIds: [R1],
      decision: "reject",
      reason: "old letter",
    });
    expect(JSON.parse(res.body).outcomes[0].outcome).toBe("rejected");
  });

  it("names the files a package sends that Paul added, a missing label in plain words (#794 item 11)", async () => {
    ports.extraFiles = async (ids) =>
      ids
        .filter((id) => id === R1)
        .map((requestId) => ({ requestId, labels: ["Transcript", null] }));
    const res = await get("/approvals");
    expect(JSON.parse(res.body).items[0].extraFiles).toEqual([
      "Transcript",
      "A file the job asks for",
    ]);
  });

  it("never approves a package sending files Paul added in a batch (#794 item 11)", async () => {
    ports.extraFiles = async (ids) =>
      ids.filter((id) => id === R2).map((requestId) => ({ requestId, labels: ["Transcript"] }));
    const res = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect(JSON.parse(res.body).outcomes[0]).toEqual({
      requestId: R2,
      outcome: "approve_alone_files",
    });
  });

  it("approves a package sending files Paul added on its own card (#794 item 11)", async () => {
    ports.extraFiles = async () => [{ requestId: R1, labels: ["Transcript"] }];
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect(JSON.parse(res.body).outcomes[0].outcome).toBe("approved");
  });

  it("marks a package whose application was offered the by-hand exit, and no other (#794)", async () => {
    ports.offeredByHand = async (ids) => ids.filter((id) => id === R1);
    const items = JSON.parse((await get("/approvals")).body).items as Record<string, unknown>[];
    expect(
      items.filter((i) => "byHandOffered" in i).map((i) => [i.requestId, i.byHandOffered]),
    ).toEqual([[R1, true]]);
  });

  it("never approves a package whose application was offered the by-hand exit in a batch (#794)", async () => {
    ports.offeredByHand = async (ids) => ids.filter((id) => id === R2);
    const res = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect(JSON.parse(res.body).outcomes[0]).toEqual({
      requestId: R2,
      outcome: "approve_alone_by_hand",
    });
  });

  it("approves a package whose application was offered the by-hand exit on its own card (#794)", async () => {
    ports.offeredByHand = async () => [R1];
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect(JSON.parse(res.body).outcomes[0].outcome).toBe("approved");
  });

  it("fails the queue when it can't tell which applications were offered the by-hand exit (#794)", async () => {
    ports.offeredByHand = async () => {
      throw new Error("db down");
    };
    expect((await get("/approvals")).status).toBe(503);
  });

  it("fails the queue when it can't tell which packages send files Paul added (#794 item 11)", async () => {
    ports.extraFiles = async () => {
      throw new Error("db down");
    };
    expect((await get("/approvals")).status).toBe(503);
  });

  it("fails the queue when it can't tell which packages send a cover letter (NS-390)", async () => {
    ports.coverLetters = async () => {
      throw new Error("db down");
    };
    expect((await get("/approvals")).status).toBe(503);
  });

  it("fails the queue when it can't tell which packages send a rule-banked answer (NS-365)", async () => {
    ports.ruleBankedAnswers = async () => {
      throw new Error("db down");
    };
    expect((await get("/approvals")).status).toBe(503);
  });

  it("approves a package sending a rule-banked answer only on its own, never in a batch (NS-365)", async () => {
    ports.ruleBankedAnswers = async (ids) => ids.filter((id) => id === R2).map(unverified);
    const batch = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    const outcomes = (
      JSON.parse(batch.body) as { outcomes: { requestId: string; outcome: string }[] }
    ).outcomes;
    expect(outcomes.find((o) => o.requestId === R2)?.outcome).toBe("approve_alone_answers");
    expect(calls).toContainEqual(["decide", { requestIds: [R1], decision: "approve" }]);
  });

  it("never sends a Career DNA card to the Gate in a batch of one (NS-525)", async () => {
    ports.cardRequests = async (ids) => ids.filter((id) => id === R1);
    const batch = await post("/approvals/decide", {
      requestIds: [R1],
      decision: "approve",
      batch: true,
    });
    const outcomes = (JSON.parse(batch.body) as { outcomes: { outcome: string }[] }).outcomes;
    expect([
      outcomes.map((o) => o.outcome),
      calls.some((c) => Array.isArray(c) && c[0] === "decide"),
    ]).toEqual([["approve_alone_card"], false]);
  });

  it("never lets a Career DNA card through when the batch's other items were refused (NS-525)", async () => {
    ports.cardRequests = async (ids) => ids.filter((id) => id === R1);
    ports.otherDomainReplies = async (ids) => ids.filter((id) => id === R2);
    await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect(calls.some((c) => Array.isArray(c) && c[0] === "decide")).toBe(false);
  });

  it("answers a Career DNA card the Gate refused in a batch as approve on its own card (NS-525)", async () => {
    ports.decide = async (input) => ({
      ok: true,
      value: input.requestIds.map((requestId) => ({
        requestId,
        result: { ok: false, error: { kind: "NotAlone" } },
      })),
    });
    const batch = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    const outcomes = (
      JSON.parse(batch.body) as { outcomes: { requestId: string; outcome: string }[] }
    ).outcomes;
    expect(outcomes.map((o) => o.outcome)).toEqual(["approve_alone_card", "approve_alone_card"]);
  });

  it("grants batch eligibility only after showing the exact answer and rechecks on revoke", async () => {
    const question = "Tell us about yourself.";
    const text = "I manage a clinic.";
    let locked = false;
    ports.readPackage = async () => [
      { fieldName: "intro", label: question, value: text, editable: true },
    ];
    ports.ruleBankedAnswers = async () => [
      {
        requestId: R1,
        verified: locked,
        offers: [
          { fieldName: "intro", question, text, key: NO_SHA, revision: locked ? R2 : null, locked },
        ],
      },
    ];
    ports.setAnswerLock = async (i) => {
      locked = i.locked;
      return true;
    };
    const set = (locked: boolean) =>
      post("/approvals/answer-locks", { locked, key: NO_SHA, revision: null });
    expect((await set(true)).status).toBe(409);
    const view = await get(`/approvals/package?requestId=${R1}`);
    expect(JSON.parse(view.body).answers[0].lock.locked).toBe(false);
    expect((await set(true)).status).toBe(200);
    expect(calls.some((c) => Array.isArray(c) && c[0] === "decide")).toBe(false);
    expect(JSON.parse((await get("/approvals")).body).items[0].verifiedForBatch).toBe(true);
    const batch = () =>
      post("/approvals/decide", { requestIds: [R1], decision: "approve", batch: true });
    expect(JSON.parse((await batch()).body).outcomes[0].outcome).toBe("approved");
    expect(calls).toContainEqual([
      "decide",
      { requestIds: [R1], decision: "approve", batchRevisions: new Map([[R1, [R2]]]) },
    ]);
    expect((await set(false)).status).toBe(200);
    expect(JSON.parse((await batch()).body).outcomes[0].outcome).toBe("approve_alone_answers");
  });

  it("approves such a package alone only once its answers were served (NS-365)", async () => {
    ports.ruleBankedAnswers = async (ids) => ids.filter((id) => id === R1).map(unverified);
    ports.readPackage = async () => [
      { fieldName: "question_1", label: "Why us?", value: "I like it.", editable: true },
    ];
    const unread = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    const before = JSON.parse(unread.body).outcomes[0]?.outcome;
    const decidedBefore = calls.some((c) => Array.isArray(c) && c[0] === "decide");
    await get(`/approvals/package?requestId=${R1.toUpperCase()}`);
    const read = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect([before, decidedBefore, read.status]).toEqual(["read_answers_first", false, 200]);
    expect(calls).toContainEqual(["decide", { requestIds: [R1], decision: "approve" }]);
  });

  it("still turns down such a package without its answers read (NS-365)", async () => {
    ports.ruleBankedAnswers = async () => [unverified(R1)];
    await post("/approvals/decide", { requestIds: [R1], decision: "reject", reason: "no" });
    expect(calls).toContainEqual([
      "decide",
      { requestIds: [R1], decision: "reject", reason: "no" },
    ]);
  });

  it("approves an any-career-site application only on its own, never in a batch", async () => {
    ports.sites = async (ids) =>
      ids.includes(R2)
        ? [{ requestId: R2, host: "careers.example.com", account: null, oracle: null }]
        : [];
    const batch = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    const outcomes = (
      JSON.parse(batch.body) as { outcomes: { requestId: string; outcome: string }[] }
    ).outcomes;
    expect(outcomes.find((o) => o.requestId === R2)?.outcome).toBe("approve_alone_site");
    expect(calls).toContainEqual(["decide", { requestIds: [R1], decision: "approve" }]);
    calls.length = 0;
    const alone = await post("/approvals/decide", { requestIds: [R2], decision: "approve" });
    expect([alone.status, calls]).toEqual([
      200,
      [["decide", { requestIds: [R2], decision: "approve" }]],
    ]);
  });

  it("sends a long host whole, never cut like posting text", async () => {
    const long = `careers.globex.com.${"a".repeat(220)}.example`;
    ports.readGenericPackage = async () => ({ ...VIEW, host: long });
    const found = await get(`/approvals/generic-package?requestId=${R1}`);
    expect(JSON.parse(found.body).host).toBe(long);
  });

  it("never approves one whose site can't be shown, even on its own", async () => {
    ports.sites = async () => [{ requestId: R1, host: null, account: null, oracle: null }];
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect([JSON.parse(res.body).outcomes, calls]).toEqual([
      [{ requestId: R1, outcome: "missing_package" }],
      [],
    ]);
  });

  it("refuses to show a generic package without a session", async () => {
    ports.readGenericPackage = async () => VIEW;
    expect((await get(`/approvals/generic-package?requestId=${R1}`, {})).status).toBe(401);
  });
});

describe("application packages in the queue (NS-203 slice 5)", () => {
  const ANSWERS = [
    { fieldName: "question_1", label: "Why us?", value: "I like what you build.", editable: true },
    { fieldName: "question_2", label: "Relocate?", value: "Yes", editable: false },
  ];

  it("shows a waiting package's answers field by field, and 404 for none", async () => {
    ports.readPackage = async (id) => (id === R1 ? ANSWERS : null);
    const found = await get(`/approvals/package?requestId=${R1}`);
    const none = await get(`/approvals/package?requestId=${R2}`);
    expect([found.status, JSON.parse(found.body), none.status]).toEqual([
      200,
      { answers: ANSWERS },
      404,
    ]);
  });

  it("refuses to show a package or edit one without a session", async () => {
    ports.readPackage = async () => ANSWERS;
    const fields = { question_1: "New." };
    const edit = await post("/approvals/edit-package", { requestId: R1, fields }, false);
    const read = await get(`/approvals/package?requestId=${R1}`, {});
    expect([read.status, edit.status]).toEqual([401, 401]);
  });

  it("passes Paul's edited answers to the Gate and answers with the new request", async () => {
    const fields = { question_1: "I like what your team builds." };
    const res = await post("/approvals/edit-package", { requestId: R1, fields });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { requestId: R2 },
      [["editPackage", { requestId: R1, fields }]],
    ]);
  });

  it("answers 409 not_pending for a package that no longer waits", async () => {
    const res = await post("/approvals/edit-package", {
      requestId: D1,
      fields: { question_1: "New." },
    });
    expect([res.status, JSON.parse(res.body).error]).toEqual([409, "not_pending"]);
  });

  it("refuses an empty value without reaching the Gate", async () => {
    const res = await post("/approvals/edit-package", {
      requestId: R1,
      fields: { question_1: "" },
    });
    expect([res.status, calls]).toEqual([400, []]);
  });

  it("takes an edit larger than the default body cap, holding two full answers", async () => {
    const fields = { question_1: "a".repeat(10_000), question_2: "b".repeat(10_000) };
    const res = await post("/approvals/edit-package", { requestId: R1, fields });
    expect([res.status, calls]).toEqual([200, [["editPackage", { requestId: R1, fields }]]]);
  });
});

describe("an answer draft in the queue (NS-281 slice 3b)", () => {
  const STORED = {
    canonicalId: "why-this-company",
    kind: "company_specific" as const,
    shortText: "I led a billing migration and want to do that work here.",
    longText: null,
    storyCount: 1,
    atomCount: 2,
  };

  it("shows the question in the canon's words, the texts and cite counts, and 404 for none", async () => {
    ports.readAnswer = async (id) => (id === R1 ? STORED : null);
    const found = await get(`/approvals/answer?requestId=${R1}`);
    const none = await get(`/approvals/answer?requestId=${R2}`);
    expect([found.status, JSON.parse(found.body), none.status]).toEqual([
      200,
      {
        question: "Why do you want to work at the company?",
        kind: "company_specific",
        shortText: STORED.shortText,
        longText: null,
        storyCount: 1,
        atomCount: 2,
      },
      404,
    ]);
  });

  it("says when Paul wrote the answer himself (NS-341)", async () => {
    ports.readAnswer = async () => ({ ...STORED, storyCount: 0, atomCount: 0, writtenByYou: true });
    const res = await get(`/approvals/answer?requestId=${R1}`);
    expect(JSON.parse(res.body)).toEqual({
      question: "Why do you want to work at the company?",
      kind: "company_specific",
      shortText: STORED.shortText,
      longText: null,
      storyCount: 0,
      atomCount: 0,
      writtenByYou: true,
    });
  });

  it("shows the employer's own question for an answer for this application only (NS-374 item 10)", async () => {
    ports.readAnswer = async () => ({
      ...STORED,
      canonicalId: "field-0123456789abcdef",
      kind: "this_application",
      // A hidden right-to-left mark the page must never show.
      question: "What would you change\u200f about our onboarding?",
    });
    const res = await get(`/approvals/answer?requestId=${R1}`);
    expect(JSON.parse(res.body)).toMatchObject({
      question: "What would you change about our onboarding?",
      kind: "this_application",
    });
  });

  it("refuses to show an answer without a session", async () => {
    ports.readAnswer = async () => STORED;
    expect((await get(`/approvals/answer?requestId=${R1}`, {})).status).toBe(401);
  });

  it("never approves an answer with no stored draft, and still decides the rest", async () => {
    ports.missingAnswers = async (ids) => ids.filter((id) => id === R2);
    const res = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect([
      JSON.parse(res.body).outcomes.map((o: { requestId: string; outcome: string }) => [
        o.requestId,
        o.outcome,
      ]),
      calls.filter((c) => Array.isArray(c) && c[0] === "decide"),
    ]).toEqual([
      [
        [R2, "missing_answer"],
        [R1, "approved"],
      ],
      [["decide", { requestIds: [R1], decision: "approve" }]],
    ]);
  });

  it("still lets Paul reject an answer with no draft, to clear it", async () => {
    let asked = false;
    ports.missingAnswers = async (ids) => {
      asked = true;
      return ids;
    };
    const res = await post("/approvals/decide", {
      requestIds: [R1],
      decision: "reject",
      reason: "Nothing to bank",
    });
    expect([asked, JSON.parse(res.body).outcomes[0].outcome]).toEqual([false, "rejected"]);
  });

  it("never approves a package Paul can't see in the Queue, and still decides the rest", async () => {
    ports.missingPackages = async (ids) => ids.filter((id) => id === R2);
    const res = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect([
      JSON.parse(res.body).outcomes.map((o: { requestId: string; outcome: string }) => [
        o.requestId,
        o.outcome,
      ]),
      calls.filter((c) => Array.isArray(c) && c[0] === "decide"),
    ]).toEqual([
      [
        [R2, "missing_package"],
        [R1, "approved"],
      ],
      [["decide", { requestIds: [R1], decision: "approve" }]],
    ]);
  });

  it("still lets Paul reject a package he can't see, to clear it", async () => {
    let asked = false;
    ports.missingPackages = async (ids) => {
      asked = true;
      return ids;
    };
    const res = await post("/approvals/decide", {
      requestIds: [R1],
      decision: "reject",
      reason: "Can't see it",
    });
    expect([asked, JSON.parse(res.body).outcomes[0].outcome]).toEqual([false, "rejected"]);
  });
});

describe("an answer is approved only once its text was shown (#794 audit M1)", () => {
  const STORED = {
    canonicalId: "why-this-company",
    kind: "company_specific" as const,
    shortText: "I led a billing migration and want to do that work here.",
    longText: null,
    storyCount: 1,
    atomCount: 2,
  };
  const decided = () => calls.filter((c) => Array.isArray(c) && c[0] === "decide");
  const outcomesOf = (body: string) =>
    (JSON.parse(body) as { outcomes: { requestId: string; outcome: string }[] }).outcomes;

  it("refuses an answer whose text this server never served, reaching nothing", async () => {
    ports.answerRequests = async (ids) => ids.filter((id) => id === R1);
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect([outcomesOf(res.body), decided()]).toEqual([
      [{ requestId: R1, outcome: "read_answer_first" }],
      [],
    ]);
  });

  it("approves it once Show the answer served its text, whatever the id's case", async () => {
    ports.answerRequests = async (ids) => ids.filter((id) => id === R1);
    // The store answers for any case of the id, as the database's uuid does.
    ports.readAnswer = async (id) => (id.toLowerCase() === R1 ? STORED : null);
    await get(`/approvals/answer?requestId=${R1.toUpperCase()}`);
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect([res.status, decided()]).toEqual([
      200,
      [["decide", { requestIds: [R1], decision: "approve" }]],
    ]);
  });

  it("passes only the shown answers of a batch to the Gate", async () => {
    ports.answerRequests = async (ids) => ids;
    ports.readAnswer = async (id) => (id === R1 ? STORED : null);
    await get(`/approvals/answer?requestId=${R1}`);
    const res = await post("/approvals/decide", { requestIds: [R1, R2], decision: "approve" });
    expect([outcomesOf(res.body)[0], decided()]).toEqual([
      { requestId: R2, outcome: "read_answer_first" },
      [["decide", { requestIds: [R1], decision: "approve" }]],
    ]);
  });

  it("marks nothing read for an answer it couldn't find", async () => {
    ports.answerRequests = async (ids) => ids;
    await get(`/approvals/answer?requestId=${R2}`);
    const res = await post("/approvals/decide", { requestIds: [R2], decision: "approve" });
    expect(outcomesOf(res.body)).toEqual([{ requestId: R2, outcome: "read_answer_first" }]);
  });

  it("still turns down an answer whose text was never shown", async () => {
    ports.answerRequests = async (ids) => ids;
    await post("/approvals/decide", { requestIds: [R1], decision: "reject", reason: "no" });
    expect(decided()).toEqual([["decide", { requestIds: [R1], decision: "reject", reason: "no" }]]);
  });
});

// An outreach note is approved only once this server showed it (NS-538, ADR-0085 item 2).
describe("POST /approvals/decide for an outreach note (NS-538)", () => {
  const decided = () => calls.filter((c) => Array.isArray(c) && c[0] === "decide");
  const outcomesOf = (body: string) =>
    (JSON.parse(body) as { outcomes: { requestId: string; outcome: string }[] }).outcomes;

  it("refuses a note this server never showed, reaching nothing", async () => {
    ports.outreachRequests = async (ids) => ids.filter((id) => id === R1);
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect([outcomesOf(res.body), decided()]).toEqual([
      [{ requestId: R1, outcome: "read_note_first" }],
      [],
    ]);
  });

  it("approves it once the note was shown", async () => {
    ports.outreachRequests = async (ids) => ids.filter((id) => id === R1);
    notesRead.mark(R1);
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect([res.status, decided()]).toEqual([
      200,
      [["decide", { requestIds: [R1], decision: "approve" }]],
    ]);
  });

  it("still turns down a note that was never shown", async () => {
    ports.outreachRequests = async (ids) => ids;
    await post("/approvals/decide", { requestIds: [R1], decision: "reject", reason: "no" });
    expect(decided()).toEqual([["decide", { requestIds: [R1], decision: "reject", reason: "no" }]]);
  });
});

// Approving one application from its notification's page (NS-325, ADR-0041).
describe("POST /approvals/approve", () => {
  const decides = () => calls.filter((c) => Array.isArray(c) && c[0] === "decide");

  it("approves exactly the one pending application package and says when it takes effect", async () => {
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body), decides()]).toEqual([
      200,
      { decisionId: D1, effectiveAt: LATER.toISOString() },
      [["decide", { requestIds: [R1], decision: "approve" }]],
    ]);
  });

  it("refuses a request that isn't a pending application package, deciding nothing", async () => {
    const res = await post("/approvals/approve", { requestId: R2 });
    expect([res.status, JSON.parse(res.body).error, decides().length]).toEqual([
      404,
      "not_pending",
      0,
    ]);
  });

  it("reads the kind from storage: a pending reply can't be approved here", async () => {
    ports.list = async (kind) =>
      kind === "application_package"
        ? []
        : [{ requestId: R1, kind: "email_reply", subject: "s", requestedAt: T, edited: false }];
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, decides().length]).toEqual([404, 0]);
  });

  it("refuses a package with nothing stored to show, deciding nothing", async () => {
    ports.missingPackages = async () => [R1];
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body).error, decides().length]).toEqual([
      409,
      "missing_package",
      0,
    ]);
  });

  it("sends an application for a site's own form to To approve, which names the site, deciding nothing", async () => {
    ports.sites = async () => [
      { requestId: R1, host: "careers.example.com", account: null, oracle: null },
    ];
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body).error, decides().length]).toEqual([
      409,
      "approve_in_queue",
      0,
    ]);
  });

  it("sends a package with a rule-banked answer to To approve, which shows its answers, deciding nothing (NS-365)", async () => {
    ports.ruleBankedAnswers = async () => [unverified(R1)];
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body).error, decides().length]).toEqual([
      409,
      "approve_in_queue",
      0,
    ]);
  });

  it("sends a package with Paul's cover letter to To approve, which shows it, deciding nothing (NS-390)", async () => {
    ports.coverLetters = async () => [{ requestId: R1, current: true, drafted: false }];
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body).error, decides().length]).toEqual([
      409,
      "approve_in_queue",
      0,
    ]);
  });

  it("sends a package with files Paul added to To approve, which names them, deciding nothing (#794 item 11)", async () => {
    ports.extraFiles = async () => [{ requestId: R1, labels: ["Transcript"] }];
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body).error, decides().length]).toEqual([
      409,
      "approve_in_queue",
      0,
    ]);
  });

  it("sends a package whose application was offered the by-hand exit to To approve, deciding nothing (#794)", async () => {
    ports.offeredByHand = async () => [R1];
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body).error, decides().length]).toEqual([
      409,
      "approve_in_queue",
      0,
    ]);
  });

  it("says already decided when a decision landed meanwhile", async () => {
    ports.list = async () => [
      { requestId: R2, kind: "application_package", subject: "s", requestedAt: T, edited: false },
    ];
    const res = await post("/approvals/approve", { requestId: R2 });
    expect([res.status, JSON.parse(res.body).error]).toEqual([409, "already_decided"]);
  });

  it("says not pending when the request was withdrawn meanwhile, by an edit or a closed posting", async () => {
    ports.decide = async (input) => ({
      ok: true,
      value: input.requestIds.map((requestId) => ({
        requestId,
        result: { ok: false, error: { kind: "Withdrawn" } },
      })),
    });
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body).error]).toEqual([404, "not_pending"]);
  });

  it("answers 503 and decides nothing when storage can't be read", async () => {
    ports.list = async () => {
      throw new Error("database down");
    };
    const res = await post("/approvals/approve", { requestId: R1 });
    expect([res.status, JSON.parse(res.body).error, decides().length]).toEqual([
      503,
      "unavailable",
      0,
    ]);
  });

  it("needs a session, one lowercase id, and never takes a list", async () => {
    const statuses = [
      (await post("/approvals/approve", { requestId: R1 }, false)).status,
      (await post("/approvals/approve", { requestId: R1.toUpperCase() })).status,
      (await post("/approvals/approve", { requestId: [R1, R2] })).status,
    ];
    expect([statuses, decides().length]).toEqual([[401, 400, 400], 0]);
  });
});

describe("ticking later-page values on a general filler package (NS-162 slice 3)", () => {
  const ID = "setting:needs_sponsorship:";

  it("lists the values Paul may tick, with each question and its text's SHA-256, and 404 for no generic package", async () => {
    const found = await get(`/approvals/generic-package/tickable?requestId=${R1}`);
    const none = await get(`/approvals/generic-package/tickable?requestId=${R2}`);
    expect([found.status, JSON.parse(found.body), none.status]).toEqual([
      200,
      {
        tickable: [
          {
            id: ID,
            question: "Will you now or in the future require visa sponsorship?",
            value: "No",
            sha: NO_SHA,
          },
        ],
      },
      404,
    ]);
  });

  const TICK = { id: ID, sha: NO_SHA };

  it("passes Paul's ticks, each an id and the text's SHA-256, to the Gate and answers with the new request", async () => {
    const res = await post("/approvals/tick-later", { requestId: R1, ticks: [TICK] });
    expect([res.status, JSON.parse(res.body), calls]).toEqual([
      200,
      { requestId: R2 },
      [["tickLater", { requestId: R1, ticks: [TICK] }]],
    ]);
  });

  it("answers 409 not_pending for a package that no longer waits", async () => {
    const res = await post("/approvals/tick-later", { requestId: D1, ticks: [TICK] });
    expect([res.status, JSON.parse(res.body).error]).toEqual([409, "not_pending"]);
  });

  it("refuses no ticks, or a tick with no proper SHA-256, without reaching the Gate", async () => {
    const none = await post("/approvals/tick-later", { requestId: R1, ticks: [] });
    const noSha = await post("/approvals/tick-later", {
      requestId: R1,
      ticks: [{ id: ID, sha: "x" }],
    });
    expect([none.status, noSha.status, calls]).toEqual([400, 400, []]);
  });

  it("refuses to list or tick without a session", async () => {
    const list = await get(`/approvals/generic-package/tickable?requestId=${R1}`, {});
    const tick = await post("/approvals/tick-later", { requestId: R1, ticks: [TICK] }, false);
    expect([list.status, tick.status]).toEqual([401, 401]);
  });
});

describe("GET /approvals/auto-approved (NS-416)", () => {
  it("lists what a rule approved with its job, window and which rule", async () => {
    ports.autoApproved = async () => [
      { requestId: R1, decisionId: D1, ruleName: "Your profile only", effectiveAt: LATER },
    ];
    ports.names = async () => new Map([[R1, { jobTitle: "Backend Engineer", company: "Globex" }]]);
    const res = await get("/approvals/auto-approved");
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      {
        items: [
          {
            requestId: R1,
            decisionId: D1,
            byProfileRule: true,
            effectiveAt: LATER.toISOString(),
            jobTitle: "Backend Engineer",
            company: "Globex",
          },
        ],
      },
    ]);
  });

  it("never names Paul's own rule, only whether it was the built-in one", async () => {
    ports.autoApproved = async () => [
      { requestId: R1, decisionId: D1, ruleName: "my secret rule", effectiveAt: LATER },
    ];
    const res = await get("/approvals/auto-approved");
    expect(res.body.includes("my secret rule")).toBe(false);
  });

  it("answers 503 when it can't be read, never an empty list", async () => {
    ports.autoApproved = async () => {
      throw new Error("down");
    };
    const res = await get("/approvals/auto-approved");
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("answers 401 without a session", async () => {
    const res = await get("/approvals/auto-approved", {});
    expect(res.status).toBe(401);
  });
});

describe("GET /approvals: why each request needs Paul (NS-419)", () => {
  it("names the reasons from the stored facts and the card's own flags, riskiest first", async () => {
    ports.requestFacts = async () =>
      new Map([[R1, { formSeenBefore: false, adapter: "known" as const, newWrittenAnswers: 2 }]]);
    ports.coverLetters = async () => [{ requestId: R1, current: true, drafted: true }];
    const res = await get("/approvals");
    const item = JSON.parse(res.body).items[0];
    expect([item.needs, item.newAnswers]).toEqual([
      ["drafted_letter", "new_form", "new_answers"],
      2,
    ]);
  });

  it("still lists the queue when the stored facts can't be read", async () => {
    ports.requestFacts = async () => {
      throw new Error("down");
    };
    const res = await get("/approvals");
    expect([res.status, JSON.parse(res.body).items[0].needs]).toEqual([200, ["facts_unknown"]]);
  });
});

describe("GET /approvals: a reworded resume (NS-422)", () => {
  it("says a package waits because Claude reworded its resume", async () => {
    ports.rewordedResumes = async (ids) => ids;
    const res = await get("/approvals");
    expect(JSON.parse(res.body).items[0].needs).toEqual(["reworded_resume", "facts_unknown"]);
  });

  it("still lists the queue when that can't be read", async () => {
    ports.rewordedResumes = async () => {
      throw new Error("down");
    };
    const res = await get("/approvals");
    expect([res.status, JSON.parse(res.body).items[0].needs]).toEqual([200, ["facts_unknown"]]);
  });
});

describe("GET /approvals: which cards are urgent (NS-421)", () => {
  it("marks an application for a posting under a day old, with its fit", async () => {
    const posted = new Date(Date.now() - 3 * 60 * 60 * 1000);
    ports.urgency = async () => new Map([[R1, { kind: "posting" as const, at: posted, fit: 88 }]]);
    const res = await get("/approvals");
    expect(JSON.parse(res.body).items[0].urgency).toEqual({
      reason: "fresh_posting",
      at: posted.toISOString(),
      fit: 88,
    });
  });

  it("marks nothing urgent for a posting older than a day", async () => {
    const posted = new Date(Date.now() - 30 * 60 * 60 * 1000);
    ports.urgency = async () => new Map([[R1, { kind: "posting" as const, at: posted, fit: 88 }]]);
    const res = await get("/approvals");
    expect(JSON.parse(res.body).items[0].urgency).toBeNull();
  });

  it("still lists the queue when the stored times can't be read", async () => {
    ports.urgency = async () => {
      throw new Error("down");
    };
    const res = await get("/approvals");
    expect([res.status, JSON.parse(res.body).items[0].urgency]).toEqual([200, null]);
  });
});

describe("POST /approvals/decide: cards chosen together (NS-419)", () => {
  it("refuses one other-domain reply sent as a batch, as it would two", async () => {
    ports.otherDomainReplies = async (ids) => ids;
    const res = await post("/approvals/decide", {
      requestIds: [R1],
      decision: "approve",
      batch: true,
    });
    expect(JSON.parse(res.body).outcomes).toEqual([{ requestId: R1, outcome: "approve_alone" }]);
  });

  it("approves one card Paul opened, sent without the batch mark", async () => {
    ports.otherDomainReplies = async (ids) => ids;
    const res = await post("/approvals/decide", { requestIds: [R1], decision: "approve" });
    expect(JSON.parse(res.body).outcomes[0].outcome).toBe("approved");
  });
});
