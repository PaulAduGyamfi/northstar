import { randomUUID } from "node:crypto";
import type { Db } from "@northstar/db";
import {
  assignTag,
  claimSubmission,
  schema as dbSchema,
  decideApprovals,
  readFeed,
  recordMailClassification,
  recordMailLink,
  recordNeedsHuman,
  recordSubmitPressed,
  requestApproval,
  setKillSwitch,
} from "@northstar/db";
import { createTestDb, seedApplication, setGateClock } from "@northstar/db/testing";
import { type ApplicationStatus, CandidateId, UNDO_WINDOW_MS } from "@northstar/domain";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MAIL_STATUS_SWITCH,
  MAX_STATUS_ACTIONS,
  runStatusMoves,
  type StatusCandidate,
} from "./status.js";
import { dbStatusDeps } from "./status-db.js";

// Emails that move a status (NS-321): the step on fakes, then end to end on PGlite with the
// stored ports. Invented Gmail ids only.

const NOW = new Date(Date.UTC(2026, 11, 3, 12));

function row(over: Partial<StatusCandidate> = {}): StatusCandidate {
  return {
    gmailMessageId: "18c3f0a2b4d6ea01",
    applicationId: "11111111-1111-4111-8111-111111111111",
    kind: "rejection",
    source: "match",
    verifiedBy: "company",
    classifiedBy: "rules",
    status: "submitted",
    ...over,
  };
}

function fakes(rows: StatusCandidate[]) {
  const moves: [string, ApplicationStatus, ApplicationStatus][] = [];
  const proposals: [string, ApplicationStatus, string][] = [];
  const clears: string[] = [];
  let reads = 0;
  const deps = {
    now: () => NOW,
    isOn: async () => true,
    candidates: async () => {
      reads++;
      return rows;
    },
    move: async (c: StatusCandidate, to: ApplicationStatus) => {
      moves.push([c.gmailMessageId, c.status, to]);
      return { ok: true as const };
    },
    propose: async (c: StatusCandidate, to: ApplicationStatus, reason: string) => {
      proposals.push([c.gmailMessageId, to, reason]);
      return { ok: true as const };
    },
    clearHandoff: async (c: StatusCandidate) => {
      clears.push(c.gmailMessageId);
      return "cleared" as const;
    },
  };
  return { deps, moves, proposals, clears, reads: () => reads };
}

