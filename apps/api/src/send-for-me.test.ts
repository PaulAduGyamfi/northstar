import { createServer, type Server } from "node:http";
import type { PolicyRule } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { ApiConfig } from "./config.js";
import { RULE_NAME, type SendForMePorts, sendForMeEndpoints } from "./send-for-me.js";
import { createApi } from "./server.js";
import { createSessions } from "./sessions.js";
import { portOf, type Sent, send } from "./test/http.js";

// Settings → "Send applications for me" (NS-326) over a real http server, the rules store faked.
const HASH = "62af8704764faf8ea82fc61ce9c4c3908b6cb97d463a634e9e587d7c885db0ef"; // sha256("test-key")
const WEB = "http://northstar.localhost:3100";

let server: Server;
let cookie: string;
let stored: PolicyRule[];
let saves: PolicyRule[][];
let previewed: PolicyRule[];
// The kill switches the fixed-text kinds pause (ADR-0053): no entry is on, as in the database.
let switches: Map<string, boolean>;
let flips: [string, boolean][];
let failSave: boolean;

const RULE = { minFit: 85, allowHighConfidenceAnswers: false, maxFreeTextWords: 100, maxPerDay: 3 };

beforeEach(async () => {
  stored = [];
  saves = [];
  previewed = [];
  switches = new Map();
  flips = [];
  failSave = false;
  const ports: SendForMePorts = {
    read: async () => stored,
    save: async (rules) => {
      if (failSave) throw new Error("store down");
      saves.push(rules);
      stored = rules;
    },
    preview: async (rule) => {
      previewed.push(rule);
      return { looked: 7, wouldSend: 4, days: 30 };
    },
    switchOn: async (subsystem) => switches.get(subsystem) ?? true,
    setSwitch: async (subsystem, on) => {
      flips.push([subsystem, on]);
      switches.set(subsystem, on);
    },
  };
  const sessions = createSessions(() => 0);
  cookie = `ns_session=${sessions.open().token}`;
  server = createServer();
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const config: ApiConfig = { signinKeySha256: HASH, port: portOf(server), webOrigin: WEB };
  server.on("request", createApi({ config, sessions, extra: sendForMeEndpoints(ports) }));
});

afterEach(async () => {
  await new Promise<void>((done) => server.close(() => done()));
});

const get = (withCookie = true): Promise<Sent> =>
  send(server, {
    method: "GET",
    path: "/settings/send-for-me",
    headers: withCookie ? { cookie } : {},
  });

