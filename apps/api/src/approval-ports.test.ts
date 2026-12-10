import { randomUUID } from "node:crypto";
import {
  type Db,
  fileAnswerDraft,
  fileReplyDraft,
  fileTypedAnswer,
  requestApproval,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { CandidateId, valueKeyId } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  dbApprovalPorts,
  MAX_TICKABLE,
  pickTicked,
  textSha256,
  tickableAnswer,
} from "./approval-ports.js";

// The approval queue's ports on the Gate's real write paths (NS-139), PGlite. Synthetic subjects.
const NOW = new Date("2026-11-25T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  await setGateClock(db, NOW);
});

afterEach(async () => {
  await close();
});

async function pending(kind: "answer" | "outreach"): Promise<string> {
  const r = await requestApproval(db, {
    candidateId,
    kind,
    subject: `${kind}:${randomUUID()}`,
    contentSha256: "c".repeat(64),
    facts: null,
    actor: "agent:answers",
    idempotencyKey: randomUUID(),
  });
  if (!r.ok) throw new Error(r.error.kind);
  return r.value.requestId;
}

describe("dbApprovalPorts", () => {
  it("lists the queue, decides as Paul, and the decided item leaves the queue", async () => {
    const ports = dbApprovalPorts(db, async () => candidateId);
    const a = await pending("answer");
    const b = await pending("outreach");
    // The Gate's clock is pinned, so both share a time and the queue orders them by id.
    expect((await ports.list(undefined)).map((p) => p.requestId).sort()).toEqual([a, b].sort());
    expect((await ports.list("outreach")).map((p) => p.requestId)).toEqual([b]);

    const decided = await ports.decide({ requestIds: [a], decision: "approve" });
    // The Gate's view of the stored decision row: recorded as Paul's.
    const view = decided.ok ? decided.value[0]?.result : undefined;
    expect(view?.ok && [view.value.decision, view.value.decidedBy]).toEqual(["approved", "user"]);
    expect((await ports.list(undefined)).map((p) => p.requestId)).toEqual([b]);
  });

  it("an undo inside the window puts the item back in the queue", async () => {
    const ports = dbApprovalPorts(db, async () => candidateId);
    const a = await pending("answer");
    const decided = await ports.decide({ requestIds: [a], decision: "approve" });
    const view = decided.ok ? decided.value[0]?.result : undefined;
    if (!view?.ok) throw new Error("not decided");
    expect(await ports.undo(view.value.decisionId)).toEqual({ ok: true, value: { requestId: a } });
    expect((await ports.list(undefined)).map((p) => p.requestId)).toEqual([a]);
  });

  it("reads a reply's stored draft, and finds the replies with none (NS-237)", async () => {
    const ports = dbApprovalPorts(db, async () => candidateId);
    const filed = await fileReplyDraft(db, {
      candidateId,
      reply: {
        gmailMessageId: "18c3f0a2b4d6e8f0",
        threadId: "18c3f0a2b4d6e8aa",
        envelope: {
          to: "jo@acme.example",
          subject: "Re: Your application",
          inReplyTo: "<m2@acme.example>",
          references: ["<m2@acme.example>"],
        },
        replyToOtherDomain: false,
        body: "Hi Jo, thank you.",
        cites: [],
        followUps: [],
      },
    });
    const replyId = filed.ok ? filed.value.requestId : "";
    const other = await pending("answer");
    expect([
      await ports.readReply(replyId),
      await ports.readReply(other),
      await ports.missingReplies([replyId, other]),
      await ports.otherDomainReplies([replyId, other]),
    ]).toEqual([
      {
        to: "jo@acme.example",
        replyToOtherDomain: false,
        subject: "Re: Your application",
        body: "Hi Jo, thank you.",
        cites: [],
        followUps: [],
      },
      null,
      [],
      [],
    ]);
  });

  it("reads an answer's stored draft as counts and texts, and finds the answers with none (NS-281)", async () => {
    const ports = dbApprovalPorts(db, async () => candidateId);
    const filed = await fileAnswerDraft(db, {
      candidateId,
      answerId: randomUUID(),
      applicationId,
      fieldName: "question_7",
      canonicalId: "why-this-company",
      kind: "company_specific",
      shortText: "I want to build billing tools here.",
      longText: null,
      confidence: 0.8,
      storyIds: [randomUUID()],
      atomIds: [randomUUID(), randomUUID()],
    });
    const draftId = filed.ok ? filed.value.requestId : "";
    const bare = await pending("answer");
    const otherCandidate = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    expect([
      await ports.readAnswer(draftId),
      await ports.readAnswer(bare),
      await ports.missingAnswers([draftId, bare]),
      // Another candidate's server reads nothing of it.
      await dbApprovalPorts(db, async () => otherCandidate).readAnswer(draftId),
    ]).toEqual([
      {
        canonicalId: "why-this-company",
        kind: "company_specific",
        shortText: "I want to build billing tools here.",
        longText: null,
        storyCount: 1,
        atomCount: 2,
      },
      null,
      [bare],
      null,
    ]);
  });

  it("says an answer Paul typed is his own (NS-341)", async () => {
    const ports = dbApprovalPorts(db, async () => candidateId);
    const filed = await fileTypedAnswer(db, {
      candidateId,
      applicationId,
      fieldName: "question_7",
      canonicalId: "why-this-company",
      kind: "company_specific",
      confidence: 0.8,
      text: "I want to build billing tools here.",
    });
    const found = await ports.readAnswer(filed.ok ? filed.value.requestId : "");
    expect([found?.writtenByYou, found?.storyCount, found?.atomCount]).toEqual([true, 0, 0]);
  });

  it("edits a reply as the server's candidate, never another's (NS-203)", async () => {
    const reply = {
      gmailMessageId: "18c3f0a2b4d6e8f1",
      threadId: "18c3f0a2b4d6e8ab",
      envelope: {
        to: "jo@acme.example",
        subject: "Re: Your application",
        inReplyTo: "<m3@acme.example>",
        references: ["<m3@acme.example>"],
      },
      replyToOtherDomain: false,
      body: "Hi Jo, thank you.",
      cites: [],
      followUps: [],
    };
    const filed = await fileReplyDraft(db, { candidateId, reply });
    if (!filed.ok) throw new Error(filed.error.kind);
    const other = CandidateId.parse((await seedApplication(db, "queued")).candidateId);
    const otherPorts = dbApprovalPorts(db, async () => other);
    expect(
      await otherPorts.editReply({ requestId: filed.value.requestId, body: "Hi Jo, thanks." }),
    ).toEqual({ ok: false, error: { kind: "NotFound" } });
    const ports = dbApprovalPorts(db, async () => candidateId);
    const edited = await ports.editReply({
      requestId: filed.value.requestId,
      body: "Hi Jo, thanks.",
    });
    if (!edited.ok) throw new Error(edited.error.kind);
    expect((await ports.readReply(edited.value.requestId))?.body).toBe("Hi Jo, thanks.");
  });
});

