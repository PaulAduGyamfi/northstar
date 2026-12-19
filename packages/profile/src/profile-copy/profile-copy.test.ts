import type { CallRecord, LlmGateway } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import type { EvidenceItem } from "../answer/evidence.js";
import { draftProfileCopy } from "./draft.js";
import type { ProfileCopyDraft } from "./schema.js";
import { PROFILE_COPY_LIMITS, profileCopyText, validateProfileCopy } from "./validate.js";

// Invented evidence only (the repo is public).
const EVIDENCE: EvidenceItem[] = [
  {
    id: "a-payments",
    kind: "atom",
    text: "Built the card payments flow at Globex for 12 merchants.",
  },
  { id: "a-runbook", kind: "atom", text: "Wrote the on-call runbook for the payments team." },
  {
    id: "s-outage",
    kind: "story",
    text: "Led the incident review after a billing outage and cut repeat pages in half.",
  },
];

const cite = (id: string, quote: string) => ({ id, quote });

// A draft whose every sentence quotes the evidence word for word.
const GOOD: ProfileCopyDraft = {
  sentences: [
    {
      text: "I built the card payments flow at Globex for 12 merchants.",
      cites: [cite("a-payments", "card payments flow at Globex for 12 merchants")],
    },
    {
      text: "I wrote the on-call runbook for the payments team.",
      cites: [cite("a-runbook", "on-call runbook for the payments team")],
    },
    {
      text: "I led the incident review after a billing outage.",
      cites: [cite("s-outage", "Led the incident review after a billing outage")],
    },
  ],
};

describe("validateProfileCopy (NS-558, GRD-003)", () => {
  it("passes a draft whose every sentence quotes Paul's evidence", () => {
    expect(validateProfileCopy(GOOD, EVIDENCE, "linkedin_about")).toEqual({ ok: true });
  });

  it("refuses a sentence that cites nothing, naming the sentence and never its text", () => {
    const draft = {
      sentences: [
        ...GOOD.sentences,
        { text: "I am a world-class engineer who loves hard problems.", cites: [] },
      ],
    };
    expect(validateProfileCopy(draft, EVIDENCE, "linkedin_about")).toEqual({
      ok: false,
      failures: [{ sentence: 3, problem: "cites nothing" }],
    });
  });

  it("refuses a quote that isn't in the evidence, and an id that isn't either", () => {
    const draft = {
      sentences: [
        {
          text: "I built the card payments flow at Globex for 40 merchants.",
          cites: [cite("a-payments", "card payments flow at Globex for 40 merchants")],
        },
        { text: "I wrote the on-call runbook.", cites: [cite("a-unknown", "on-call runbook")] },
        GOOD.sentences[2] as ProfileCopyDraft["sentences"][number],
      ],
    };
    const check = validateProfileCopy(draft, EVIDENCE, "linkedin_about");
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.failures.map((f) => f.sentence)).toEqual(expect.arrayContaining([0, 1]));
    expect(JSON.stringify(check.failures)).not.toContain("merchants");
  });

  it("refuses a link its quotes don't hold", () => {
    const draft = {
      sentences: [
        GOOD.sentences[0] as ProfileCopyDraft["sentences"][number],
        {
          text: "I wrote the on-call runbook for the payments team; see example.com.",
          cites: [cite("a-runbook", "on-call runbook for the payments team")],
        },
        GOOD.sentences[2] as ProfileCopyDraft["sentences"][number],
      ],
    };
    const check = validateProfileCopy(draft, EVIDENCE, "github_readme");
    expect(check).toEqual({
      ok: false,
      failures: [{ sentence: 1, problem: expect.stringContaining("link or address") }],
    });
  });

  it("refuses a hidden space", () => {
    const draft = {
      sentences: [
        {
          text: "I built the card payments flow at Globex\u200b for 12 merchants.",
          cites: [cite("a-payments", "card payments flow at Globex for 12 merchants")],
        },
        ...GOOD.sentences.slice(1),
      ],
    };
    const check = validateProfileCopy(draft, EVIDENCE, "linkedin_about");
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.failures).toContainEqual({
      sentence: 0,
      problem: "the sentence has a hidden or unusual space",
    });
  });

  it("refuses a commitment word its quotes don't hold", () => {
    const draft = {
      sentences: [
        GOOD.sentences[0] as ProfileCopyDraft["sentences"][number],
        {
          text: "I wrote the on-call runbook for the payments team and am available now.",
          cites: [cite("a-runbook", "on-call runbook for the payments team")],
        },
        GOOD.sentences[2] as ProfileCopyDraft["sentences"][number],
      ],
    };
    const check = validateProfileCopy(draft, EVIDENCE, "linkedin_about");
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.failures).toContainEqual({
      sentence: 1,
      problem: expect.stringContaining("commitment word"),
    });
  });

  it("refuses copy over each kind's word limit, in few sentences", () => {
    // One 37-word sentence, repeated: within the sentence counts, over each word limit (111, 185).
    const long = {
      text: "I built the card payments flow at Globex for 12 merchants and I wrote the on-call runbook for the payments team and I led the incident review after a billing outage and cut repeat pages in half.",
      cites: [
        cite("a-payments", "card payments flow at Globex for 12 merchants"),
        cite("a-runbook", "on-call runbook for the payments team"),
        cite(
          "s-outage",
          "Led the incident review after a billing outage and cut repeat pages in half",
        ),
      ],
    };
    const readme = { sentences: [long, long, long] };
    const about = { sentences: [long, long, long, long, long] };
    expect([
      validateProfileCopy(readme, EVIDENCE, "github_readme"),
      validateProfileCopy(about, EVIDENCE, "linkedin_about"),
    ]).toEqual([
      { ok: false, failures: [{ sentence: null, problem: "more than 110 words" }] },
      { ok: false, failures: [{ sentence: null, problem: "more than 160 words" }] },
    ]);
  });

  it("holds each kind to its own number of sentences and words", () => {
    const one = { sentences: GOOD.sentences.slice(0, 1) };
    expect(validateProfileCopy(one, EVIDENCE, "linkedin_about")).toEqual({
      ok: false,
      failures: [{ sentence: null, problem: "too few sentences" }],
    });
    const many = {
      sentences: Array.from({ length: 9 }, () => GOOD.sentences[1]),
    } as ProfileCopyDraft;
    const check = validateProfileCopy(many, EVIDENCE, "github_readme");
    expect(check.ok).toBe(false);
    if (check.ok) return;
    expect(check.failures).toContainEqual({ sentence: null, problem: "too many sentences" });
    expect(PROFILE_COPY_LIMITS.github_readme.maxSentences).toBeLessThan(9);
  });

  it("joins the sentences as Paul would paste them", () => {
    expect(profileCopyText(GOOD)).toBe(
      "I built the card payments flow at Globex for 12 merchants. I wrote the on-call runbook for the payments team. I led the incident review after a billing outage.",
    );
  });
});