describe("runStatusMoves on fakes", () => {
  it("reads and writes nothing while Paul paused it, and says so", async () => {
    const f = fakes([row()]);
    const r = await runStatusMoves({ ...f.deps, isOn: async () => false });
    expect([r.paused, f.reads(), f.moves, f.proposals, r.stoppedBy]).toEqual([
      true,
      0,
      [],
      [],
      null,
    ]);
  });

  it("stops writing as soon as Paul pauses it during a run", async () => {
    const f = fakes([
      row({ gmailMessageId: "a1", applicationId: "a" }),
      row({ gmailMessageId: "a2", applicationId: "b" }),
      row({ gmailMessageId: "a3", applicationId: "c" }),
    ]);
    // On at the start and for the first write, then paused.
    const answers = [true, true, false];
    const r = await runStatusMoves({ ...f.deps, isOn: async () => answers.shift() ?? false });
    expect([r.paused, r.moved, f.moves.map((m) => m[0])]).toEqual([true, 1, ["a1"]]);
  });

  it("stops without reading when the switch can't be read, never counting it as on", async () => {
    const f = fakes([row()]);
    const r = await runStatusMoves({
      ...f.deps,
      isOn: async () => {
        throw new TypeError("no database");
      },
    });
    expect([r.paused, r.stoppedBy, f.reads(), f.moves]).toEqual([false, "TypeError", 0, []]);
  });

  it("moves on a verified match and proposes on an unverified one or one Paul linked", async () => {
    const f = fakes([
      row({ gmailMessageId: "a1" }),
      row({ gmailMessageId: "a2", applicationId: "b", verifiedBy: null }),
      row({ gmailMessageId: "a3", applicationId: "c", source: "other", verifiedBy: null }),
    ]);
    const r = await runStatusMoves(f.deps);
    expect([f.moves, f.proposals, r.moved, r.proposed]).toEqual([
      [["a1", "submitted", "rejected"]],
      [
        ["a2", "rejected", "sender_not_verified"],
        ["a3", "rejected", "link_not_deterministic"],
      ],
      1,
      1 + 1,
    ]);
  });

  it("asks Paul before closing an application on the model's reading of an email", async () => {
    const f = fakes([row({ classifiedBy: "model" })]);
    const r = await runStatusMoves(f.deps);
    expect([f.moves, f.proposals, r.proposed]).toEqual([
      [],
      [["18c3f0a2b4d6ea01", "rejected", "model_classified"]],
      1,
    ]);
  });

  it("writes nothing for a kind with no status, the same status or an illegal move", async () => {
    const f = fakes([
      row({ kind: "recruiter_inbound" }),
      row({ kind: "rejection", status: "rejected" }),
      row({ kind: "confirmation", status: "in_process" }),
    ]);
    const r = await runStatusMoves(f.deps);
    expect([f.moves, f.proposals, r.moved, r.proposed]).toEqual([[], [], 0, 0]);
  });

  it("decides a second email about one application from the first one's move", async () => {
    const f = fakes([
      row({ gmailMessageId: "a1", kind: "confirmation" }),
      row({ gmailMessageId: "a2", kind: "interview_request" }),
    ]);
    await runStatusMoves(f.deps);
    expect(f.moves).toEqual([
      ["a1", "submitted", "confirmed"],
      ["a2", "confirmed", "in_process"],
    ]);
  });

  it("counts a refused move and goes on with the rest", async () => {
    const f = fakes([
      row({ gmailMessageId: "a1" }),
      row({ gmailMessageId: "a2", applicationId: "b" }),
    ]);
    let first = true;
    const r = await runStatusMoves({
      ...f.deps,
      move: async (c, to) => {
        if (first) {
          first = false;
          return { ok: false };
        }
        return f.deps.move(c, to);
      },
    });
    expect([r.moved, r.refused, f.moves.map((m) => m[0])]).toEqual([1, 1, ["a2"]]);
  });

  it("writes at most its limit a run and says more are waiting", async () => {
    const rows = Array.from({ length: MAX_STATUS_ACTIONS + 3 }, (_, i) =>
      row({ gmailMessageId: `a${i}`, applicationId: `app${i}` }),
    );
    const f = fakes(rows);
    const r = await runStatusMoves(f.deps);
    expect([r.moved, r.moreWaiting]).toEqual([MAX_STATUS_ACTIONS, true]);
  });

  it("asks to clear a handoff for a rules-sorted confirmation from the company's own domain", async () => {
    const f = fakes([row({ kind: "confirmation", status: "needs_human" })]);
    const r = await runStatusMoves(f.deps);
    expect([f.clears, f.moves, f.proposals, r.cleared, r.moved]).toEqual([
      ["18c3f0a2b4d6ea01"],
      [],
      [],
      1,
      0,
    ]);
  });

  it("never clears a handoff on a weaker email, and proposes nothing for it either", async () => {
    const f = fakes([
      row({
        gmailMessageId: "a1",
        kind: "confirmation",
        status: "needs_human",
        classifiedBy: "model",
      }),
      row({ gmailMessageId: "a2", kind: "confirmation", status: "needs_human", verifiedBy: "ats" }),
      row({ gmailMessageId: "a3", kind: "confirmation", status: "needs_human", source: "other" }),
      row({ gmailMessageId: "a4", kind: "rejection", status: "needs_human" }),
    ]);
    const r = await runStatusMoves(f.deps);
    expect([f.clears, f.moves, f.proposals, r.cleared]).toEqual([[], [], [], 0]);
  });

  it("reads confirmations about an application waiting on Paul too", async () => {
    let asked: ReadonlyArray<{ kind: string; from: readonly string[] }> = [];
    const f = fakes([]);
    await runStatusMoves({
      ...f.deps,
      candidates: async (_since, movable) => {
        asked = movable;
        return [];
      },
    });
    expect(asked.some((m) => m.kind === "confirmation" && m.from.includes("needs_human"))).toBe(
      true,
    );
  });

  it("counts a handoff that moved on meanwhile as refused and one with nothing to clear as nothing", async () => {
    const f = fakes([
      row({
        gmailMessageId: "a1",
        applicationId: "a",
        kind: "confirmation",
        status: "needs_human",
      }),
      row({
        gmailMessageId: "a2",
        applicationId: "b",
        kind: "confirmation",
        status: "needs_human",
      }),
    ]);
    const answers = ["changed", "not_eligible"] as const;
    let i = 0;
    const r = await runStatusMoves({
      ...f.deps,
      clearHandoff: async () => answers[i++] ?? "cleared",
    });
    expect([r.cleared, r.refused]).toEqual([0, 1]);
  });

  it("clears nothing while Paul paused it during a run", async () => {
    const f = fakes([row({ kind: "confirmation", status: "needs_human" })]);
    const answers = [true, false];
    const r = await runStatusMoves({ ...f.deps, isOn: async () => answers.shift() ?? false });
    expect([r.paused, f.clears]).toEqual([true, []]);
  });

  it("stops with the error's name when the database fails", async () => {
    const f = fakes([]);
    const r = await runStatusMoves({
      ...f.deps,
      candidates: async () => {
        throw new TypeError("boom with private detail");
      },
    });
    expect(r.stoppedBy).toBe("TypeError");
  });
});

