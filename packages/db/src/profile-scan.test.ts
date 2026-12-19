import { CandidateId } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { profileFinding, profileScan } from "./profile-scan-schema.js";
import {
  MAX_SCAN_FINDINGS,
  readLatestProfileScans,
  saveProfileScan,
} from "./profile-scan-write.js";
import { candidate, domainEvent } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";

// Profile scans (NS-530 slice 5, PRF-001…005) on PGlite. Invented repos and employers only.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => trace.disable());

let db: Db;
let close: () => Promise<void>;
let candidateId: CandidateId;

beforeEach(async () => {
  ({ db, close } = await createTestDb());
  const [c] = await db.insert(candidate).values({ displayName: "Test Candidate" }).returning();
  if (!c) throw new Error("no candidate");
  candidateId = CandidateId.parse(c.id);
  exporter.reset();
});
afterEach(() => close());

const GITHUB_FINDINGS = [
  { source: "github", code: "github_no_bio", subject: null, profile: null },
  { source: "github", code: "github_repo_no_license", subject: "ledger-tools", profile: null },
] as const;

describe("saveProfileScan (NS-530 slice 5)", () => {
  it("stores a scan and its findings and reads them back in the scanner's order", async () => {
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: GITHUB_FINDINGS,
    });
    expect(saved.ok).toBe(true);
    const [scan] = await readLatestProfileScans(db, candidateId);
    expect(scan?.source).toBe("github");
    expect(scan?.outcome).toBe("ok");
    expect(scan?.findings).toEqual(GITHUB_FINDINGS);
  });

  it("stores a refused scan's outcome code with no findings", async () => {
    await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "rate_limit",
      findings: [],
    });
    const scans = await readLatestProfileScans(db, candidateId);
    expect(scans.map((s) => [s.source, s.outcome, s.findings.length])).toEqual([
      ["github", "rate_limit", 0],
    ]);
  });

  it("reads only the newest scan of each source, sources in their fixed order", async () => {
    await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "rate_limit",
      findings: [],
    });
    await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: GITHUB_FINDINGS,
    });
    await saveProfileScan(db, {
      candidateId,
      source: "keywords",
      outcome: "ok",
      findings: [
        { source: "keywords", code: "missing_keyword", subject: "Kafka", profile: "resume" },
      ],
    });
    await saveProfileScan(db, { candidateId, source: "site", outcome: "ok", findings: [] });
    const scans = await readLatestProfileScans(db, candidateId);
    expect(scans.map((s) => [s.source, s.outcome, s.findings.length])).toEqual([
      ["site", "ok", 0],
      ["github", "ok", 2],
      ["keywords", "ok", 1],
    ]);
  });

  it("reads nothing for another candidate", async () => {
    await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: GITHUB_FINDINGS,
    });
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    expect(await readLatestProfileScans(db, CandidateId.parse(other?.id))).toEqual([]);
  });

  it("refuses a finding of another source, naming its place", async () => {
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "site",
      outcome: "ok",
      findings: [GITHUB_FINDINGS[0]],
    });
    expect(saved).toEqual({ ok: false, error: { kind: "InvalidFinding", index: 0 } });
    expect(await db.select().from(profileScan)).toEqual([]);
  });

  it("refuses a code outside the fixed list", async () => {
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: [{ source: "github", code: "github_looks_bad", subject: null, profile: null }],
    });
    expect(saved).toEqual({ ok: false, error: { kind: "InvalidFinding", index: 0 } });
  });

  it("refuses findings on a refused scan", async () => {
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "rate_limit",
      findings: GITHUB_FINDINGS,
    });
    expect(saved).toEqual({ ok: false, error: { kind: "FindingsOnRefusal" } });
    expect(await db.select().from(profileScan)).toEqual([]);
    expect(
      await db.select().from(domainEvent).where(eq(domainEvent.type, "profile.scanned")),
    ).toEqual([]);
  });

  it("refuses an outcome that isn't a code", async () => {
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "site",
      outcome: "Fetch failed: https://example.com/",
      findings: [],
    });
    expect(saved).toEqual({ ok: false, error: { kind: "InvalidOutcome" } });
  });

  it("refuses a lowercase outcome that isn't on the fixed list", async () => {
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "site",
      outcome: "acme_corp_blocked",
      findings: [],
    });
    expect(saved).toEqual({ ok: false, error: { kind: "InvalidOutcome" } });
  });

  it("refuses more findings than a scan may hold", async () => {
    const many = Array.from({ length: MAX_SCAN_FINDINGS + 1 }, () => GITHUB_FINDINGS[0]);
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: many,
    });
    expect(saved).toEqual({ ok: false, error: { kind: "TooManyFindings" } });
  });

  it("writes one profile.scanned event with the source, outcome and count only", async () => {
    await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: GITHUB_FINDINGS,
    });
    const events = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, "profile.scanned"));
    expect(events).toHaveLength(1);
    const { scanId, ...rest } = (events[0]?.payload ?? {}) as Record<string, unknown>;
    expect(typeof scanId).toBe("string");
    expect(rest).toEqual({ source: "github", outcome: "ok", findings: 2 });
    expect(JSON.stringify([events[0]?.payload, events[0]?.reason])).not.toContain("ledger-tools");
    expect(events[0]?.actor).toBe("system");
  });

  it("marks the event as the extension's when the extension's tab read asked", async () => {
    await saveProfileScan(db, {
      candidateId,
      source: "linkedin",
      outcome: "ok",
      findings: [],
      actor: "agent:extension",
    });
    const events = await db
      .select()
      .from(domainEvent)
      .where(eq(domainEvent.type, "profile.scanned"));
    expect(events.map((e) => e.actor)).toEqual(["agent:extension"]);
  });

  it("records a profile.scan span with the source, outcome and count, never a subject", async () => {
    await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: GITHUB_FINDINGS,
    });
    const span = exporter.getFinishedSpans().find((s) => s.name === "profile.scan");
    expect(span?.attributes).toEqual({
      "northstar.profile_scan.source": "github",
      "northstar.profile_scan.outcome": "ok",
      "northstar.profile_scan.findings": 2,
    });
  });
});