describe("ticking later-page values through the real ports (NS-162 slice 3)", () => {
  const SPONSOR = {
    value: {
      key: { source: "setting" as const, field: "needs_sponsorship" as const, qualifier: null },
      value: "No",
      maxUses: 1,
    },
    question: "Will you now or in the future require visa sponsorship?",
  };

  it("offers nothing and ticks nothing behind a request with no general filler package", async () => {
    const ports = dbApprovalPorts(db, async () => candidateId);
    const a = await pending("answer");
    expect([
      await ports.tickableLater(a),
      await ports.tickLater({
        requestId: a,
        ticks: [{ id: "setting:needs_sponsorship:", sha: textSha256("No") }],
      }),
    ]).toEqual([null, { ok: false, error: { kind: "NotFound" } }]);
  });

  it("offers a waiting request's tickable settings, and nothing once it no longer waits", () => {
    const context = {
      firstPage: [],
      laterPageValues: [],
      settings: [{ field: "needs_sponsorship" as const, qualifier: "", value: "no" }],
      bank: [],
      companyName: null,
      oracle: false,
      pending: true,
    };
    expect([tickableAnswer(context), tickableAnswer({ ...context, pending: false })]).toEqual([
      [
        {
          id: "setting:needs_sponsorship:",
          question: SPONSOR.question,
          value: "No",
          sha: textSha256("No"),
        },
      ],
      [],
    ]);
  });

  it("offers a banked answer with its whole text after the settings", () => {
    const context = {
      firstPage: [],
      laterPageValues: [],
      settings: [{ field: "needs_sponsorship" as const, qualifier: "", value: "no" }],
      bank: [
        {
          canonicalId: "about-yourself",
          shortText: "I build backend services.",
          longText: null,
          answerId: "a-1",
          version: 1,
          kind: "reusable_narrative" as const,
          storyIds: [],
          atomIds: [],
          useCount: 0,
        },
      ],
      companyName: "Example Corp",
      oracle: false,
      pending: true,
    };
    expect(tickableAnswer(context)?.map((t) => [t.id, t.value])).toEqual([
      ["setting:needs_sponsorship:", "No"],
      [valueKeyId({ source: "answer", code: "about-yourself" }), "I build backend services."],
    ]);
  });

  it("offers an Oracle package only the settings its sections may take, and no banked answer", () => {
    const context = {
      firstPage: [],
      laterPageValues: [],
      settings: [
        { field: "needs_sponsorship" as const, qualifier: "", value: "no" },
        { field: "salary_expectation" as const, qualifier: "", value: "100000" },
        { field: "previously_employed" as const, qualifier: "Example Corp", value: "no" },
        { field: "previously_employed" as const, qualifier: "Other Corp", value: "yes" },
      ],
      bank: [
        {
          canonicalId: "about-yourself",
          shortText: "I build backend services.",
          longText: null,
          answerId: "a-1",
          version: 1,
          kind: "reusable_narrative" as const,
          storyIds: [],
          atomIds: [],
          useCount: 0,
        },
      ],
      companyName: "Example Corp",
      oracle: true,
      pending: true,
    };
    expect(tickableAnswer(context)?.map((t) => t.id)).toEqual([
      "setting:needs_sponsorship:",
      valueKeyId({ source: "setting", field: "previously_employed", qualifier: "Example Corp" }),
    ]);
  });

  it("offers at most the page's limit, settings first", () => {
    const years = Array.from({ length: MAX_TICKABLE + 5 }, (_, i) => ({
      field: "years_of_experience" as const,
      qualifier: `Skill${i}`,
      value: "3",
    }));
    const context = {
      firstPage: [],
      laterPageValues: [],
      settings: years,
      bank: [],
      companyName: null,
      oracle: false,
      pending: true,
    };
    expect(tickableAnswer(context)?.length).toBe(MAX_TICKABLE);
  });

  it("takes only values still offered, and refuses an id that isn't, by its place", () => {
    const sponsor = { id: "setting:needs_sponsorship:", sha: textSha256("No") };
    expect([
      pickTicked([SPONSOR], [sponsor]),
      pickTicked([SPONSOR], [sponsor, { id: "setting:salary_expectation:", sha: textSha256("1") }]),
    ]).toEqual([
      { ok: true, value: [SPONSOR.value] },
      { ok: false, error: { kind: "InvalidRequest", fields: ["ticks.1"] } },
    ]);
  });

  it("refuses a tick whose text changed since the page showed it, by its place", () => {
    const shown = { id: "setting:needs_sponsorship:", sha: textSha256("Yes") };
    expect(pickTicked([SPONSOR], [shown])).toEqual({
      ok: false,
      error: { kind: "InvalidRequest", fields: ["ticks.0"] },
    });
  });
});
