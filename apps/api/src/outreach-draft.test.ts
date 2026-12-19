import type { OutreachDraftInput, OutreachRefusal } from "@northstar/db";
import type { OutreachPackage } from "@northstar/domain";
import type { CallRecord } from "@northstar/llm";
import type { OutreachRequest, OutreachResult } from "@northstar/profile";
import { beforeEach, describe, expect, it } from "vitest";
import { type DraftNotePorts, draftNote, noteSubject } from "./outreach-draft.js";

// "Draft a note" (NS-538 slice 4b-3) on fakes: the model's answer, the check's verdict and the
// filing are stand-ins. Invented people at example addresses only (the repo is public).
const TARGET = "33333333-3333-4333-8333-333333333333";
const REQUEST = "44444444-4444-4444-8444-444444444444";

const INPUT: OutreachDraftInput = {
  targetId: TARGET,
  firstName: "Dana",
  role: "hiring_manager",
  knownFrom: "none",
  email: "dana.quill@initech.example",
  optedOut: false,
  ended: false,
  dayFull: false,
  title: "Backend Engineer",
  company: "Initech",
  posting: "Build the payments API.",
};

const RECORD = {} as CallRecord;
const DRAFTED: OutreachResult = {
  kind: "drafted",
  draft: {
    sentences: [
      { text: "Hi Dana,", cites: [] },
      { text: "I built a payments API.", cites: [{ id: "atom-1", quote: "payments API" }] },
      {
        text: "I cut costs.",
        cites: [
          { id: "atom-1", quote: "cut" },
          { id: "story-2", quote: "costs" },
        ],
      },
      { text: "Would you be open to a short call about the team?", cites: [] },
    ],
  },
  evidence: ["atom-1", "story-2", "atom-3"],
  record: RECORD,
};

let input: OutreachDraftInput | null;
let result: OutreachResult;
let refusal: OutreachRefusal | null;
let asked: OutreachRequest[];
let filed: OutreachPackage[];

const ports = (): DraftNotePorts => ({
  input: async (id) => (id === TARGET ? input : null),
  evidence: async () => ({
    items: [{ id: "atom-1", kind: "atom", text: "Built a payments API" }] as never,
    voiceGuide: "Short sentences.",
    avoid: ["circle back"],
  }),
  draft: async (request) => {
    asked.push(request);
    return result;
  },
  file: async (note) => {
    filed.push(note);
    if (refusal) return { ok: false, error: refusal };
    return { ok: true, value: { requestId: REQUEST, stored: true } as never };
  },
});

beforeEach(() => {
  input = { ...INPUT };
  result = DRAFTED;
  refusal = null;
  asked = [];
  filed = [];
});

describe("draftNote (NS-538 slice 4b-3)", () => {
  it("files the checked note to the target's own address with code's subject", async () => {
    expect(await draftNote(ports(), TARGET)).toEqual({ kind: "filed", requestId: REQUEST });
    expect(filed).toEqual([
      {
        targetId: TARGET,
        to: "dana.quill@initech.example",
        subject: "About the Backend Engineer role",
        body: "Hi Dana, I built a payments API. I cut costs. Would you be open to a short call about the team?",
        cites: ["atom-1", "story-2"],
      },
    ]);
  });

  it("drafts from the person, the job and Paul's evidence and voice", async () => {
    await draftNote(ports(), TARGET);
    expect(asked.map((r) => [r.target, r.job, r.posting, r.voiceGuide, r.avoid])).toEqual([
      [
        { firstName: "Dana", role: "hiring_manager", knownFrom: "none" },
        { title: "Backend Engineer", company: "Initech" },
        "Build the payments API.",
        "Short sentences.",
        ["circle back"],
      ],
    ]);
  });

  it("asks no model and files nothing for a person who opted out", async () => {
    input = { ...INPUT, optedOut: true };
    expect([await draftNote(ports(), TARGET), asked.length, filed.length]).toEqual([
      { kind: "opted_out" },
      0,
      0,
    ]);
  });

  it("asks no model and files nothing for an application that ended", async () => {
    input = { ...INPUT, ended: true };
    expect([await draftNote(ports(), TARGET), asked.length, filed.length]).toEqual([
      { kind: "ended" },
      0,
      0,
    ]);
  });

  it("asks no model once the day's notes are used up", async () => {
    input = { ...INPUT, dayFull: true };
    expect([await draftNote(ports(), TARGET), asked.length, filed.length]).toEqual([
      { kind: "daily_limit" },
      0,
      0,
    ]);
  });

  it("answers ended when the application ended while the note was drafted", async () => {
    refusal = { kind: "ApplicationEnded" };
    expect(await draftNote(ports(), TARGET)).toEqual({ kind: "ended" });
  });

  it("answers already waiting when a note to the person waits for Paul", async () => {
    refusal = { kind: "SubjectAlreadyRequested" };
    expect(await draftNote(ports(), TARGET)).toEqual({ kind: "already_waiting" });
  });

  it("files nothing rather than drop a cite past the envelope's ten", async () => {
    const many = Array.from({ length: 11 }, (_, i) => ({ id: `atom-${i}`, quote: "API" }));
    result = {
      kind: "drafted",
      draft: { sentences: [{ text: "I built an API.", cites: many }] },
      evidence: [],
      record: RECORD,
    };
    expect([await draftNote(ports(), TARGET), filed.length]).toEqual([{ kind: "not_drafted" }, 0]);
  });

  it("answers not found for a target that isn't the candidate's", async () => {
    expect(await draftNote(ports(), REQUEST)).toEqual({ kind: "not_found" });
  });

  it("files nothing when the draft failed its check", async () => {
    result = { kind: "needs_human", reason: "provenance", failures: [], record: RECORD };
    expect([await draftNote(ports(), TARGET), filed.length]).toEqual([{ kind: "not_drafted" }, 0]);
  });

  it("files nothing when there is no evidence or the route is off", async () => {
    result = { kind: "no_evidence" };
    const none = await draftNote(ports(), TARGET);
    result = { kind: "off" };
    const off = await draftNote(ports(), TARGET);
    expect([none, off, filed.length]).toEqual([{ kind: "no_evidence" }, { kind: "off" }, 0]);
  });

  it("answers the day's limit when the filing refuses it", async () => {
    refusal = { kind: "DailyLimit" };
    expect(await draftNote(ports(), TARGET)).toEqual({ kind: "daily_limit" });
  });

  it("answers opted out when the person opted out while the note was drafted", async () => {
    refusal = { kind: "OptedOut" };
    expect(await draftNote(ports(), TARGET)).toEqual({ kind: "opted_out" });
  });
});

describe("noteSubject (NS-538 slice 4b-3)", () => {
  it("names a plain title and falls back to fixed words otherwise", () => {
    expect([
      noteSubject("Backend Engineer"),
      noteSubject("Engineer — apply at https://x.example"),
      noteSubject(null),
    ]).toEqual([
      "About the Backend Engineer role",
      "About a role on your team",
      "About a role on your team",
    ]);
  });
});
