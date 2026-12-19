import type { VerifyError } from "@northstar/db";
import {
  err,
  type OutreachPackage,
  ok,
  outreachContentSha256,
  outreachFollowUpSubject,
  outreachSubject,
} from "@northstar/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OUTREACH_SUBSYSTEM, type OutreachMailPorts, writeOutreachDraft } from "./outreach.js";
import {
  CANDIDATE,
  composeAccess,
  created,
  DECISION,
  fakeGmail,
  fakeLedger,
  json,
  REQUEST,
} from "./test/fixtures.js";

// Synthetic notes only (example.com, invented people).
const TARGET = "33333333-3333-4333-8333-333333333333";
const NOTE: OutreachPackage = {
  targetId: TARGET,
  to: "dana.reyes@example.com",
  subject: "Platform engineer role at Example Co",
  body: "Hi Dana, I applied for the platform engineer role. Would you share how the team works?",
  cites: ["atom-1"],
};

const stored = (
  pkg: OutreachPackage = NOTE,
  contentSha256 = outreachContentSha256(pkg),
  followUp = false,
) => ({
  ...pkg,
  contentSha256,
  followUp,
  emailStatus: "verified" as const,
  firstName: "Dana",
  lastName: "Reyes",
});

type Options = {
  fetch: typeof globalThis.fetch;
  note?: ReturnType<typeof stored> | null;
  refusal?: VerifyError;
  decidedBy?: "user" | "policy";
  off?: string;
  // Paused only from the given isOn call on (1-based), to pause after the claim.
  offFromCall?: number;
  // The note read again after the claim (an opt-out or Forget in between gives null).
  noteAfterClaim?: ReturnType<typeof stored> | null;
  ledger?: ReturnType<typeof fakeLedger>;
  // The run's clock (writeOutreachDraft's budget).
  clock?: () => number;
};

function ports(o: Options) {
  const verified: unknown[] = [];
  const marks: string[] = [];
  const ledger = o.ledger ?? fakeLedger();
  let reads = 0;
  let switchCalls = 0;
  const p: OutreachMailPorts = {
    readOutreachDraft: async () => {
      reads++;
      if (reads > 1 && o.noteAfterClaim !== undefined) return o.noteAfterClaim;
      return o.note === undefined ? stored() : o.note;
    },
    verifyApproval: async (input) => {
      verified.push(input);
      if (o.refusal) return err(o.refusal);
      return ok({
        decisionId: DECISION,
        requestId: REQUEST,
        decidedBy: o.decidedBy ?? "user",
        effectiveAt: new Date(0),
      });
    },
    // The fake ledger's claim, with the attempt number the database's claim hands back.
    claimDraft: async (c, d) => {
      const got = await ledger.claimDraft(c, d);
      return got.state === "new" ? { state: "new", attempt: 1 } : got;
    },
    recordDraft: ledger.recordDraft,
    markNothingWritten: async (_c, decisionId, attempt) => {
      marks.push(`${decisionId}#${attempt}`);
    },
    ...(o.clock ? { now: o.clock } : {}),
    guard: () => ({
      isOn: async (subsystem) => {
        switchCalls++;
        if (o.offFromCall !== undefined && switchCalls < o.offFromCall) return true;
        return subsystem !== o.off;
      },
      acquire: async () => ({ allowed: true, probe: false }),
      report: async () => {},
    }),
  };
  vi.stubGlobal("fetch", o.fetch);
  return { ports: p, verified, ledger, marks };
}

const input = { candidateId: CANDIDATE, decisionId: DECISION, requestId: REQUEST };