describe("profile scan tables (NS-530 slice 5)", () => {
  it("refuse an update or delete of a scan or a finding", async () => {
    await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: GITHUB_FINDINGS,
    });
    expect(await sqlState(db.update(profileScan).set({ outcome: "rate_limited" }))).toBe(
      RESTRICT_VIOLATION,
    );
    expect(await sqlState(db.delete(profileFinding))).toBe(RESTRICT_VIOLATION);
  });

  it("refuse a finding count on a refused scan", async () => {
    expect(
      await sqlState(
        db
          .insert(profileScan)
          .values({ candidateId, source: "site", outcome: "unreachable", findingCount: 1 }),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it("refuse a finding on another candidate's scan", async () => {
    const [scan] = await db
      .insert(profileScan)
      .values({ candidateId, source: "github", outcome: "ok", findingCount: 1 })
      .returning();
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    expect(
      await sqlState(
        db.insert(profileFinding).values({
          candidateId: other?.id ?? "",
          scanId: scan?.id ?? "",
          code: "github_no_bio",
          position: 0,
        }),
      ),
    ).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("refuse a subject longer than 100 characters", async () => {
    const [scan] = await db
      .insert(profileScan)
      .values({ candidateId, source: "github", outcome: "ok", findingCount: 1 })
      .returning();
    expect(
      await sqlState(
        db.insert(profileFinding).values({
          candidateId,
          scanId: scan?.id ?? "",
          code: "github_repo_no_license",
          subject: "x".repeat(101),
          position: 0,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
  });

  it("refuse a source outside the scanners", async () => {
    expect(
      await sqlState(
        db.execute(
          sql`insert into profile_scan (candidate_id, source, outcome, finding_count) values (${candidateId}, 'twitter', 'ok', 0)`,
        ),
      ),
    ).toBe(CHECK_VIOLATION);
  });
});
