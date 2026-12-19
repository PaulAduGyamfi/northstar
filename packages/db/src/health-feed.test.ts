import { randomUUID } from "node:crypto";
import { CandidateId, FAILURE_THRESHOLD } from "@northstar/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { acquireCall, recordCallOutcome } from "./breaker-write.js";
import type { Db } from "./db.js";
import { readFeed, readFeedAfter } from "./feed-read.js";
import { PREFERENCE_DEFAULTS, savePreferences } from "./fit-write.js";
import { readSystemHealth } from "./health-read.js";
import { setKillSwitch } from "./kill-switch-write.js";
import { writeProfileImport } from "./profile-write.js";
import { candidate, domainEvent } from "./schema.js";
import { createTestDb } from "./test/pglite.js";
import { addWatch, savePollResult } from "./watch-write.js";

const T0 = new Date("2026-11-25T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
});

afterEach(async () => {
  await close();
});

// Opens a dependency's breaker the way callers do: FAILURE_THRESHOLD failed calls in a row.
async function openBreaker(dependency: string): Promise<void> {
  for (let i = 0; i < FAILURE_THRESHOLD; i++) {
    await acquireCall(db, { candidateId, dependency, now: T0 });
    await recordCallOutcome(db, {
      candidateId,
      dependency,
      outcome: { ok: false, error: "RateLimited" },
      now: T0,
    });
  }
}

async function quarantinedBoard(): Promise<string> {
  const { id } = await addWatch(db, {
    candidateId,
    now: T0,
    watch: { ats: "greenhouse", board: "acme", url: "https://boards.greenhouse.io/acme", tier: 1 },
  });
  await savePollResult(db, {
    candidateId,
    watchId: id,
    now: T0,
    result: { outcome: "failed", seen: 0, added: 0, failed: 0, errorName: "TimeoutError" },
    next: { nextPollAt: T0, status: "quarantined", consecutiveFailures: 5, consecutiveEmpty: 0 },
  });
  return id;
}

describe("readSystemHealth", () => {
  // Scoring's inputs (NS-379), so these tests see only the parts they set up: without them Status
  // also names the missing resume and job preferences (health-read.test.ts covers that).
  beforeEach(async () => {
    await writeProfileImport(db, {
      candidateId,
      fileName: "resume.txt",
      textSha256: "e".repeat(64),
      promptVersion: 1,
      model: "claude-opus-5-5",
      traceId: null,
      call: {},
      extract: { roles: [], education: [], atoms: [], skills: [], certifications: [], links: [] },
    });
    await savePreferences(db, { candidateId, values: PREFERENCE_DEFAULTS, now: T0 });
  });

  it("is healthy with scoring set up and nothing else stored", async () => {
    expect(await readSystemHealth(db, candidateId)).toEqual({ overall: "healthy", subsystems: [] });
  });

  it("reports an open breaker, a switched-off subsystem and a quarantined board, worst first", async () => {
    await openBreaker("anthropic");
    await acquireCall(db, { candidateId, dependency: "gmail", now: T0 });
    await recordCallOutcome(db, {
      candidateId,
      dependency: "gmail",
      outcome: { ok: true },
      now: T0,
    });
    await setKillSwitch(db, {
      candidateId,
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "On holiday",
    });
    const watchId = await quarantinedBoard();

    const health = await readSystemHealth(db, candidateId);
    expect(health.overall).toBe("degraded");
    expect(health.subsystems.map((s) => [s.subsystem, s.health, s.reason])).toEqual([
      ["anthropic", "down", "Paused after repeated failures (RateLimited)"],
      ["auto_apply", "down", "Switched off by you: On holiday"],
      [
        `board:greenhouse:${watchId}`,
        "degraded",
        "Checking this company's job board only once a day or less after 5 tries that didn't work. Open Companies to watch to check it now",
      ],
      ["gmail", "healthy", "Working"],
    ]);
  });
});

