import { createServer, type Server } from "node:http";
import { fieldAnswerId, greenhouseSelectionId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";
import {
  namesCompany,
  type TypedAnswerPorts,
  typedAnswerEndpoints,
  type WaitingQuestion,
} from "./typed-answers.js";

// Answers Paul types for the questions an application stopped at (NS-341) over a real http server,
// the pipeline's reader and the Gate faked. Synthetic text only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";
const APP = "00000000-0000-4000-8000-0000000000a1";

const WHY: WaitingQuestion = {
  fieldName: "question_7",
  canonicalId: "why-this-company",
  question: "Why do you want to work at the company?",
  maxLength: 40,
  confidence: 0.9,
  kind: "company_specific",
};
const UNKNOWN_KIND: WaitingQuestion = {
  ...WHY,
  fieldName: "question_8",
  canonicalId: "something-else",
  kind: null,
};

let drafts: Awaited<ReturnType<NonNullable<TypedAnswerPorts["drafts"]>>>;
let savedAnswers: Awaited<ReturnType<NonNullable<TypedAnswerPorts["saved"]>>>;
let wakeCalls: string[];
let wakeFails: boolean;
let saveCalls: unknown[];
let review: NonNullable<TypedAnswerPorts["review"]>;
let server: Server;
let cookie: string;
let questions: WaitingQuestion[];
let waiting: Set<string>;
let filed: unknown[];
let missing: { field: string; reason: "no_setting" | "no_qualifier" | "form_mismatch" }[];

beforeEach(async () => {
  questions = [WHY, UNKNOWN_KIND];
  waiting = new Set();
  filed = [];
  missing = [];
  drafts = [];
  savedAnswers = [];
  wakeCalls = [];
  wakeFails = false;
  saveCalls = [];
  review = async () => true;
  const ports: TypedAnswerPorts = {
    saved: async () => savedAnswers,
    saveNow: async (input) => {
      saveCalls.push(input);
      const answer = {
        answerId: "00000000-0000-4000-8000-0000000000b2",
        fieldName: input.fieldName,
        canonicalId: input.canonicalId,
        question: input.question,
        text: input.text,
      };
      savedAnswers = [answer];
      return answer;
    },
    wake: async (id) => {
      wakeCalls.push(id);
      if (wakeFails) throw new Error("offline");
      return true;
    },
    drafts: async () => drafts,
    review: async (input) => review(input),
    questions: async (id) => (id === APP ? questions : []),
    waiting: async () => waiting,
    settings: async (id) => {
      if (id !== APP) return [];
      if (missing.some((m) => m.field === "boom")) throw new Error("ReadFailed");
      return missing;
    },
    company: async () => "Example Corp",
    file: async (input) => {
      filed.push(input);
      return { ok: true };
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on("request", createApi({ config, sessions, extra: typedAnswerEndpoints(ports) }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: `/applications/questions?id=${APP}`,
    headers: withCookie ? { cookie } : {},
  });

const save = (body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path: "/applications/answer",
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("typed answers (NS-341)", () => {
  it("refuses both routes without Paul's session and files nothing", async () => {
    const results = [
      (await get(false)).status,
      (await save({ applicationId: APP, fieldName: "question_7", text: "Hi" }, false)).status,
    ];
    expect([results, filed]).toEqual([[401, 401], []]);
  });

  it("lists the questions with a known kind in their own wording, marking one already waiting", async () => {
    waiting = new Set(["why-this-company"]);
    expect(JSON.parse((await get()).body)).toEqual({
      saved: [],
      questions: [
        {
          fieldName: "question_7",
          confirmationVersion: fieldAnswerId(WHY.fieldName, WHY.question),
          question: "Why do you want to work at the company?",
          maxLength: 40,
          waiting: true,
        },
      ],
    });
  });

  it("names the factual answers the form waits on, by key and why (#794)", async () => {
    missing = [
      { field: "willing_to_relocate", reason: "no_setting" },
      { field: "work_authorization", reason: "no_qualifier" },
    ];
    expect(JSON.parse((await get()).body).settings).toEqual([
      { field: "willing_to_relocate", reason: "no_setting" },
      { field: "work_authorization", reason: "no_qualifier" },
    ]);
  });

  it("answers 503 when the missing answers can't be read, never an empty list", async () => {
    missing = [{ field: "boom", reason: "no_setting" }];
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([503, { error: "unavailable" }]);
  });

  it("files Paul's trimmed answer with the question read on the server", async () => {
    const res = await save({ applicationId: APP, fieldName: "question_7", text: "  I like it.  " });
    expect([res.status, JSON.parse(res.body), filed]).toEqual([
      200,
      { status: "filed" },
      [
        {
          applicationId: APP,
          fieldName: "question_7",
          canonicalId: "why-this-company",
          kind: "company_specific",
          confidence: 0.9,
          text: "I like it.",
        },
      ],
    ]);
  });

  it("refuses a field the application isn't waiting on, or one with no known kind", async () => {
    const other = await save({ applicationId: APP, fieldName: "question_99", text: "Hi" });
    const unknown = await save({ applicationId: APP, fieldName: "question_8", text: "Hi" });
    expect([other.status, JSON.parse(other.body), unknown.status, filed]).toEqual([
      404,
      { error: "not_waiting" },
      404,
      [],
    ]);
  });

  it("refuses an empty answer and one over the form's limit, by code only", async () => {
    const empty = await save({ applicationId: APP, fieldName: "question_7", text: "   " });
    const long = await save({ applicationId: APP, fieldName: "question_7", text: "x".repeat(41) });
    expect([JSON.parse(empty.body), JSON.parse(long.body), filed]).toEqual([
      { error: "invalid:empty" },
      { error: "invalid:too_long" },
      [],
    ]);
  });

  it("refuses an answer that names the company, which would reach other companies' forms", async () => {
    const named = await save({
      applicationId: APP,
      fieldName: "question_7",
      text: "I want to join example corp.",
    });
    const slot = await save({
      applicationId: APP,
      fieldName: "question_7",
      text: "I want to join {company}.",
    });
    expect([named.status, JSON.parse(named.body), slot.status, filed.length]).toEqual([
      400,
      { error: "invalid:names_company" },
      200,
      1,
    ]);
  });

  it("finds the company's name only as a whole word", () => {
    expect([
      namesCompany("Acme's tools", "Acme"),
      namesCompany("I like Acmeville", "Acme"),
      namesCompany("anything", null),
    ]).toEqual([true, false, false]);
  });

  it("refuses a save that lost the race to another for the same question", async () => {
    const ports: TypedAnswerPorts = {
      saved: async () => savedAnswers,
      saveNow: async (input) => {
        saveCalls.push(input);
        const answer = {
          answerId: "00000000-0000-4000-8000-0000000000b2",
          fieldName: input.fieldName,
          canonicalId: input.canonicalId,
          question: input.question,
          text: input.text,
        };
        savedAnswers = [answer];
        return answer;
      },
      wake: async (id) => {
        wakeCalls.push(id);
        if (wakeFails) throw new Error("offline");
        return true;
      },
      drafts: async () => drafts,
      review: async (input) => review(input),
      questions: async () => [WHY],
      waiting: async () => new Set(),
      company: async () => null,
      file: async () => ({ ok: false, code: "AlreadyWaiting" }),
    };
    await new Promise<void>((done) => server.close(() => done()));
    server = createServer();
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const sessions = createSessions(() => 0);
    cookie = `ns_session=${sessions.open().token}`;
    const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
    server.on("request", createApi({ config, sessions, extra: typedAnswerEndpoints(ports) }));
    const res = await save({ applicationId: APP, fieldName: "question_7", text: "Hi" });
    expect([res.status, JSON.parse(res.body)]).toEqual([409, { error: "already_waiting" }]);
  });

  it("refuses a second answer while one already waits for the question", async () => {
    waiting = new Set(["why-this-company"]);
    const res = await save({ applicationId: APP, fieldName: "question_7", text: "Hi" });
    expect([res.status, JSON.parse(res.body), filed]).toEqual([
      409,
      { error: "already_waiting" },
      [],
    ]);
  });
});

describe("typed answers for this application only (NS-374 item 10)", () => {
  // The employer's own question, with a hidden right-to-left mark the page must never show.
  const ASKED = "What would you change‏ about our onboarding?";
  const FIELD: WaitingQuestion = {
    fieldName: "question_88",
    canonicalId: "field-0123456789abcdef",
    question: ASKED,
    maxLength: 300,
    confidence: 0,
    kind: "this_application",
  };

  it("lists the job's own question, hidden characters removed, once its draft was turned down", async () => {
    questions = [FIELD];
    expect(JSON.parse((await get()).body)).toEqual({
      saved: [],
      questions: [
        {
          fieldName: "question_88",
          confirmationVersion: fieldAnswerId(FIELD.fieldName, FIELD.question),
          question: "What would you change about our onboarding?",
          maxLength: 300,
          waiting: false,
        },
      ],
    });
  });

  it("lists the employer's choices and refuses a value outside that list", async () => {
    questions = [{ ...FIELD, question: "Can you work on site?", options: ["Yes", "No"] }];
    expect(JSON.parse((await get()).body).questions).toMatchObject([
      {
        fieldName: FIELD.fieldName,
        question: "Can you work on site?",
        options: ["Yes", "No"],
        choiceVersion: FIELD.canonicalId,
      },
    ]);
    const input = {
      applicationId: APP,
      fieldName: FIELD.fieldName,
      choiceVersion: FIELD.canonicalId,
    };
    expect((await save({ ...input, text: "Maybe" })).status).toBe(400);
    expect(
      (await save({ ...input, text: "No", choiceVersion: "field-aaaaaaaaaaaaaaaa" })).status,
    ).toBe(409);
    expect(filed).toEqual([]);
    expect((await save({ ...input, text: "No" })).status).toBe(200);
    expect(filed).toMatchObject([{ kind: "this_application", text: "No" }]);
  });

  it("names blocked fields without allowing a save to them", async () => {
    questions = [{ ...FIELD, kind: null, unavailableReason: "kind_mismatch" }];
    expect(JSON.parse((await get()).body)).toEqual({
      saved: [],
      questions: [],
      blockedFields: [
        {
          fieldName: FIELD.fieldName,
          question: "What would you change about our onboarding?",
          reason: "kind_mismatch",
        },
      ],
    });
    expect(
      (await save({ applicationId: APP, fieldName: FIELD.fieldName, text: "No" })).status,
    ).toBe(404);
    expect(filed).toEqual([]);
  });

  it("files Paul's answer for this application with the job's question as asked, company named or not", async () => {
    questions = [FIELD];
    const res = await save({
      applicationId: APP,
      fieldName: "question_88",
      text: "At Example Corp I would add a first-week checklist.",
    });
    expect([res.status, filed]).toEqual([
      200,
      [
        {
          applicationId: APP,
          fieldName: "question_88",
          canonicalId: "field-0123456789abcdef",
          kind: "this_application",
          question: ASKED,
          confidence: 0,
          text: "At Example Corp I would add a first-week checklist.",
        },
      ],
    ]);
  });
});

const REQUEST = "00000000-0000-4000-8000-0000000000b1";
const DECISION = "00000000-0000-4000-8000-0000000000c1";
it("reports approval only after reading the matching saved decision", async () => {
  const effectiveAt = new Date("2026-11-28T07:03:14.789Z");
  drafts = [
    { canonicalId: WHY.canonicalId, requestId: REQUEST, text: "My answer", approved: false },
  ];
  const input = {
    applicationId: APP,
    fieldName: WHY.fieldName,
    text: "My answer",
    requestId: REQUEST,
    approve: true,
  };
  expect((await save(input)).status).toBe(503);
  expect(JSON.parse((await get()).body).questions[0].approval).toBeUndefined();
  review = async () => {
    const draft = drafts[0];
    if (!draft) throw new Error("missing fixture");
    drafts[0] = { ...draft, approved: true, decisionId: DECISION, effective: false, effectiveAt };
    return true;
  };
  const saved = await save(input);
  expect(saved.status).toBe(200);
  expect(JSON.parse(saved.body)).toEqual({
    status: "approved",
    requestId: REQUEST,
    decisionId: DECISION,
    effective: false,
    effectiveAt: effectiveAt.toISOString(),
  });
  expect(JSON.parse((await get()).body).questions[0].approval).toEqual({
    decisionId: DECISION,
    effective: false,
    effectiveAt: effectiveAt.toISOString(),
  });
  const approved = drafts[0];
  if (!approved) throw new Error("missing fixture");
  approved.effective = true;
  expect(JSON.parse((await get()).body).questions[0].approval.effective).toBe(true);
  review = async () => false;
  expect((await save(input)).status).toBe(409);
});

describe("checkbox answers scoped to one application", () => {
  const fieldName = "question_90[]";
  const question = "Which schedules can you work?";
  const options = ["Morning", "Afternoon", "Evening"];
  const version = greenhouseSelectionId(fieldName, question, options);
  const item: WaitingQuestion = {
    fieldName,
    question,
    options,
    multiple: true,
    kind: "this_application",
    canonicalId: version,
    confidence: 0,
    maxLength: null,
  };
  const answer = {
    applicationId: APP,
    fieldName,
    text: "Morning\nEvening",
    choiceVersion: version,
    confirmationVersion: version,
    saveNow: true,
  };
  beforeEach(() => {
    questions = [item];
  });

  it("returns the version and exact selections and asks the worker to retry after saving", async () => {
    const response = await save(answer);
    expect(response.status).toBe(200);
    expect(JSON.parse((await get()).body).questions).toMatchObject([
      {
        question,
        multiple: true,
        options,
        choiceVersion: version,
        confirmationVersion: version,
        savedAnswer: { fieldName, canonicalId: version, text: answer.text },
      },
    ]);
    expect(wakeCalls).toEqual([APP]);
    expect(filed).toEqual([]);
  });

  it("rejects missing, repeated, altered or reordered labels without saving or waking", async () => {
    for (const text of [
      "",
      "Morning\nMorning",
      "Evening\nMorning",
      "Morning\nOther",
      " Morning",
      "Morning\n",
      "Morning\r\nEvening",
    ]) {
      expect((await save({ ...answer, text })).status).toBe(400);
    }
    expect((await save({ ...answer, choiceVersion: undefined })).status).toBe(409);
    const changed = [...options, "Weekend"];
    questions = [
      {
        ...item,
        options: changed,
        canonicalId: greenhouseSelectionId(fieldName, question, changed),
      },
    ];
    expect((await save(answer)).status).toBe(409);
    expect([saveCalls, wakeCalls, filed]).toEqual([[], [], []]);
  });

  it("does not let a client turn one choice into several or use the answer bank", async () => {
    const single = { ...item };
    delete single.multiple;
    questions = [single];
    expect((await save({ ...answer, multiple: true })).status).toBe(400);
    questions = [{ ...item, kind: "reusable_narrative" }];
    expect((await save(answer)).status).toBe(404);
    expect([saveCalls, wakeCalls, filed]).toEqual([[], [], []]);
  });
});

describe("confirmed application input takes effect now", () => {
  const body = () => ({
    applicationId: APP,
    fieldName: WHY.fieldName,
    text: "My own answer",
    saveNow: true,
    confirmationVersion: fieldAnswerId(WHY.fieldName, WHY.question),
  });
  it("saves and reads back exact input before requesting the worker", async () => {
    const res = await save(body());
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({
      status: "saved",
      startedNow: true,
      answer: { text: "My own answer" },
    });
    expect(JSON.parse((await get()).body).saved).toEqual(savedAnswers);
    expect(wakeCalls).toEqual([APP]);
    expect(filed).toEqual([]);
  });
  it("keeps the saved result when immediate worker start fails", async () => {
    wakeFails = true;
    const res = await save(body());
    expect(JSON.parse(res.body)).toMatchObject({ status: "saved", startedNow: false });
    expect(savedAnswers[0]?.text).toBe("My own answer");
  });
  it("refuses stale question identity before saving or waking", async () => {
    const stale = body();
    questions = [{ ...WHY, sourceQuestion: "A different employer question" }];
    expect((await save(stale)).status).toBe(409);
    expect([saveCalls, wakeCalls]).toEqual([[], []]);
  });
  it("refuses changed choices and values outside the current options", async () => {
    questions = [
      {
        ...WHY,
        canonicalId: "field-0123456789abcdef",
        kind: "this_application",
        options: ["Yes", "No"],
      },
    ];
    const choose = {
      ...body(),
      choiceVersion: "field-0123456789abcdef",
      confirmationVersion: "field-0123456789abcdef",
    };
    expect((await save({ ...choose, text: "Maybe" })).status).toBe(400);
    expect(
      (await save({ ...choose, text: "Yes", confirmationVersion: "field-0000000000000000" }))
        .status,
    ).toBe(409);
    expect([saveCalls, wakeCalls]).toEqual([[], []]);
  });

  it("requires the session for direct input and preserves exact company-specific scope", async () => {
    expect((await save(body(), false)).status).toBe(401);
    expect((await save({ ...body(), text: "I want to join Example Corp" })).status).toBe(200);
  });
});
