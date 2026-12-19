import { CandidateId, gradeProfile } from "@northstar/domain";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "./db.js";
import { profileFinding, profileGradeSnapshot, profileScan } from "./profile-scan-schema.js";
import {
  MAX_GRADE_HISTORY,
  MAX_SCAN_FINDINGS,
  readGradeHistory,
  readLatestProfileScans,
  saveProfileScan,
} from "./profile-scan-write.js";
import { candidate, domainEvent } from "./schema.js";
import { createTestDb, sqlState } from "./test/pglite.js";

// Profile scans (NS-530 slice 5, PRF-001…005) on PGlite. Invented repos and employers only.

const RESTRICT_VIOLATION = "23001";
const CHECK_VIOLATION = "23514";
const FOREIGN_KEY_VIOLATION = "23503";
const UNIQUE_VIOLATION = "23505";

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

describe("profile grade snapshots (NS-556, GRD-004)", () => {
  const snapshots = () =>
    db.select().from(profileGradeSnapshot).where(eq(profileGradeSnapshot.candidateId, candidateId));

  it("stores, with each scan, the grade of the newest scans", async () => {
    await saveProfileScan(db, { candidateId, source: "github", outcome: "ok", findings: [] });
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "site",
      outcome: "ok",
      findings: [{ source: "site", code: "site_no_title", subject: null, profile: null }],
    });
    const rows = await snapshots();
    const latest = gradeProfile(await readLatestProfileScans(db, candidateId));
    const second = rows.find((r) => saved.ok && r.scanId === saved.value.scanId);
    expect(rows).toHaveLength(2);
    expect([second?.score, second?.letter, second?.discoverability]).toEqual([
      latest.score,
      latest.letter,
      latest.dimensions.find((d) => d.dimension === "discoverability")?.points,
    ]);
    // Only GitHub (31 points) and the site (16, less a 2-point title) are checked.
    expect(second?.score).toBe(45);
  });

  it("stores nothing for a scan it refuses", async () => {
    await saveProfileScan(db, { candidateId, source: "site", outcome: "not_a_code", findings: [] });
    expect(await snapshots()).toEqual([]);
  });

  it("reads the newest snapshots oldest first, the candidate's own only", async () => {
    for (const source of ["site", "github", "linkedin"] as const) {
      await saveProfileScan(db, { candidateId, source, outcome: "ok", findings: [] });
    }
    const [other] = await db.insert(candidate).values({ displayName: "Other" }).returning();
    await saveProfileScan(db, {
      candidateId: CandidateId.parse(other?.id),
      source: "github",
      outcome: "ok",
      findings: [],
    });
    const history = await readGradeHistory(db, candidateId);
    expect(history.map((h) => [h.score, h.letter])).toEqual([
      [16, "F"],
      [47, "F"],
      [60, "D"],
    ]);
    expect(history.every((h) => h.at instanceof Date)).toBe(true);
  });

  it(`keeps the history to the newest ${MAX_GRADE_HISTORY}`, async () => {
    for (let i = 0; i < MAX_GRADE_HISTORY + 3; i += 1) {
      await saveProfileScan(db, {
        candidateId,
        source: "site",
        outcome: "ok",
        findings:
          i === MAX_GRADE_HISTORY + 2
            ? []
            : [{ source: "site", code: "site_no_title", subject: null, profile: null }],
      });
    }
    const history = await readGradeHistory(db, candidateId);
    expect([history.length, history.at(-1)?.score]).toEqual([MAX_GRADE_HISTORY, 16]);
  });

  it("refuse an update, delete or truncate of a snapshot", async () => {
    await saveProfileScan(db, { candidateId, source: "github", outcome: "ok", findings: [] });
    expect(await sqlState(db.update(profileGradeSnapshot).set({ score: 100 }))).toBe(
      RESTRICT_VIOLATION,
    );
    expect(await sqlState(db.delete(profileGradeSnapshot))).toBe(RESTRICT_VIOLATION);
    expect(await sqlState(db.execute(sql`truncate profile_grade_snapshot`))).toBe(
      RESTRICT_VIOLATION,
    );
  });

  it("refuse a score that isn't its parts' sum, an unknown letter and a part over its weight", async () => {
    const saved = await saveProfileScan(db, {
      candidateId,
      source: "github",
      outcome: "ok",
      findings: [],
    });
    const scanId = saved.ok ? saved.value.scanId : "";
    const row = {
      candidateId,
      scanId,
      score: 10,
      letter: "F",
      discoverability: 10,
      credibility: 0,
      consistency: 0,
      freshness: 0,
      alignment: 0,
    };
    // A second snapshot of the same scan is refused too, so each case uses its own scan.
    const fresh = async () => {
      const s = await saveProfileScan(db, {
        candidateId,
        source: "site",
        outcome: "ok",
        findings: [],
      });
      return s.ok ? s.value.scanId : "";
    };
    expect([
      await sqlState(
        db.insert(profileGradeSnapshot).values({ ...row, scanId: await fresh(), score: 11 }),
      ),
      await sqlState(
        db.insert(profileGradeSnapshot).values({ ...row, scanId: await fresh(), letter: "E" }),
      ),
      await sqlState(
        db
          .insert(profileGradeSnapshot)
          .values({ ...row, scanId: await fresh(), score: 26, discoverability: 26 }),
      ),
    ]).toEqual([CHECK_VIOLATION, CHECK_VIOLATION, CHECK_VIOLATION]);
    // One snapshot per scan: the scan above already has its own.
    expect(await sqlState(db.insert(profileGradeSnapshot).values(row))).toBe(UNIQUE_VIOLATION);
  });
});