function sentMessage(body: string | undefined): { message: Record<string, string>; text: string } {
  const message = (JSON.parse(body ?? "{}") as { message: Record<string, string> }).message;
  return { message, text: Buffer.from(message.raw ?? "", "base64url").toString("utf8") };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("writeOutreachDraft (NS-538, ADR-0085)", () => {
  it("creates one draft in a new thread with the approved address, subject, body and marker", async () => {
    const gmail = fakeGmail(() => created("18c2f0a1b2c3d4aa"));
    const { ports: p, ledger } = ports({ fetch: gmail.fetch });
    const result = await writeOutreachDraft(p, composeAccess(), input);
    expect(result).toEqual({
      ok: true,
      value: { kind: "created", draftMessageId: "18c2f0a1b2c3d4aa" },
    });
    expect(gmail.calls.map((c) => [c.method, c.url])).toEqual([
      ["POST", "https://gmail.googleapis.com/gmail/v1/users/me/drafts"],
    ]);
    const { message, text } = sentMessage(gmail.calls[0]?.body);
    expect(Object.keys(message)).toEqual(["raw"]);
    const [head, body] = text.split("\r\n\r\n");
    expect(head?.split("\r\n")).toEqual([
      "To: dana.reyes@example.com",
      "Subject: Platform engineer role at Example Co",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
    ]);
    expect(Buffer.from(body?.replace(/\r\n/g, "") ?? "", "base64").toString("utf8")).toBe(
      NOTE.body,
    );
    expect(ledger.rows.get(DECISION)).toBe("18c2f0a1b2c3d4aa");
  });

  it("asks the Gate for this exact note twice, before the claim and again right before Gmail", async () => {
    const gmail = fakeGmail(() => created());
    const { ports: p, verified } = ports({ fetch: gmail.fetch });
    await writeOutreachDraft(p, composeAccess(), input);
    const asked = {
      candidateId: CANDIDATE,
      decisionId: DECISION,
      kind: "outreach",
      subject: outreachSubject(TARGET),
      contentSha256: outreachContentSha256(NOTE),
    };
    expect(verified).toEqual([asked, asked]);
  });

  it("asks the Gate for a follow-up under the follow-up's own subject (slice 4c-3)", async () => {
    const gmail = fakeGmail(() => created());
    const note = stored(NOTE, outreachContentSha256(NOTE), true);
    const { ports: p, verified } = ports({ fetch: gmail.fetch, note });
    await writeOutreachDraft(p, composeAccess(), input);
    expect((verified as { subject: string }[]).map((v) => v.subject)).toEqual([
      outreachFollowUpSubject(TARGET),
      outreachFollowUpSubject(TARGET),
    ]);
  });

  it("writing the same approval twice makes one draft", async () => {
    const gmail = fakeGmail(() => created("18c2f0a1b2c3d4aa"));
    const ledger = fakeLedger();
    const first = ports({ fetch: gmail.fetch, ledger });
    await writeOutreachDraft(first.ports, composeAccess(), input);
    const second = await writeOutreachDraft(first.ports, composeAccess(), input);
    expect([second, gmail.calls.length]).toEqual([
      { ok: true, value: { kind: "already_created", draftMessageId: "18c2f0a1b2c3d4aa" } },
      1,
    ]);
  });

  it("refuses a note it can't read (none stored, or the person opted out) and calls nothing", async () => {
    const gmail = fakeGmail(() => created());
    const { ports: p, verified } = ports({ fetch: gmail.fetch, note: null });
    expect([await writeOutreachDraft(p, composeAccess(), input), verified, gmail.calls]).toEqual([
      { ok: false, error: { kind: "NotFound" } },
      [],
      [],
    ]);
  });

  it("refuses a stored note that no longer hashes to its stored hash, before the Gate", async () => {
    const gmail = fakeGmail(() => created());
    const tampered = stored(
      { ...NOTE, to: "someone.else@example.com" },
      outreachContentSha256(NOTE),
    );
    const { ports: p, verified } = ports({ fetch: gmail.fetch, note: tampered });
    expect([await writeOutreachDraft(p, composeAccess(), input), verified, gmail.calls]).toEqual([
      { ok: false, error: { kind: "ContentMismatch" } },
      [],
      [],
    ]);
  });

  it.each([
    "NotFound",
    "Rejected",
    "Undone",
    "SubjectMismatch",
    "ContentChanged",
    "Withdrawn",
  ] as const)(
    "sends nothing to Gmail and claims nothing when the Gate answers %s",
    async (refusal) => {
      const gmail = fakeGmail(() => created());
      const { ports: p, ledger } = ports({ fetch: gmail.fetch, refusal: { kind: refusal } });
      expect([
        await writeOutreachDraft(p, composeAccess(), input),
        gmail.calls,
        ledger.rows.size,
      ]).toEqual([{ ok: false, error: { kind: "NotApproved", reason: refusal } }, [], 0]);
    },
  );

  it("refuses an approval that isn't Paul's own decision", async () => {
    const gmail = fakeGmail(() => created());
    const { ports: p, ledger } = ports({ fetch: gmail.fetch, decidedBy: "policy" });
    expect([
      await writeOutreachDraft(p, composeAccess(), input),
      gmail.calls,
      ledger.rows.size,
    ]).toEqual([{ ok: false, error: { kind: "NotApproved", reason: "NotByPaul" } }, [], 0]);
  });

  it.each(["gmail_drafts", OUTREACH_SUBSYSTEM])(
    "holds the note back and claims nothing while %s is paused",
    async (off) => {
      const gmail = fakeGmail(() => created());
      const { ports: p, ledger } = ports({ fetch: gmail.fetch, off });
      expect([
        await writeOutreachDraft(p, composeAccess(), input),
        gmail.calls,
        ledger.rows.size,
      ]).toEqual([
        { ok: false, error: { kind: "HeldBack", by: "kill_switch", what: off, retryAt: null } },
        [],
        0,
      ]);
    },
  );

  it("writes nothing after an earlier run's unknown outcome, so a second draft can't appear", async () => {
    const gmail = fakeGmail(() => created());
    const ledger = fakeLedger();
    ledger.rows.set(DECISION, null);
    const { ports: p } = ports({ fetch: gmail.fetch, ledger });
    expect([await writeOutreachDraft(p, composeAccess(), input), gmail.calls]).toEqual([
      { ok: false, error: { kind: "OutcomeUnknown" } },
      [],
    ]);
  });

  it("marks the attempt as writing nothing when Gmail answers 429, so the note waits for a later run", async () => {
    const gmail = fakeGmail(() =>
      json(429, { error: { errors: [{ reason: "rateLimitExceeded" }] } }),
    );
    const { ports: p, marks } = ports({ fetch: gmail.fetch });
    const thrown = await writeOutreachDraft(p, composeAccess(), input).catch((e: Error) => e.name);
    expect([thrown, marks]).toEqual(["DraftWriteError", [`${DECISION}#1`]]);
  });

  it("leaves the attempt in doubt when Gmail answers 503, since a draft may have been made", async () => {
    const gmail = fakeGmail(() => json(503, {}));
    const { ports: p, marks } = ports({ fetch: gmail.fetch });
    const thrown = await writeOutreachDraft(p, composeAccess(), input).catch((e: Error) => e.name);
    expect([thrown, marks]).toEqual(["DraftWriteError", []]);
  });

  it("writes nothing, and marks the attempt, when the person opts out after the claim", async () => {
    const gmail = fakeGmail(() => created());
    const { ports: p, marks } = ports({ fetch: gmail.fetch, noteAfterClaim: null });
    expect([await writeOutreachDraft(p, composeAccess(), input), gmail.calls, marks]).toEqual([
      { ok: false, error: { kind: "NotFound" } },
      [],
      [`${DECISION}#1`],
    ]);
  });

  it("writes nothing, and marks the attempt, when outreach is paused after the claim", async () => {
    const gmail = fakeGmail(() => created());
    // The two switches are asked before the claim (calls 1–2); the pause lands after it.
    const { ports: p, marks } = ports({
      fetch: gmail.fetch,
      off: OUTREACH_SUBSYSTEM,
      offFromCall: 3,
    });
    const result = await writeOutreachDraft(p, composeAccess(), input);
    expect([result, gmail.calls, marks]).toEqual([
      {
        ok: false,
        error: { kind: "HeldBack", by: "kill_switch", what: OUTREACH_SUBSYSTEM, retryAt: null },
      },
      [],
      [`${DECISION}#1`],
    ]);
  });

  it("writes nothing, and marks its own attempt, when the run stalled past its budget after the claim", async () => {
    const gmail = fakeGmail(() => created());
    let t = 0;
    // Each look at the clock is three minutes later: past the two-minute budget by the create.
    const { ports: p, marks } = ports({ fetch: gmail.fetch, clock: () => (t += 3 * 60_000) });
    const result = await writeOutreachDraft(p, composeAccess(), input);
    expect([result.ok ? "written" : result.error.kind, gmail.calls, marks]).toEqual([
      "InProgress",
      [],
      [`${DECISION}#1`],
    ]);
  });

  it("returns needs_human (scope_missing) and calls nothing when the grant lacks gmail.compose", async () => {
    const gmail = fakeGmail(() => created());
    const { ports: p } = ports({ fetch: gmail.fetch });
    const readonly = composeAccess(["https://www.googleapis.com/auth/gmail.readonly"]);
    expect([await writeOutreachDraft(p, readonly, input), gmail.calls]).toEqual([
      { ok: true, value: { kind: "needs_human", reason: "scope_missing" } },
      [],
    ]);
  });
});