describe("runStatusMoves on PGlite", () => {
  let db: Db;
  let close: () => Promise<void>;
  let candidateId: CandidateId;
  let applicationId: string;

  beforeEach(async () => {
    ({ db, close } = await createTestDb());
    const seeded = await seedApplication(db, "submitted");
    candidateId = CandidateId.parse(seeded.candidateId);
    applicationId = seeded.applicationId;
  });
  afterEach(() => close());

  // A verified sender is the company's own domain unless `by` says otherwise (NS-335).
  async function email(
    id: string,
    kind: string,
    senderVerified: boolean,
    by: "company" | "ats" | null = senderVerified ? "company" : null,
  ) {
    await recordMailLink(db, {
      candidateId,
      message: { id, threadId: id, receivedAt: new Date(Date.UTC(2026, 11, 1, 9)) },
      decision: { kind: "linked", applicationId, step: "sender", senderVerified, verifiedBy: by },
    });
    await recordMailClassification(db, {
      candidateId,
      gmailMessageId: id,
      result: { outcome: "classified", kind, stageSignal: "none", decidedBy: "rules" },
    });
  }

  const status = async () =>
    (
      await db
        .select({ status: dbSchema.application.status })
        .from(dbSchema.application)
        .where(eq(dbSchema.application.id, applicationId))
    )[0]?.status;

  it("recovers an old tagged post-submit stop after a Gmail outage without a model or a second send", async () => {
    await db
      .update(dbSchema.application)
      .set({ status: "needs_human" })
      .where(eq(dbSchema.application.id, applicationId));
    await assignTag(db, { candidateId, target: { applicationId }, newTag: () => "abcdef" });
    await setGateClock(db, NOW);
    const requested = await requestApproval(db, {
      candidateId,
      kind: "application_package",
      subject: `application_package:${randomUUID()}`,
      contentSha256: "e".repeat(64),
      facts: null,
      actor: "agent:apply",
      idempotencyKey: randomUUID(),
    });
    if (!requested.ok) throw new Error(requested.error.kind);
    const approved = await decideApprovals(db, {
      candidateId,
      requestIds: [requested.value.requestId],
      decision: "approve",
    });
    const decision = approved.ok ? approved.value[0]?.result : undefined;
    if (!decision?.ok) throw new Error("not approved");
    await setGateClock(db, new Date(NOW.getTime() + UNDO_WINDOW_MS));
    const claim = await claimSubmission(db, {
      candidateId,
      applicationId,
      decisionId: decision.value.decisionId,
      ats: "ashby",
      postingId: "job-1:boards.example.com/acme/jobs/1",
    });
    if (!claim.ok || !claim.value.claimed) throw new Error("not claimed");
    const id = claim.value.submission.submissionId;
    expect((await recordSubmitPressed(db, candidateId, id)).ok).toBe(true);
    expect(
      (
        await recordNeedsHuman(
          db,
          candidateId,
          id,
          "no_confirmation",
          "https://boards.example.com/acme/jobs/1",
        )
      ).ok,
    ).toBe(true);
    const receivedAt = new Date(NOW.getTime() + UNDO_WINDOW_MS + 1000);
    const message = { id: "ad01", threadId: "ad01", receivedAt };
    const headers = {
      ...message,
      from: "jobs@example.com",
      senderDomain: "ashbyhq.com",
      authenticationResults: "mx.google.com; dmarc=pass header.from=ashbyhq.com",
      deliveredTo: "test+ns-abcdef@example.com",
      subject: "Thanks for your interest in Example Corp!",
    };
    let reads = 0;
    let searches = 0;
    const since = new Date("2027-04-01T00:00:00Z");
    const deps = dbStatusDeps(
      db,
      candidateId,
      () => since,
      {
        getFull: async () => {
          reads++;
          if (reads === 1) throw new TypeError("offline");
          return {
            ...headers,
            body: "Thank you so much for applying to the Backend Engineer role.",
          };
        },
      },
      {
        before: since,
        gmail: {
          listIds: async (query) => {
            searches++;
            expect(query).toContain("deliveredto:test+ns-abcdef@example.com");
            // A full first page of verification mail is skipped without a mail_link.
            return [
              message,
              ...Array.from({ length: 10 }, (_, i) => ({ ...message, id: `a0${i}` })),
            ];
          },
          getHeaders: async (id) =>
            id === message.id
              ? headers
              : { ...headers, id, subject: "Verify your email for your application" },
        },
        step: {
          mailbox: "test@example.com",
          openWindows: async () => [],
          readLinkedThreads: async () => new Map(),
          readTags: async () => [{ tag: "abcdef", applicationId, tenantKey: null }],
          readCandidates: async () => [{ applicationId, ats: ["ashby"], createdAt: NOW }],
          record: (input) => recordMailLink(db, { candidateId, ...input }),
        },
      },
    );
    expect((await runStatusMoves({ ...deps, isOn: async () => false })).paused).toBe(true);
    expect(reads).toBe(0);
    expect((await runStatusMoves(deps)).moreWaiting).toBe(true);
    expect(reads).toBe(0);
    expect((await runStatusMoves(deps)).stoppedBy).toBe("TypeError");
    expect(await status()).toBe("needs_human");
    expect(await runStatusMoves(deps)).toMatchObject({ cleared: 1, stoppedBy: null });
    expect(await status()).toBe("confirmed");
    expect((await runStatusMoves(deps)).cleared).toBe(0);
    expect(reads).toBe(2);
    expect(searches).toBe(2);
  });

  it("a verified rejection closes the application by itself, once", async () => {
    await email("18c3f0a2b4d6eb01", "rejection", true);
    const first = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    const second = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    expect([first.moved, second.moved, second.proposed, await status()]).toEqual([
      1,
      0,
      0,
      "rejected",
    ]);
  });

  it("moves nothing while Paul paused it, then moves once he resumes it", async () => {
    await email("18c3f0a2b4d6eb09", "rejection", true);
    const flip = (enabled: boolean) =>
      setKillSwitch(db, {
        candidateId,
        subsystem: MAIL_STATUS_SWITCH,
        enabled,
        actor: "user",
        reason: "Paul flipped it",
      });
    expect((await flip(false)).ok).toBe(true);
    const paused = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    const before = await status();
    await flip(true);
    const resumed = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    expect([paused.paused, paused.moved, before, resumed.moved, await status()]).toEqual([
      true,
      0,
      "submitted",
      1,
      "rejected",
    ]);
  });

  it("a rejection only the job site's mail domain vouched for is a proposal, never a move", async () => {
    await email("18c3f0a2b4d6eb0a", "rejection", true, "ats");
    const r = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    const feed = await readFeed(db, candidateId, { limit: 5 });
    expect([
      r.moved,
      r.proposed,
      await status(),
      feed.some((i) => i.type === "mail.status_proposed"),
    ]).toEqual([0, 1, "submitted", true]);
  });

  it("a verified link stored before NS-335 never moves a status by itself", async () => {
    await recordMailLink(db, {
      candidateId,
      message: {
        id: "18c3f0a2b4d6eb0b",
        threadId: "18c3f0a2b4d6eb0b",
        receivedAt: new Date(Date.UTC(2026, 11, 1, 9)),
      },
      decision: { kind: "linked", applicationId, step: "tag", senderVerified: true },
    });
    await recordMailClassification(db, {
      candidateId,
      gmailMessageId: "18c3f0a2b4d6eb0b",
      result: { outcome: "classified", kind: "rejection", stageSignal: "none", decidedBy: "rules" },
    });
    const r = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    expect([r.moved, r.proposed, await status()]).toEqual([0, 1, "submitted"]);
  });

  it("a verified interview request moves the application to interviewing", async () => {
    await email("18c3f0a2b4d6eb02", "interview_request", true);
    await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    expect(await status()).toBe("in_process");
  });

  it("an unverified sender files one proposal, moves nothing and shows in the feed", async () => {
    await email("18c3f0a2b4d6eb03", "rejection", false);
    const first = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    const second = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    const feed = await readFeed(db, candidateId, { limit: 5 });
    expect([
      first.proposed,
      second.proposed,
      await status(),
      feed.find((i) => i.type === "mail.status_proposed")?.line,
    ]).toEqual([
      1,
      0,
      "submitted",
      "An email may mean: the application is closed. Check it in the Inbox",
    ]);
  });
  it("a verified confirmation about an application with no stopped run clears nothing and moves nothing", async () => {
    await db
      .update(dbSchema.application)
      .set({ status: "needs_human" })
      .where(eq(dbSchema.application.id, applicationId));
    await email("18c3f0a2b4d6eb0c", "confirmation", true);
    const r = await runStatusMoves(dbStatusDeps(db, candidateId, () => NOW));
    expect([r.cleared, r.moved, r.refused, r.stoppedBy, await status()]).toEqual([
      0,
      0,
      0,
      null,
      "needs_human",
    ]);
  });
});
