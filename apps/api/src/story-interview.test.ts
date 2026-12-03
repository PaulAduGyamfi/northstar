import { createServer, type Server } from "node:http";
import type { AtomView, InterviewAnswer } from "@northstar/db";
import { type CallRecord, HeldBack } from "@northstar/llm";
import type { DraftRound, StoryDraft } from "@northstar/profile";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { type StoryInterviewPorts, storyInterviewEndpoints } from "./story-interview.js";
import { portOf, type Sent, send } from "./test/http.js";

// The story interview in the app (NS-324 slice 4) over a real http server, with the database and
// the model faked. Invented lines, answers and stories only.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const EXT_HASH = "2f50a0607c1fb6606c98272169b134502f7c188b1e17f3d1579320aa3e3fb6c4";
const WEB = "http://northstar.localhost:3100";

const ATOM: AtomView = {
  id: "6f1c3b9e-1d2a-4c3b-8a4e-0f1e2d3c4b5a",
  what: "Rerouted the night shift",
  sourceQuote: "Rerouted the night shift's deliveries",
  employer: "Example Logistics",
  title: "Engineer",
};
const OTHER_INTERVIEW = "9c4f6e2b-4a5d-4f6e-9d7b-3c4d5e6f7a8b";
const SCRIPT = ["Situation?", "Task?", "Action?", "Result?", "Anything else?"];

const STORY: StoryDraft = {
  title: "Rerouting the night shift",
  situation: { text: "Deliveries were late.", quotes: ["deliveries were late"] },
  task: { text: "I owned the routing job.", quotes: ["I owned the routing job"] },
  action: { text: "I rewrote it.", quotes: ["I rewrote it"] },
  result: { text: "Late deliveries dropped.", quotes: ["late deliveries dropped"] },
  atomIds: [ATOM.id],
  competencies: ["ownership"],
  followUps: [],
};
const RECORD = { modelServed: "claude-opus-5-5" } as unknown as CallRecord;

let server: Server;
let cookie: string;
let interviews: Map<string, { atomId: string; status: string }>;
let answers: Map<string, InterviewAnswer[]>;
let outcomes: { outcome: string; reason: string | null; round: number }[];
let approved: { draft: StoryDraft; model: string; promptVersion: number }[];
let rounds: (DraftRound | Error)[];
let nextAtom: AtomView | null;
let refreshed: boolean;
let waitDraft: Promise<void> | null;
// Resolved when the fake model is called, so a test waits for the call itself, never a sleep.
let entered: () => void;
let clock: number;
let refreshThrows: boolean;

