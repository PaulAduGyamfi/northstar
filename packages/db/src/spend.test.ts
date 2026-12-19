import { CandidateId } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { llmSpend } from "./resilience-schema.js";
import { candidate } from "./schema.js";
import {
  countRouteCallsToday,
  dbSpendMeter,
  readLlmSpend,
  readLlmSpendByRoute,
  readRouteSpendToday,
  recordLlmSpend,
} from "./spend-write.js";
import { createTestDb, sqlState } from "./test/pglite.js";

// LLM spend (NS-176 slice 2, ADR-0021). Synthetic amounts only.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";
const NOW = new Date("2026-11-26T12:00:00Z");

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

async function newCandidate(): Promise<CandidateId> {
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  return CandidateId.parse(c.id);
}

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  candidateId = await newCandidate();
});

afterEach(async () => {
  await close();
});

// A row at a chosen time (the write path stamps now; the sums are about the calendar).
const at = (iso: string, usd: number, owner = candidateId) =>
  db.insert(llmSpend).values({
    candidateId: owner,
    route: "job-extract",
    costMicroUsd: Math.round(usd * 1_000_000),
    spentAt: new Date(iso),
  });

describe("readLlmSpend", () => {
  it("leaves the public preview's spend out of Paul's sums, but keeps it per route", async () => {
    await at("2026-11-26T10:00:00Z", 1);
    await db.insert(llmSpend).values({
      candidateId,
      route: "career-dna-preview",
      costMicroUsd: 4_000_000,
      spentAt: new Date("2026-11-26T10:00:00Z"),
    });
    expect([
      await readLlmSpend(db, candidateId, NOW),
      await readRouteSpendToday(db, candidateId, "career-dna-preview", NOW),
    ]).toEqual([{ todayUsd: 1, monthUsd: 1 }, 4]);
  });

  it("sums today and this month by the UTC calendar", async () => {
    await at("2026-11-26T00:00:00Z", 1.25);
    await at("2026-11-26T11:59:00Z", 0.5);
    await at("2026-11-25T23:59:59Z", 2);
    await at("2026-11-01T00:00:00Z", 3);
    await at("2026-10-31T23:59:59Z", 100);
    expect(await readLlmSpend(db, candidateId, NOW)).toEqual({ todayUsd: 1.75, monthUsd: 6.75 });
  });

  it("is zero with nothing spent, and counts each candidate's own spend only", async () => {
    await at("2026-11-26T01:00:00Z", 9, await newCandidate());
    expect(await readLlmSpend(db, candidateId, NOW)).toEqual({ todayUsd: 0, monthUsd: 0 });
  });
});

describe("countRouteCallsToday", () => {
  it("counts one route's replies today by the UTC calendar, the candidate's own only", async () => {
    const row = (iso: string, route: string, owner = candidateId) =>
      db
        .insert(llmSpend)
        .values({ candidateId: owner, route, costMicroUsd: 10, spentAt: new Date(iso) });
    await row("2026-11-26T00:00:00Z", "answer-draft");
    await row("2026-11-26T11:00:00Z", "answer-draft");
    await row("2026-11-25T23:59:59Z", "answer-draft");
    await row("2026-11-26T10:00:00Z", "job-extract");
    await row("2026-11-26T10:00:00Z", "answer-draft", await newCandidate());
    expect(await countRouteCallsToday(db, candidateId, "answer-draft", NOW)).toBe(2);
  });
});

// A row for a chosen route and time (NS-362).
const routeRow = (iso: string, route: string, usd: number, owner = candidateId) =>
  db.insert(llmSpend).values({
    candidateId: owner,
    route,
    costMicroUsd: Math.round(usd * 1_000_000),
    spentAt: new Date(iso),
  });

describe("readRouteSpendToday (NS-362)", () => {
  it("sums one route's spend today by the UTC calendar, the candidate's own only", async () => {
    await routeRow("2026-11-26T00:00:00Z", "mail-classify", 0.25);
    await routeRow("2026-11-26T11:00:00Z", "mail-classify", 0.5);
    await routeRow("2026-11-25T23:59:59Z", "mail-classify", 4);
    await routeRow("2026-11-26T10:00:00Z", "job-extract", 2);
    await routeRow("2026-11-26T10:00:00Z", "mail-classify", 3, await newCandidate());
    expect([
      await readRouteSpendToday(db, candidateId, "mail-classify", NOW),
      await readRouteSpendToday(db, candidateId, "answer-draft", NOW),
    ]).toEqual([0.75, 0]);
  });

  it("is what the spend meter gives the gateway for a route", async () => {
    await routeRow(new Date().toISOString(), "mail-classify", 0.4);
    const meter = dbSpendMeter(db, () => candidateId);
    expect(await meter.routeSpentToday("mail-classify")).toBe(0.4);
  });
});

describe("readLlmSpendByRoute (NS-362)", () => {
  it("gives each route's calls and spend today and this month, the dearest first", async () => {
    await routeRow("2026-11-26T01:00:00Z", "mail-classify", 0.5);
    await routeRow("2026-11-20T01:00:00Z", "mail-classify", 0.25);
    await routeRow("2026-11-02T01:00:00Z", "job-extract", 3);
    await routeRow("2026-10-31T23:59:59Z", "answer-draft", 50);
    await routeRow("2026-11-26T01:00:00Z", "answer-draft", 9, await newCandidate());
    expect(await readLlmSpendByRoute(db, candidateId, NOW)).toEqual([
      { route: "job-extract", todayCalls: 0, todayUsd: 0, monthCalls: 1, monthUsd: 3 },
      { route: "mail-classify", todayCalls: 1, todayUsd: 0.5, monthCalls: 2, monthUsd: 0.75 },
    ]);
  });

  it("lists nothing with no spend this month", async () => {
    expect(await readLlmSpendByRoute(db, candidateId, NOW)).toEqual([]);
  });
});

describe("recordLlmSpend", () => {
  it("stores a reply's cost exactly in micro-dollars", async () => {
    await recordLlmSpend(db, { candidateId, route: "job-extract", costUsd: 0.004321 });
    const [row] = await db.select({ micro: llmSpend.costMicroUsd }).from(llmSpend);
    expect(row?.micro).toBe(4321);
  });

  it("refuses a bad route name or a negative amount, in code and in the database", async () => {
    const bad = [
      recordLlmSpend(db, { candidateId, route: "Job Extract", costUsd: 1 }).catch(
        (e: Error) => e.message,
      ),
      recordLlmSpend(db, { candidateId, route: "job-extract", costUsd: -1 }).catch(
        (e: Error) => e.message,
      ),
    ];
    expect([
      ...(await Promise.all(bad)),
      await sqlState(db.insert(llmSpend).values({ candidateId, route: "x", costMicroUsd: -5 })),
    ]).toEqual(["recordLlmSpend: bad route name", "recordLlmSpend: bad amount", CHECK_VIOLATION]);
  });

  it("is append-only: UPDATE, DELETE and TRUNCATE are refused", async () => {
    await recordLlmSpend(db, { candidateId, route: "job-extract", costUsd: 1 });
    expect([
      await sqlState(db.update(llmSpend).set({ costMicroUsd: 0 })),
      await sqlState(db.delete(llmSpend)),
      await sqlState(db.execute(sql`truncate llm_spend`)),
    ]).toEqual([RESTRICT_VIOLATION, RESTRICT_VIOLATION, RESTRICT_VIOLATION]);
  });
});
