import type { CallRecord, LlmGateway, LlmOutcome } from "@northstar/llm";
import { describe, expect, it } from "vitest";
import type { EvidenceItem } from "../answer/evidence.js";
import { draftOutreach } from "./draft.js";
import type { OutreachDraftInput } from "./route.js";
import type { OutreachDraft } from "./schema.js";
import {
  type OutreachJob,
  type OutreachTarget,
  outreachFraming,
  plainPart,
  validateOutreachDraft,
} from "./validate.js";

// Outreach drafts (NS-538, OUT-004). Invented people, companies and evidence only.
const ATOM: EvidenceItem = {
  id: "atom-1",
  kind: "atom",
  text: "Built the card payments flow at Globex for 12 merchants.",
};
const RUNBOOK: EvidenceItem = { id: "atom-2", kind: "atom", text: "Wrote the on-call runbook." };
const target: OutreachTarget = { firstName: "Dana", role: "team_engineer", knownFrom: "linkedin" };
const job: OutreachJob = { title: "Backend Engineer", company: "Initech" };

const good: OutreachDraft = {
  sentences: [
    { text: "Hi Dana,", cites: [] },
    { text: "I'm applying for the Backend Engineer role at Initech.", cites: [] },
    { text: "We're connected on LinkedIn.", cites: [] },
    {
      text: "I built the card payments flow at Globex for 12 merchants.",
      cites: [{ id: "atom-1", quote: "Built the card payments flow at Globex for 12 merchants." }],
    },
    { text: "Would you be willing to refer me for the role?", cites: [] },
    { text: "Thanks for your time.", cites: [] },
  ],
};

const problems = (draft: OutreachDraft, t = target, j = job) => {
  const check = validateOutreachDraft(draft, [ATOM, RUNBOOK], t, j);
  return check.ok ? [] : check.failures.map((f) => f.problem);
};

const replace = (index: number, text: string): OutreachDraft => ({
  sentences: good.sentences.map((s, i) => (i === index ? { text, cites: [] } : s)),
});

describe("validateOutreachDraft (NS-538)", () => {
  it("passes a short note with one proof point and one ask", () => {
    expect(problems(good)).toEqual([]);
  });

  it("refuses a note with no proof point", () => {
    const draft = { sentences: good.sentences.filter((s) => s.cites.length === 0) };
    expect(problems(draft)).toEqual(["no proof point"]);
  });

  it("refuses a proof point whose number isn't in its quote", () => {
    const draft: OutreachDraft = {
      sentences: good.sentences.map((s) =>
        s.cites.length > 0
          ? {
              text: "I built the card payments flow at Globex for 40 merchants.",
              cites: [{ id: "atom-1", quote: "Built the card payments flow at Globex" }],
            }
          : s,
      ),
    };
    expect(problems(draft)).toEqual(["number at word 9 is not in its quotes"]);
  });

  it("refuses a made-up sentence about the person written to", () => {
    expect(problems(replace(2, "I loved your talk on payments last year."))).toEqual([
      "framing is not one of the allowed sentences",
    ]);
  });

  it("refuses a note with no ask, or with two", () => {
    const none = { sentences: good.sentences.filter((_, i) => i !== 4) };
    const two = {
      sentences: [
        ...good.sentences.slice(0, 5),
        { text: "Could you point me to the right person to talk to?", cites: [] },
      ],
    };
    expect([problems(none), problems(two)]).toEqual([
      ["the note needs exactly one ask"],
      ["the note needs exactly one ask"],
    ]);
  });

  it("refuses a proof point that commits Paul to something its quote doesn't hold", () => {
    const draft: OutreachDraft = {
      sentences: good.sentences.map((s) =>
        s.cites.length > 0
          ? {
              text: "I wrote the on-call runbook and can start remote.",
              cites: [{ id: "atom-2", quote: "Wrote the on-call runbook." }],
            }
          : s,
      ),
    };
    expect(problems(draft)).toEqual([
      "commitment word at word 7 is not in its quotes",
      "commitment word at word 8 is not in its quotes",
    ]);
  });

  it("refuses a third proof point", () => {
    const claim = good.sentences[3] as OutreachDraft["sentences"][number];
    const draft = {
      sentences: [...good.sentences.slice(0, 4), claim, claim, ...good.sentences.slice(4)],
    };
    expect(problems(draft)).toEqual(["more than 2 proof points"]);
  });

  it("refuses a note of 130 words or more", () => {
    const long = `I built the card payments flow at Globex for 12 merchants ${"and ".repeat(120)}more.`;
    const draft: OutreachDraft = {
      sentences: good.sentences.map((s) => (s.cites.length > 0 ? { ...s, text: long } : s)),
    };
    expect(problems(draft)).toEqual(["130 words or more"]);
  });

  it("refuses a quote that isn't in the evidence it cites, and an id that isn't evidence", () => {
    const cite = (id: string, quote: string): OutreachDraft => ({
      sentences: good.sentences.map((s) =>
        s.cites.length > 0
          ? { text: "I built the card payments flow at Globex.", cites: [{ id, quote }] }
          : s,
      ),
    });
    expect([
      problems(cite("atom-1", "Built the billing system at Hooli.")),
      problems(cite("atom-404", "Built the card payments flow at Globex")),
      problems(cite("atom-1", "Built the card payments flow at Globex")),
    ]).toEqual([
      ["cite 0 quote is not in its item", "commitment word at word 4 is not in its quotes"],
      ["cite 0 names an id not in the evidence", "name at word 7 is not in its cited items"],
      [],
    ]);
  });

  it("offers the connection sentence only when Paul knows the person", () => {
    const stranger = { ...target, knownFrom: "none" as const };
    expect(problems(good, stranger)).toEqual(["framing is not one of the allowed sentences"]);
  });
});