describe("readFeed", () => {
  it("returns plain sentences, newest first", async () => {
    await openBreaker("anthropic");
    await setKillSwitch(db, {
      candidateId,
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "On holiday",
    });
    const feed = await readFeed(db, candidateId, { limit: 10 });
    expect(feed.map((f) => [f.type, f.actor, f.line])).toEqual([
      ["kill_switch.set", "user", "You switched off sending applications"],
      [
        "breaker.opened",
        "system",
        "AI help (Claude) stopped working after 5 failed tries (RateLimited). Northstar will try again soon",
      ],
    ]);
  });

  it("pages backwards with the last position shown", async () => {
    await quarantinedBoard();
    for (const subsystem of ["auto_apply", "outreach_send"]) {
      await setKillSwitch(db, {
        candidateId,
        subsystem,
        enabled: false,
        actor: "user",
        reason: "x",
      });
    }
    const first = await readFeed(db, candidateId, { limit: 2 });
    const last = first.at(-1);
    if (!last) throw new Error("empty first page");
    const second = await readFeed(db, candidateId, { before: last.position, limit: 10 });
    expect([first, second].map((page) => page.map((f) => f.line))).toEqual([
      [
        "You switched off putting outreach notes in Gmail drafts",
        "You switched off sending applications",
      ],
      [
        "Now checking a company's job list only once a day or less after 5 tries that didn't work",
        "Couldn't check a company's job list",
        "You started watching a company's job list (checked every 10 minutes)",
      ],
    ]);
  });

  it("shows only the candidate's own events", async () => {
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!other) throw new Error("no candidate");
    await setKillSwitch(db, {
      candidateId: CandidateId.parse(other.id),
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "x",
    });
    expect(await readFeed(db, candidateId, { limit: 10 })).toEqual([]);
  });

  it("refuses a page size outside 1 to 200", async () => {
    for (const limit of [0, 201, 1.5]) {
      await expect(readFeed(db, candidateId, { limit })).rejects.toThrow(
        "feed page size must be 1 to 200",
      );
    }
  });
});

// NS-432: one line per stop. A handoff's opening repeats the submission's stop line.
describe("one line per stop", () => {
  const event = (type: string) =>
    db.insert(domainEvent).values({
      id: randomUUID(),
      candidateId,
      aggregate: `apply_handoff:${randomUUID()}`,
      type,
      actor: "agent:apply",
      reason: "",
      inputsSummary: "",
      payload: { ats: "greenhouse", reason: "captcha" },
      links: [],
      traceId: null,
      idempotencyKey: randomUUID(),
      occurredAt: T0,
    });

  it("leaves a handoff's opening out of the feed and what comes after, keeping the stop's line", async () => {
    await event("apply_submission.needs_human");
    await event("handoff.opened");
    expect([
      (await readFeed(db, candidateId, { limit: 10 })).map((i) => i.line),
      (await readFeedAfter(db, candidateId, { after: 0n, limit: 10 })).map((i) => i.line),
    ]).toEqual([
      ["Finish it yourself: a check that you're a person"],
      ["Finish it yourself: a check that you're a person"],
    ]);
  });
});

describe("readFeedAfter", () => {
  const off = (subsystem: string) =>
    setKillSwitch(db, { candidateId, subsystem, enabled: false, actor: "user", reason: "x" });

  it("returns only the lines after the position, oldest first", async () => {
    await off("auto_apply");
    const [newest] = await readFeed(db, candidateId, { limit: 1 });
    if (!newest) throw new Error("no event");
    await off("outreach_send");
    await off("inbox_auto_label");
    const after = await readFeedAfter(db, candidateId, { after: newest.position, limit: 10 });
    expect(after.map((f) => f.line)).toEqual([
      "You switched off putting outreach notes in Gmail drafts",
      "You switched off labelling your email",
    ]);
  });

  it("returns nothing when nothing is newer", async () => {
    await off("auto_apply");
    const [newest] = await readFeed(db, candidateId, { limit: 1 });
    if (!newest) throw new Error("no event");
    expect(await readFeedAfter(db, candidateId, { after: newest.position, limit: 10 })).toEqual([]);
  });

  it("shows only the candidate's own events", async () => {
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    if (!other) throw new Error("no candidate");
    await setKillSwitch(db, {
      candidateId: CandidateId.parse(other.id),
      subsystem: "auto_apply",
      enabled: false,
      actor: "user",
      reason: "x",
    });
    expect(await readFeedAfter(db, candidateId, { after: 0n, limit: 10 })).toEqual([]);
  });

  it("refuses a page size outside 1 to 200", async () => {
    await expect(readFeedAfter(db, candidateId, { after: 0n, limit: 0 })).rejects.toThrow(
      "feed page size must be 1 to 200",
    );
  });
});