// A gateway that answers one fixed outcome and records what it was asked.
function fakeGateway(outcome: unknown): LlmGateway & { calls: unknown[] } {
  const record = { route: "profile-copy-draft" } as unknown as CallRecord;
  const calls: unknown[] = [];
  return {
    calls,
    call: async (_route: unknown, input: unknown) => {
      calls.push(input);
      return { ...(outcome as object), record };
    },
  } as unknown as LlmGateway & { calls: unknown[] };
}

const REQUEST = {
  kind: "linkedin_about" as const,
  focus: "Backend engineer payments on-call billing",
  voiceGuide: "",
  items: EVIDENCE,
};

describe("draftProfileCopy (NS-558, GRD-003)", () => {
  it("drafts nothing while the route is off", async () => {
    const gateway = fakeGateway({ kind: "Ok", output: GOOD });
    expect(await draftProfileCopy({ gateway }, REQUEST)).toEqual({ kind: "off" });
    expect(gateway.calls).toEqual([]);
  });

  it("drafts nothing when Paul has no stories or resume lines", async () => {
    const gateway = fakeGateway({ kind: "Ok", output: GOOD });
    const result = await draftProfileCopy({ gateway, enabled: true }, { ...REQUEST, items: [] });
    expect(result).toEqual({ kind: "no_evidence" });
    expect(gateway.calls).toEqual([]);
  });

  it("drafts from Paul's evidence when the focus is empty or names none of it", async () => {
    for (const focus of ["", "Gardening and pottery"]) {
      const gateway = fakeGateway({ kind: "Ok", output: GOOD });
      const result = await draftProfileCopy({ gateway, enabled: true }, { ...REQUEST, focus });
      expect(result.kind).toBe("drafted");
      if (result.kind !== "drafted") continue;
      // Stories first, then by id: the same request every time.
      expect(result.evidence).toEqual(["s-outage", "a-payments", "a-runbook"]);
    }
  });

  it("leads with the evidence the focus names, then adds the rest up to the limit", async () => {
    const gateway = fakeGateway({ kind: "Ok", output: GOOD });
    const result = await draftProfileCopy(
      { gateway, enabled: true },
      { ...REQUEST, focus: "runbook" },
    );
    expect(result.kind === "drafted" && result.evidence).toEqual([
      "a-runbook",
      "s-outage",
      "a-payments",
    ]);
  });

  it("returns a checked draft with the evidence it was given", async () => {
    const gateway = fakeGateway({ kind: "Ok", output: GOOD });
    const result = await draftProfileCopy({ gateway, enabled: true }, REQUEST);
    expect(result.kind).toBe("drafted");
    if (result.kind !== "drafted") return;
    expect(result.draft).toEqual(GOOD);
    expect(result.evidence).toEqual(
      expect.arrayContaining(["a-payments", "a-runbook", "s-outage"]),
    );
  });

  it("never returns a draft that fails the check", async () => {
    const bad = { sentences: [...GOOD.sentences, { text: "I am the best.", cites: [] }] };
    const gateway = fakeGateway({ kind: "Ok", output: bad });
    const result = await draftProfileCopy({ gateway, enabled: true }, REQUEST);
    expect(result).toMatchObject({ kind: "needs_human", reason: "provenance" });
  });

  it("turns a refusal or a bad shape into needs-human", async () => {
    for (const [kind, reason] of [
      ["Refused", "refused"],
      ["Truncated", "truncated"],
      ["InvalidOutput", "invalid_output"],
    ] as const) {
      const gateway = fakeGateway({ kind });
      expect(await draftProfileCopy({ gateway, enabled: true }, REQUEST)).toMatchObject({
        kind: "needs_human",
        reason,
      });
    }
  });

  it("never returns a draft holding a phrase Paul keeps deleting", async () => {
    const gateway = fakeGateway({ kind: "Ok", output: GOOD });
    const result = await draftProfileCopy(
      { gateway, enabled: true },
      { ...REQUEST, avoid: ["on-call runbook"] },
    );
    expect(result).toMatchObject({
      kind: "needs_human",
      reason: "voice",
      failures: [{ sentence: null, problem: "avoided phrase 0 is in the draft" }],
    });
  });
});