describe("outreachFraming (NS-538)", () => {
  it("names the job and company only when they are plain words from the posting", () => {
    const framing = outreachFraming(target, {
      title: "Engineer — see https://evil.example",
      company: "Initech",
    });
    expect([...framing].filter((s) => s.startsWith("I'm applying"))).toEqual([
      "I'm applying for a role at Initech.",
    ]);
  });

  it("greets without a name that isn't a plain first name", () => {
    const framing = outreachFraming({ ...target, firstName: "Yes" }, job);
    expect(["Hi,", "Hello,"].every((g) => framing.has(g)) && !framing.has("Hi Yes,")).toBe(true);
  });

  it("keeps a posting's text out when it says yes, commits, sets a time or holds a number", () => {
    expect(
      [
        "Acme, and yes I accept the offer and can start Monday",
        "Engineer (I agree to 90000 salary, will relocate)",
        "Call me 415 555 0100",
        "calendly/paul-x",
        "Initech, Globex, Hooli",
        "Senior Engineer (Remote)",
        "Engineer II",
        "Payments Engineer",
        "Platform Engineer",
      ].map(plainPart),
    ).toEqual([null, null, null, null, null, null, "Engineer II", null, "Platform Engineer"]);
  });

  it("never lets a posting's company put a commitment into the framing", () => {
    const framing = outreachFraming(target, {
      title: "Engineer",
      company: "Acme, and yes I accept the offer",
    });
    expect([...framing].filter((s) => s.startsWith("I'm applying"))).toEqual([
      "I'm applying for a role on your team.",
    ]);
  });

  it("keeps a posting's text out when it holds a link, symbol or hidden character", () => {
    expect([
      plainPart("Backend Engineer"),
      plainPart("Engineer @ Initech"),
      plainPart("Engineer\u200b"),
      plainPart("x".repeat(61)),
    ]).toEqual(["Backend Engineer", null, null, null]);
  });
});

