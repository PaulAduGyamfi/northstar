import { randomUUID } from "node:crypto";
import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { createTestDb, seedApplication, withTriggersOff } from "./test/pglite.js";
import { readTimeToApplyRows } from "./time-to-apply-read.js";

// The time-to-apply chain's reader (NS-568, SRC-014) on PGlite. Rows are written straight into
// the tables with triggers off (a reader's test), at fixed synthetic times. No names, ids or URLs
// leave the reader, so the assertions are on times, flags and approvers only.

const H = 60 * 60 * 1000;
const T0 = new Date("2026-12-01T00:00:00Z");
const at = (hours: number) => new Date(T0.getTime() + hours * H);
const SINCE = at(-24);

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;
let applicationId: string;
let jobId: string;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const seeded = await seedApplication(db, "awaiting_approval");
  candidateId = CandidateId.parse(seeded.candidateId);
  applicationId = seeded.applicationId;
  jobId = seeded.jobId;
  await withTriggersOff(db, async () => {
    await db.execute(sql`update job set posted_at = ${at(0)}, first_seen_at = ${at(2)}
      where id = ${jobId}`);
    await db.execute(sql`update application set created_at = ${at(3)} where id = ${applicationId}`);
  });
});

afterEach(() => close());

async function move(to: string, hours: number, appId = applicationId, cand = candidateId) {
  await withTriggersOff(db, () =>
    db.execute(sql`
      insert into domain_event (id, candidate_id, aggregate, type, actor, reason, inputs_summary,
        payload, links, idempotency_key, occurred_at)
      values (${randomUUID()}, ${cand}, ${`application:${appId}`}, ${`application.${to}`},
        'system', 'A move in a test', '', ${JSON.stringify({ to })}::jsonb, '[]'::jsonb,
        ${randomUUID()}, ${at(hours)})
    `),
  );
}

type Approval = {
  hours: number;
  by?: "user" | "policy";
  generic?: boolean;
  undone?: boolean;
  // "none" files the package with no decision yet: it waits for one.
  decision?: "approved" | "rejected" | "none";
  withdrawn?: boolean;
  // Whose rows these are, when not the candidate's own (for the scoping test).
  owner?: CandidateId;
};

// A package request for the application, stored in either table at `hours - 1`, with one
// decision at `hours` (or none).
async function approval(a: Approval): Promise<void> {
  const requestId = randomUUID();
  const decisionId = randomUUID();
  const sha = "b".repeat(64);
  const by = a.by ?? "user";
  const owner = a.owner ?? candidateId;
  const decision = a.decision ?? "approved";
  await withTriggersOff(db, async () => {
    await db.execute(sql`
      insert into approval_request (id, candidate_id, kind, subject, content_sha256, facts, actor,
        idempotency_key, requested_at)
      values (${requestId}, ${owner}, 'application_package',
        ${`application_package:${randomUUID()}`}, ${sha}, '{}'::jsonb, 'agent:apply',
        ${randomUUID()}, ${at(a.hours - 1)})
    `);
    const table = a.generic ? sql`generic_application_package` : sql`application_package`;
    await db.execute(sql`
      insert into ${table} (candidate_id, request_id, application_id, content_sha256, package,
        created_at)
      values (${owner}, ${requestId}, ${applicationId}, ${sha}, '{"ats":"generic"}'::jsonb,
        ${at(a.hours - 1)})
    `);
    if (decision !== "none") {
      await db.execute(sql`
        insert into approval_decision (id, candidate_id, request_id, decision, decided_by,
          rule_name, reason, decided_at, effective_at)
        values (${decisionId}, ${owner}, ${requestId}, ${decision}, ${by},
          ${by === "policy" ? "Your profile only" : null},
          ${decision === "rejected" ? "Not this one" : null}, ${at(a.hours)}, ${at(a.hours + 1)})
      `);
    }
    if (a.undone) {
      await db.execute(sql`
        insert into approval_undo (candidate_id, decision_id, undone_at)
        values (${owner}, ${decisionId}, ${at(a.hours)})
      `);
    }
    if (a.withdrawn) {
      await db.execute(sql`
        insert into approval_withdrawal (candidate_id, request_id, withdrawn_by, reason,
          withdrawn_at)
        values (${owner}, ${requestId}, 'user', 'paul', ${at(a.hours)})
      `);
    }
  });
}

const read = () => readTimeToApplyRows(db, candidateId, SINCE);

describe("readTimeToApplyRows", () => {
  it("reads the job's times, the ready and sent moves and Paul's approval, and nothing else", async () => {
    await move("package_ready", 5);
    await approval({ hours: 17 });
    await move("submitted", 18);
    expect(await read()).toEqual([
      {
        postedAt: at(0),
        detectedAt: at(2),
        moves: [
          { to: "package_ready", at: at(5) },
          { to: "submitted", at: at(18) },
        ],
        approvals: [{ at: at(17), by: "paul" }],
        waiting: false,
      },
    ]);
  });

  it("ignores status moves the chain doesn't read", async () => {
    await move("queued", 4);
    await move("awaiting_approval", 6);
    expect((await read())[0]?.moves).toEqual([]);
  });

  it("counts a rule's approval as the rule's, and a general filler package's too", async () => {
    await approval({ hours: 10, by: "policy", generic: true });
    expect((await read())[0]?.approvals).toEqual([{ at: at(10), by: "rule" }]);
  });

  it("leaves out an approval that was undone and a rejection", async () => {
    await approval({ hours: 10, undone: true });
    await approval({ hours: 11, decision: "rejected" });
    expect((await read())[0]?.approvals).toEqual([]);
  });

  it("leaves out applications created before the window", async () => {
    await withTriggersOff(db, () =>
      db.execute(sql`update application set created_at = ${at(-48)} where id = ${applicationId}`),
    );
    expect(await read()).toEqual([]);
  });

  it("reads only the candidate's own moves and approvals, even ones naming its application", async () => {
    const other = await seedApplication(db, "submitted");
    const otherCandidate = CandidateId.parse(other.candidateId);
    // Another candidate's rows that name this candidate's application id: only the candidate
    // filters can leave them out.
    await move("submitted", 9, applicationId, otherCandidate);
    await approval({ hours: 10, owner: otherCandidate });
    const rows = await read();
    expect([rows.length, rows[0]?.moves, rows[0]?.approvals]).toEqual([1, [], []]);
  });

  it("says a package with no decision yet is waiting", async () => {
    await approval({ hours: 10, decision: "none" });
    expect((await read())[0]?.waiting).toBe(true);
  });

  it("says a rejected or withdrawn package isn't waiting", async () => {
    await approval({ hours: 10, decision: "rejected" });
    const rejected = (await read())[0]?.waiting;
    await approval({ hours: 12, decision: "none", withdrawn: true });
    expect([rejected, (await read())[0]?.waiting]).toEqual([false, false]);
  });

  it("says a new round after an earlier approval is waiting", async () => {
    await approval({ hours: 10 });
    await approval({ hours: 20, decision: "none" });
    expect((await read())[0]?.waiting).toBe(true);
  });

  it("says a package waiting while the application moved on isn't waiting", async () => {
    await approval({ hours: 10, decision: "none" });
    await withTriggersOff(db, () =>
      db.execute(sql`update application set status = 'submitted' where id = ${applicationId}`),
    );
    expect((await read())[0]?.waiting).toBe(false);
  });
});