const post = (path: string, body: unknown, withCookie = true): Promise<Sent> =>
  send(server, {
    method: "POST",
    path,
    headers: { "content-type": "application/json", origin: WEB, ...(withCookie ? { cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("Send applications for me (NS-326)", () => {
  it("refuses every route without Paul's session and stores nothing", async () => {
    const results = [
      (await get(false)).status,
      (await post("/settings/send-for-me", { on: true, rule: RULE }, false)).status,
      (await post("/settings/send-for-me/preview", { rule: RULE }, false)).status,
    ];
    expect([results, saves]).toEqual([[401, 401, 401], []]);
  });

  it("shows off with no rule before Paul saves one", async () => {
    const res = await get();
    expect([res.status, JSON.parse(res.body)]).toEqual([
      200,
      { on: false, rule: null, otherRules: 0 },
    ]);
  });

  it("stores Paul's rule as a whole set of one named rule and shows it back", async () => {
    const res = await post("/settings/send-for-me", { on: true, rule: RULE });
    expect([res.status, JSON.parse(res.body), saves]).toEqual([
      200,
      { on: true, rule: RULE, otherRules: 0 },
      [
        [
          {
            name: RULE_NAME,
            kind: "application_package",
            minFit: 85,
            allowHighConfidenceAnswers: false,
            maxFreeTextWords: 100,
            maxPerDay: 3,
          },
        ],
      ],
    ]);
  });

  it("stores a rule with no daily limit without the field", async () => {
    await post("/settings/send-for-me", { on: true, rule: { ...RULE, maxPerDay: null } });
    expect(["maxPerDay" in (saves[0]?.[0] ?? {}), JSON.parse((await get()).body).rule]).toEqual([
      false,
      { ...RULE, maxPerDay: null },
    ]);
  });

  it("turns it off by storing an empty set", async () => {
    await post("/settings/send-for-me", { on: true, rule: RULE });
    const res = await post("/settings/send-for-me", { on: false, rule: null });
    expect([JSON.parse(res.body), saves.at(-1)]).toEqual([
      { on: false, rule: null, otherRules: 0 },
      [],
    ]);
  });

  it("refuses a rule out of bounds by its field names only, and stores nothing", async () => {
    const res = await post("/settings/send-for-me", {
      on: true,
      rule: { ...RULE, minFit: 101, maxPerDay: 30 },
    });
    expect([res.status, JSON.parse(res.body), saves]).toEqual([
      400,
      { error: "invalid:minFit,maxPerDay" },
      [],
    ]);
  });

  it("refuses on without a rule", async () => {
    const res = await post("/settings/send-for-me", { on: true, rule: null });
    expect([res.status, JSON.parse(res.body), saves]).toEqual([400, { error: "invalid:rule" }, []]);
  });

  it("answers what the rule would have sent, without saving it", async () => {
    const res = await post("/settings/send-for-me/preview", { rule: RULE });
    expect([res.status, JSON.parse(res.body), previewed.length, saves]).toEqual([
      200,
      { looked: 7, wouldSend: 4, days: 30 },
      1,
      [],
    ]);
  });

  it("counts stored rules the page doesn't edit", async () => {
    stored = [
      {
        name: "Older rule",
        kind: "application_package",
        minFit: 90,
        allowHighConfidenceAnswers: false,
        maxFreeTextWords: 50,
      },
    ];
    expect(JSON.parse((await get()).body)).toEqual({ on: false, rule: null, otherRules: 1 });
  });
});

describe("rules for other kinds (ADR-0043)", () => {
  const prep: PolicyRule = { name: "Prep plans", kind: "prep_plan" };

  it("keeps a prep plan rule when the application rule is turned on", async () => {
    stored = [prep];
    await post("/settings/send-for-me", { on: true, rule: RULE });
    expect(saves.at(-1)?.map((r) => r.kind)).toEqual(["application_package", "prep_plan"]);
  });

  it("keeps a prep plan rule when the application rule is turned off", async () => {
    stored = [prep];
    await post("/settings/send-for-me", { on: false, rule: null });
    expect(saves.at(-1)).toEqual([prep]);
  });

  it("doesn't count another kind's rule as a rule this page doesn't show", async () => {
    stored = [prep];
    expect(JSON.parse((await get()).body).otherRules).toBe(0);
  });
});

describe("each other kind's switch (NS-352 slice 2)", () => {
  const strong: PolicyRule = {
    name: RULE_NAME,
    kind: "application_package",
    minFit: 85,
    allowHighConfidenceAnswers: false,
    maxFreeTextWords: 100,
  };
  const getKinds = (withCookie = true): Promise<Sent> =>
    send(server, {
      method: "GET",
      path: "/settings/send-for-me/kinds",
      headers: withCookie ? { cookie } : {},
    });
  const saveKind = (body: unknown, withCookie = true) =>
    post("/settings/send-for-me/kinds", body, withCookie);

  it("refuses both routes without Paul's session and stores nothing", async () => {
    const results = [
      (await getKinds(false)).status,
      (await saveKind({ kind: "prep_plan", on: true, maxPerDay: null }, false)).status,
    ];
    expect([results, saves]).toEqual([[401, 401], []]);
  });

  it("shows the fixed-text kinds on by default with their built-in limits, and answers off", async () => {
    expect(JSON.parse((await getKinds()).body)).toEqual({
      prep_plan: { on: true, maxPerDay: 5, byDefault: true },
      follow_up_nudge: { on: true, maxPerDay: 10, byDefault: true },
      answer: { on: false, maxPerDay: null, byDefault: false },
      recruiter_reply: { on: true, maxPerDay: 10, byDefault: true },
    });
  });

  it("turns one kind on as its named rule, keeping the application rule", async () => {
    stored = [strong];
    const res = await saveKind({ kind: "follow_up_nudge", on: true, maxPerDay: 3 });
    expect([res.status, saves.at(-1)]).toEqual([
      200,
      [strong, { name: "Follow-up emails", kind: "follow_up_nudge", maxPerDay: 3 }],
    ]);
  });

  it("answers the switches as saved", async () => {
    const res = await saveKind({ kind: "prep_plan", on: true, maxPerDay: null });
    expect(JSON.parse(res.body)).toEqual({
      prep_plan: { on: true, maxPerDay: null, byDefault: false },
      follow_up_nudge: { on: true, maxPerDay: 10, byDefault: true },
      answer: { on: false, maxPerDay: null, byDefault: false },
      recruiter_reply: { on: true, maxPerDay: 10, byDefault: true },
    });
  });

  it("pauses a fixed-text kind's switch when Paul turns it off, and shows it off", async () => {
    const res = await saveKind({ kind: "recruiter_reply", on: false, maxPerDay: null });
    expect([res.status, flips, JSON.parse(res.body).recruiter_reply]).toEqual([
      200,
      [["agent:auto-recruiter-reply", false]],
      { on: false, maxPerDay: null, byDefault: false },
    ]);
  });

  it("resumes a paused kind's switch and saves Paul's limit as his rule", async () => {
    switches.set("agent:auto-follow-up", false);
    const res = await saveKind({ kind: "follow_up_nudge", on: true, maxPerDay: 4 });
    expect([flips, saves.at(-1), JSON.parse(res.body).follow_up_nudge]).toEqual([
      [["agent:auto-follow-up", true]],
      [{ name: "Follow-up emails", kind: "follow_up_nudge", maxPerDay: 4 }],
      { on: true, maxPerDay: 4, byDefault: false },
    ]);
  });

  it("shows a kind off while its switch is paused, even with Paul's rule stored", async () => {
    stored = [{ name: "Prep plans", kind: "prep_plan", maxPerDay: 2 }];
    switches.set("agent:auto-prep-plan", false);
    expect(JSON.parse((await getKinds()).body).prep_plan).toEqual({
      on: false,
      maxPerDay: 2,
      byDefault: false,
    });
  });

  it("never touches a switch for answers, which have no built-in rule", async () => {
    await saveKind({ kind: "answer", on: false, maxPerDay: null });
    expect(flips).toEqual([]);
  });

  it("pauses the switch before dropping the rule, so a failed save leaves the kind off", async () => {
    stored = [{ name: "Prep plans", kind: "prep_plan" }];
    failSave = true;
    const res = await saveKind({ kind: "prep_plan", on: false, maxPerDay: null });
    expect([res.status, flips, switches.get("agent:auto-prep-plan")]).toEqual([
      503,
      [["agent:auto-prep-plan", false]],
      false,
    ]);
  });

  it("turns one kind off without touching the other kind or the application rule", async () => {
    const nudge: PolicyRule = { name: "Follow-up emails", kind: "follow_up_nudge" };
    stored = [strong, { name: "Prep plans", kind: "prep_plan", maxPerDay: 2 }, nudge];
    await saveKind({ kind: "prep_plan", on: false, maxPerDay: null });
    expect(saves.at(-1)).toEqual([strong, nudge]);
  });

  it("replaces a kind's rule saved under another name instead of adding a second", async () => {
    stored = [{ name: "Old prep", kind: "prep_plan" }];
    await saveKind({ kind: "prep_plan", on: true, maxPerDay: 5 });
    expect(saves.at(-1)).toEqual([{ name: "Prep plans", kind: "prep_plan", maxPerDay: 5 }]);
  });

  it("refuses a daily limit out of bounds by its field name only, and stores nothing", async () => {
    const res = await saveKind({ kind: "prep_plan", on: true, maxPerDay: 26 });
    expect([res.status, JSON.parse(res.body), saves]).toEqual([
      400,
      { error: "invalid:maxPerDay" },
      [],
    ]);
  });

  it("turns on answers without changing the other kind rules", async () => {
    stored = [strong, { name: "Prep plans", kind: "prep_plan" }];
    const res = await saveKind({ kind: "answer", on: true, maxPerDay: 2 });
    expect([res.status, saves.at(-1)]).toEqual([
      200,
      [
        strong,
        { name: "Prep plans", kind: "prep_plan" },
        { name: "Grounded answers", kind: "answer", maxPerDay: 2 },
      ],
    ]);
  });

  it("refuses an unknown kind and stores nothing", async () => {
    const res = await saveKind({ kind: "outreach", on: true, maxPerDay: null });
    expect([res.status, saves]).toEqual([400, []]);
  });
});