beforeEach(async () => {
  interviews = new Map();
  answers = new Map();
  outcomes = [];
  approved = [];
  rounds = [];
  nextAtom = ATOM;
  refreshed = true;
  waitDraft = null;
  entered = () => {};
  clock = 0;
  refreshThrows = false;
  let ids = 0;
  const ports: StoryInterviewPorts = {
    nextAtom: async (atomId) => (atomId === undefined || atomId === ATOM.id ? nextAtom : null),
    openInterviewFor: async (atomId) =>
      [...interviews].find(([, i]) => i.atomId === atomId && i.status === "open")?.[0] ?? null,
    interview: async (id) => interviews.get(id) ?? null,
    start: async (atomId) => {
      const open = [...interviews].find(([, i]) => i.atomId === atomId && i.status === "open");
      if (open) return { interviewId: open[0] };
      const id = `7a2d4c0f-2e3b-4d4c-9b5f-1a2b3c4d5e6${interviews.size}`;
      interviews.set(id, { atomId, status: "open" });
      return { interviewId: id };
    },
    answers: async (id) => [...(answers.get(id) ?? [])].sort((a, b) => a.position - b.position),
    record: async ({ interviewId, position, question, answer }) => {
      const list = answers.get(interviewId) ?? [];
      if (!list.some((a) => a.position === position)) list.push({ position, question, answer });
      answers.set(interviewId, list);
    },
    draft: async () => {
      entered();
      if (waitDraft !== null) await waitDraft;
      const next = rounds.shift();
      if (next === undefined) throw new Error("no round left");
      if (next instanceof Error) throw next;
      return next;
    },
    draftOutcome: async ({ outcome, reason, round }) => {
      outcomes.push({ outcome, reason, round });
    },
    promptVersion: 3,
    approve: async ({ interviewId, draft, promptVersion, model }) => {
      approved.push({ draft, model, promptVersion });
      const i = interviews.get(interviewId);
      if (i) i.status = "drafted";
      return "story-1";
    },
    abandon: async (id) => {
      const i = interviews.get(id);
      if (i) i.status = "abandoned";
    },
    stories: async () => [{ title: "An earlier story", competencies: ["leadership"] }],
    script: SCRIPT,
    required: 4,
    refreshCareerDna: async () => {
      if (refreshThrows) throw new Error("rebuild failed");
      return refreshed;
    },
    now: () => clock,
    newId: () => `draft-${++ids}`,
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on(
    "request",
    createApi({
      config,
      sessions,
      extensionTokenSha256: EXT_HASH,
      extra: storyInterviewEndpoints(ports),
    }),
  );
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (path: string, withCookie = true): Promise<Sent> =>
  send(server, { method: "GET", path, headers: withCookie ? { cookie } : {} });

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

const json = async (p: Promise<Sent>) => {
  const res = await p;
  return [res.status, JSON.parse(res.body)];
};

// Starts an interview and answers every script question.
async function answered(): Promise<string> {
  const { interviewId } = JSON.parse(
    (await post("/profile/interview/start", { atomId: ATOM.id })).body,
  );
  for (const [position, answer] of [
    "deliveries were late",
    "I owned the routing job",
    "I rewrote it",
    "late deliveries dropped",
    "",
  ].entries()) {
    await post("/profile/interview/answer", { interviewId, position, answer });
  }
  return interviewId;
}

describe("who may call them", () => {
  it("refuses every endpoint without a session with 401, storing nothing", async () => {
    const statuses = [(await get("/profile/interview", false)).status];
    for (const [path, body] of [
      ["/profile/interview/start", { atomId: ATOM.id }],
      ["/profile/interview/answer", { interviewId: OTHER_INTERVIEW, position: 0, answer: "x" }],
      ["/profile/interview/draft", { interviewId: OTHER_INTERVIEW }],
      ["/profile/interview/approve", { interviewId: OTHER_INTERVIEW, draftId: "d" }],
      ["/profile/interview/skip", { interviewId: OTHER_INTERVIEW }],
    ] as const) {
      statuses.push((await post(path, body, false)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 401]);
    expect([interviews.size, answers.size, approved]).toEqual([0, 0, []]);
  });
});

describe("GET /profile/interview", () => {
  it("says when no resume line is left to tell a story about", async () => {
    nextAtom = null;
    expect(await json(get("/profile/interview"))).toEqual([
      200,
      {
        atom: null,
        interviewId: null,
        questions: [],
        followUps: null,
        draft: null,
        stories: [{ title: "An earlier story", competencies: ["leadership"] }],
      },
    ]);
  });

  it("shows the next line and the script before Paul starts, opening nothing", async () => {
    const [, body] = await json(get("/profile/interview"));
    expect([
      body.atom,
      body.interviewId,
      body.questions.map((q: { required: boolean }) => q.required),
    ]).toEqual([
      { id: ATOM.id, line: ATOM.sourceQuote, employer: "Example Logistics", title: "Engineer" },
      null,
      [true, true, true, true, false],
    ]);
    expect(interviews.size).toBe(0);
  });

  it("shows the answers given so far, so Paul picks up where he left off", async () => {
    const interviewId = await answered();
    const [, body] = await json(get("/profile/interview"));
    expect([body.interviewId, body.questions[2]]).toEqual([
      interviewId,
      { position: 2, question: "Action?", required: true, answer: "I rewrote it" },
    ]);
  });
});

describe("POST /profile/interview/answer", () => {
  it("stores the script's own question with the answer, trimmed", async () => {
    const { interviewId } = JSON.parse(
      (await post("/profile/interview/start", { atomId: ATOM.id })).body,
    );
    expect(
      await json(
        post("/profile/interview/answer", { interviewId, position: 1, answer: " I did it " }),
      ),
    ).toEqual([200, { status: "saved" }]);
    expect(answers.get(interviewId)).toEqual([
      { position: 1, question: "Task?", answer: "I did it" },
    ]);
  });

  it("refuses an empty required answer, a follow-up nobody asked and an interview not Paul's", async () => {
    const { interviewId } = JSON.parse(
      (await post("/profile/interview/start", { atomId: ATOM.id })).body,
    );
    expect([
      await json(post("/profile/interview/answer", { interviewId, position: 0, answer: "  " })),
      await json(post("/profile/interview/answer", { interviewId, position: 5, answer: "more" })),
      await json(
        post("/profile/interview/answer", {
          interviewId: OTHER_INTERVIEW,
          position: 0,
          answer: "x",
        }),
      ),
    ]).toEqual([
      [400, { error: "empty" }],
      [409, { error: "expired" }],
      [404, { error: "not_found" }],
    ]);
    expect(answers.get(interviewId)).toBeUndefined();
  });

  it("refuses an answer to a skipped interview", async () => {
    const interviewId = await answered();
    await post("/profile/interview/skip", { interviewId });
    expect(
      await json(post("/profile/interview/answer", { interviewId, position: 0, answer: "x" })),
    ).toEqual([409, { error: "closed" }]);
  });
});

describe("POST /profile/interview/draft", () => {
  it("waits until every script question is answered", async () => {
    const { interviewId } = JSON.parse(
      (await post("/profile/interview/start", { atomId: ATOM.id })).body,
    );
    expect(await json(post("/profile/interview/draft", { interviewId }))).toEqual([
      409,
      { error: "not_finished" },
    ]);
    expect(outcomes).toEqual([]);
  });

  it("throws away a draft the check refused and names only its parts", async () => {
    const interviewId = await answered();
    rounds.push({
      kind: "rejected",
      reason: "provenance",
      failures: [
        { item: "result", problem: 'the number "40%" is not in your answers' },
        { item: "result", problem: "another" },
      ],
      record: RECORD,
    });
    const [status, body] = await json(post("/profile/interview/draft", { interviewId }));
    expect([status, body]).toEqual([
      200,
      { kind: "rejected", reason: "provenance", parts: ["result"] },
    ]);
    expect(outcomes).toEqual([{ outcome: "rejected", reason: "provenance", round: 1 }]);
    expect((await json(get("/profile/interview")))[1].draft).toBeNull();
  });

  it("asks the model's follow-ups once, stores the asked question with Paul's answer, then drafts", async () => {
    const interviewId = await answered();
    rounds.push(
      { kind: "drafted", draft: { ...STORY, followUps: ["How many trucks?"] }, record: RECORD },
      { kind: "drafted", draft: STORY, record: RECORD },
    );
    const [, first] = await json(post("/profile/interview/draft", { interviewId }));
    expect(first).toEqual({
      kind: "follow_ups",
      followUps: [{ position: 5, question: "How many trucks?" }],
    });
    await post("/profile/interview/answer", { interviewId, position: 5, answer: "twelve trucks" });
    const [, second] = await json(post("/profile/interview/draft", { interviewId }));
    expect([answers.get(interviewId)?.at(-1), second.kind, second.draft.title]).toEqual([
      { position: 5, question: "How many trucks?", answer: "twelve trucks" },
      "draft",
      "Rerouting the night shift",
    ]);
  });

  it("answers 503 paused when the switch, breaker or cap holds the call, recording nothing", async () => {
    const interviewId = await answered();
    rounds.push(new HeldBack("kill_switch", "agent:story-draft"));
    expect(await json(post("/profile/interview/draft", { interviewId }))).toEqual([
      503,
      { error: "paused" },
    ]);
    expect(outcomes).toEqual([]);
  });

  it("calls the model once when three drafts are asked for at the same time", async () => {
    const interviewId = await answered();
    let release: () => void = () => {};
    waitDraft = new Promise((done) => {
      release = done;
    });
    const called = new Promise<void>((done) => {
      entered = done;
    });
    rounds.push(
      { kind: "drafted", draft: STORY, record: RECORD },
      { kind: "drafted", draft: STORY, record: RECORD },
    );
    const first = post("/profile/interview/draft", { interviewId });
    await called;
    // The second is refused; it must not clear the first's flag, so the third is refused too.
    const second = await json(post("/profile/interview/draft", { interviewId }));
    const third = await json(post("/profile/interview/draft", { interviewId }));
    release();
    expect([second, third, (await first).status, rounds.length]).toEqual([
      [409, { error: "busy" }],
      [409, { error: "busy" }],
      200,
      1,
    ]);
  });

  it("stops after ten rounds for one interview", async () => {
    const interviewId = await answered();
    for (let k = 0; k < 11; k++) {
      rounds.push({ kind: "rejected", reason: "Refused", failures: [], record: RECORD });
    }
    const statuses: number[] = [];
    for (let k = 0; k < 11; k++) {
      statuses.push((await post("/profile/interview/draft", { interviewId })).status);
    }
    expect([statuses.slice(0, 10).every((x) => x === 200), statuses[10], outcomes.length]).toEqual([
      true,
      409,
      10,
    ]);
  });

  it("takes an answer of 4,000 characters outside ASCII", async () => {
    const { interviewId } = JSON.parse(
      (await post("/profile/interview/start", { atomId: ATOM.id })).body,
    );
    const res = await post("/profile/interview/answer", {
      interviewId,
      position: 0,
      answer: "é".repeat(4000),
    });
    expect(res.status).toBe(200);
  });

  it("refuses a second draft while one is running", async () => {
    const interviewId = await answered();
    let release: () => void = () => {};
    waitDraft = new Promise((done) => {
      release = done;
    });
    const called = new Promise<void>((done) => {
      entered = done;
    });
    rounds.push({ kind: "drafted", draft: STORY, record: RECORD });
    const first = post("/profile/interview/draft", { interviewId });
    await called;
    const second = await json(post("/profile/interview/draft", { interviewId }));
    release();
    expect([second, (await first).status]).toEqual([[409, { error: "busy" }], 200]);
  });
});

describe("POST /profile/interview/approve", () => {
  it("saves only the draft this server checked, once", async () => {
    const interviewId = await answered();
    rounds.push({ kind: "drafted", draft: STORY, record: RECORD });
    const [, drafted] = await json(post("/profile/interview/draft", { interviewId }));
    const wrong = await json(
      post("/profile/interview/approve", { interviewId, draftId: "draft-9" }),
    );
    const right = await json(
      post("/profile/interview/approve", { interviewId, draftId: drafted.draft.draftId }),
    );
    const again = await json(
      post("/profile/interview/approve", { interviewId, draftId: drafted.draft.draftId }),
    );
    expect([wrong, right, again]).toEqual([
      [409, { error: "expired" }],
      [200, { status: "saved" }],
      [409, { error: "closed" }],
    ]);
    expect(approved).toEqual([{ draft: STORY, model: "claude-opus-5-5", promptVersion: 3 }]);
  });

  it("says Career DNA will update later when its rebuild is refused, keeping the story", async () => {
    refreshed = false;
    const interviewId = await answered();
    rounds.push({ kind: "drafted", draft: STORY, record: RECORD });
    const [, drafted] = await json(post("/profile/interview/draft", { interviewId }));
    expect(
      await json(
        post("/profile/interview/approve", { interviewId, draftId: drafted.draft.draftId }),
      ),
    ).toEqual([200, { status: "saved", careerDnaLater: true }]);
    expect(approved).toHaveLength(1);
  });
});

describe("held drafts", () => {
  it("keeps a new draft for an hour from when it was drafted", async () => {
    const interviewId = await answered();
    rounds.push(
      { kind: "rejected", reason: "Refused", failures: [], record: RECORD },
      { kind: "drafted", draft: STORY, record: RECORD },
    );
    await post("/profile/interview/draft", { interviewId });
    clock = 55 * 60 * 1000;
    const [, drafted] = await json(post("/profile/interview/draft", { interviewId }));
    clock = 100 * 60 * 1000;
    expect(
      await json(
        post("/profile/interview/approve", { interviewId, draftId: drafted.draft.draftId }),
      ),
    ).toEqual([200, { status: "saved" }]);
  });

  it("forgets a draft after an hour, keeping the answers", async () => {
    const interviewId = await answered();
    rounds.push({ kind: "drafted", draft: STORY, record: RECORD });
    const [, drafted] = await json(post("/profile/interview/draft", { interviewId }));
    clock = 61 * 60 * 1000;
    expect([
      await json(
        post("/profile/interview/approve", { interviewId, draftId: drafted.draft.draftId }),
      ),
      answers.get(interviewId)?.length,
    ]).toEqual([[409, { error: "expired" }], 5]);
  });
});

describe("more steps", () => {
  it("shows follow-ups still waiting, not ones already answered, and takes an empty one", async () => {
    const interviewId = await answered();
    rounds.push({
      kind: "drafted",
      draft: { ...STORY, followUps: ["How many trucks?", "How long did it take?"] },
      record: RECORD,
    });
    await post("/profile/interview/draft", { interviewId });
    await post("/profile/interview/answer", { interviewId, position: 5, answer: "" });
    const [, body] = await json(get("/profile/interview"));
    expect([body.followUps, body.questions.at(-1)]).toEqual([
      [{ position: 6, question: "How long did it take?" }],
      { position: 5, question: "How many trucks?", required: false, answer: "" },
    ]);
  });

  it("stores an optional script answer empty", async () => {
    const { interviewId } = JSON.parse(
      (await post("/profile/interview/start", { atomId: ATOM.id })).body,
    );
    expect(
      await json(post("/profile/interview/answer", { interviewId, position: 4, answer: " " })),
    ).toEqual([200, { status: "saved" }]);
    expect(answers.get(interviewId)).toEqual([
      { position: 4, question: "Anything else?", answer: "" },
    ]);
  });

  it("refuses to start on a line that isn't one of Paul's", async () => {
    expect(await json(post("/profile/interview/start", { atomId: OTHER_INTERVIEW }))).toEqual([
      404,
      { error: "not_found" },
    ]);
    expect(interviews.size).toBe(0);
  });

  it("says Career DNA will update later when its rebuild throws", async () => {
    refreshThrows = true;
    const interviewId = await answered();
    rounds.push({ kind: "drafted", draft: STORY, record: RECORD });
    const [, drafted] = await json(post("/profile/interview/draft", { interviewId }));
    expect(
      await json(
        post("/profile/interview/approve", { interviewId, draftId: drafted.draft.draftId }),
      ),
    ).toEqual([200, { status: "saved", careerDnaLater: true }]);
  });
});

describe("POST /profile/interview/skip", () => {
  it("closes the interview and forgets its draft", async () => {
    const interviewId = await answered();
    rounds.push({ kind: "drafted", draft: STORY, record: RECORD });
    const [, drafted] = await json(post("/profile/interview/draft", { interviewId }));
    expect(await json(post("/profile/interview/skip", { interviewId }))).toEqual([
      200,
      { status: "skipped" },
    ]);
    expect([
      interviews.get(interviewId)?.status,
      (
        await json(
          post("/profile/interview/approve", { interviewId, draftId: drafted.draft.draftId }),
        )
      )[0],
      approved,
    ]).toEqual(["abandoned", 409, []]);
  });
});

describe("errors", () => {
  it("answers 503 unavailable when a draft fails, never its text", async () => {
    const interviewId = await answered();
    rounds.push(new Error("database down: I rewrote it"));
    const res = await post("/profile/interview/draft", { interviewId });
    expect([res.status, JSON.parse(res.body), res.body.includes("rewrote")]).toEqual([
      503,
      { error: "unavailable" },
      false,
    ]);
  });
});