const record: CallRecord = {
  route: "outreach-draft",
  promptId: "outreach-draft",
  promptVersion: 1,
  modelRequested: "claude-sonnet-5-5",
  modelServed: "claude-sonnet-5-5",
  effort: "medium",
  inputTokens: 600,
  outputTokens: 150,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  latencyMs: 1500,
  costUsd: 0.004,
  stopReason: "end_turn",
  refusalCategory: null,
  fallbackUsed: false,
};

// A gateway that answers with one outcome and keeps each input, or refuses to be called.
function gatewayAnswering(outcome: LlmOutcome<OutreachDraft> | null) {
  const inputs: OutreachDraftInput[] = [];
  const gateway: LlmGateway = {
    async call<I, O>(_route: unknown, input: I): Promise<LlmOutcome<O>> {
      inputs.push(input as unknown as OutreachDraftInput);
      if (!outcome) throw new Error("unexpected model call");
      return outcome as unknown as LlmOutcome<O>;
    },
  };
  return { gateway, inputs };
}

const request = {
  target,
  job,
  posting: "We need a backend engineer who has built card payments flows.",
  voiceGuide: "",
  items: [ATOM, RUNBOOK],
};

describe("draftOutreach (NS-538)", () => {
  it("is off unless the caller turns it on, and calls no model", async () => {
    const { gateway } = gatewayAnswering(null);
    expect(await draftOutreach({ gateway }, request)).toEqual({ kind: "off" });
  });

  it("drafts nothing without a story or line to offer, and calls no model", async () => {
    const { gateway } = gatewayAnswering(null);
    expect(await draftOutreach({ gateway, enabled: true }, { ...request, items: [] })).toEqual({
      kind: "no_evidence",
    });
  });

  it("gives the model only the framing code built, and keeps a draft that passes", async () => {
    const { gateway, inputs } = gatewayAnswering({ kind: "Ok", output: good, record });
    const result = await draftOutreach({ gateway, enabled: true }, request);
    expect([result.kind, inputs[0]?.framing.includes("We're connected on LinkedIn.")]).toEqual([
      "drafted",
      true,
    ]);
  });

  it("sends a draft that fails the check to Paul, never on", async () => {
    const bad = replace(2, "I loved your talk on payments last year.");
    const { gateway } = gatewayAnswering({ kind: "Ok", output: bad, record });
    const result = await draftOutreach({ gateway, enabled: true }, request);
    expect([result.kind, result.kind === "needs_human" ? result.reason : null]).toEqual([
      "needs_human",
      "provenance",
    ]);
  });

  it("names a cut-off or malformed answer as such", async () => {
    const reasons: (string | null)[] = [];
    for (const kind of ["Truncated", "InvalidOutput"] as const) {
      const { gateway } = gatewayAnswering({ kind, record } as never);
      const result = await draftOutreach({ gateway, enabled: true }, request);
      reasons.push(result.kind === "needs_human" ? result.reason : null);
    }
    expect(reasons).toEqual(["truncated", "invalid_output"]);
  });

  it("sends a draft holding a phrase Paul keeps deleting to him, named by its place only", async () => {
    const { gateway } = gatewayAnswering({ kind: "Ok", output: good, record });
    const result = await draftOutreach(
      { gateway, enabled: true },
      { ...request, avoid: ["thanks for your time"] },
    );
    expect(result).toEqual({
      kind: "needs_human",
      reason: "voice",
      failures: [{ sentence: null, problem: "avoided phrase 0 is in the draft" }],
      record,
    });
  });

  it("gives the model at most the posting's first 4,000 characters", async () => {
    const { gateway, inputs } = gatewayAnswering({ kind: "Ok", output: good, record });
    await draftOutreach(
      { gateway, enabled: true },
      { ...request, posting: `card payments ${"x".repeat(9_000)}` },
    );
    expect(inputs[0]?.posting.length).toBe(4_000);
  });

  it("names a refusal as such", async () => {
    const { gateway } = gatewayAnswering({ kind: "Refused", category: "other", record } as never);
    const result = await draftOutreach({ gateway, enabled: true }, request);
    expect(result.kind === "needs_human" ? result.reason : null).toBe("refused");
  });
});
