import {
  type CandidateId,
  gradeProfile,
  PROFILE_SCAN_OUTCOMES,
  PROFILE_SCAN_SOURCES,
  ProfileFinding,
  type ProfileScanSource,
} from "@northstar/domain";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db.js";
import { profileFinding, profileGradeSnapshot, profileScan } from "./profile-scan-schema.js";
import { appendEvent, inSpan } from "./resilience-event.js";
import { candidate } from "./schema.js";

// Profile scans (NS-530 slice 5, PRF-001…005). A run of one scanner is stored as one scan row and
// its findings, all or nothing, with a `profile.scanned` event. Fixed codes and cleaned subjects
// only: the event and span carry the source, the outcome code and counts, never a subject.

// At most this many findings a scan (the table's CHECK): a scanner that says more is a bug.
export const MAX_SCAN_FINDINGS = 500;

// `ok`, or one of the readers' fixed refusal codes, never a message.
const Outcome = z.enum(PROFILE_SCAN_OUTCOMES);

export type ProfileScanInput = {
  candidateId: CandidateId;
  source: ProfileScanSource;
  outcome: string;
  findings: readonly unknown[];
  // Who asked: the extension's tab read is marked as its own, so the feed tells it apart.
  actor?: "system" | "agent:extension";
};

export type SaveProfileScanError =
  | { kind: "InvalidOutcome" }
  // A refused scan read nothing, so it has nothing to say.
  | { kind: "FindingsOnRefusal" }
  | { kind: "TooManyFindings" }
  // The finding at this place isn't a valid finding of the scan's own source.
  | { kind: "InvalidFinding"; index: number };

export type StoredProfileScan = {
  scanId: string;
  source: ProfileScanSource;
  outcome: string;
  createdAt: Date;
  findings: ProfileFinding[];
};

// Stores one scanner's run. Findings are checked by the domain's ProfileFinding (fixed codes, a
// cleaned subject) and must all be the scan's own source.
export async function saveProfileScan(
  db: Db,
  input: ProfileScanInput,
): Promise<{ ok: true; value: { scanId: string } } | { ok: false; error: SaveProfileScanError }> {
  if (!Outcome.safeParse(input.outcome).success) {
    return { ok: false, error: { kind: "InvalidOutcome" } };
  }
  if (input.outcome !== "ok" && input.findings.length > 0) {
    return { ok: false, error: { kind: "FindingsOnRefusal" } };
  }
  if (input.findings.length > MAX_SCAN_FINDINGS) {
    return { ok: false, error: { kind: "TooManyFindings" } };
  }
  const findings: ProfileFinding[] = [];
  for (const [index, raw] of input.findings.entries()) {
    const parsed = ProfileFinding.safeParse(raw);
    if (!parsed.success || parsed.data.source !== input.source) {
      return { ok: false, error: { kind: "InvalidFinding", index } };
    }
    findings.push(parsed.data as ProfileFinding);
  }
  const attributes = {
    "northstar.profile_scan.source": input.source,
    "northstar.profile_scan.outcome": input.outcome,
    "northstar.profile_scan.findings": findings.length,
  };
  return inSpan("profile.scan", attributes, (span) =>
    db.transaction(async (tx) => {
      // One scan at a time per candidate, so each grade snapshot sees every scan stored before it.
      // `no key update` still lets other writers' foreign-key checks on the candidate through.
      await tx
        .select({ id: candidate.id })
        .from(candidate)
        .where(eq(candidate.id, input.candidateId))
        .for("no key update");
      const [scan] = await tx
        .insert(profileScan)
        .values({
          candidateId: input.candidateId,
          source: input.source,
          outcome: input.outcome,
          findingCount: findings.length,
          // The clock now, after the lock: `now()` is the transaction's start, before it, so two
          // scans at once could be stamped in the opposite order to the one they were stored in.
          createdAt: sql`clock_timestamp()`,
        })
        .returning({ id: profileScan.id, createdAt: profileScan.createdAt });
      if (!scan) throw new Error("profile_scan insert returned no row");
      if (findings.length > 0) {
        await tx.insert(profileFinding).values(
          findings.map((f, position) => ({
            candidateId: input.candidateId,
            scanId: scan.id,
            code: f.code,
            subject: f.subject,
            profile: f.profile,
            position,
          })),
        );
      }
      // The grade after this scan (NS-556, GRD-004), stored with it: numbers and a letter only.
      const grade = gradeProfile(await readLatestProfileScans(tx, input.candidateId));
      // A part missing here would read 0, but the score CHECK (the parts' sum) then refuses the row
      // and the whole scan rolls back: never a silent 0.
      const points = Object.fromEntries(grade.dimensions.map((d) => [d.dimension, d.points]));
      await tx.insert(profileGradeSnapshot).values({
        candidateId: input.candidateId,
        scanId: scan.id,
        score: grade.score,
        letter: grade.letter,
        discoverability: points.discoverability ?? 0,
        credibility: points.credibility ?? 0,
        consistency: points.consistency ?? 0,
        freshness: points.freshness ?? 0,
        alignment: points.alignment ?? 0,
        createdAt: scan.createdAt,
      });
      await appendEvent(tx, span, {
        candidateId: input.candidateId,
        aggregate: `profile_scan:${scan.id}`,
        type: "profile.scanned",
        actor: input.actor ?? "system",
        // Fixed words only: the feed shows this sentence.
        reason: "Checked one of your profiles",
        // The source, the outcome code and a count: never a subject.
        payload: {
          scanId: scan.id,
          source: input.source,
          outcome: input.outcome,
          findings: findings.length,
        },
        idempotencyKey: `profile_scan:${scan.id}`,
        at: scan.createdAt,
      });
      return { ok: true as const, value: { scanId: scan.id } };
    }),
  );
}

// The newest scan of each source with its findings in the scanner's order; a source never
// scanned is left out.
export async function readLatestProfileScans(
  db: Db,
  candidateId: CandidateId,
): Promise<StoredProfileScan[]> {
  const scans = await db
    .selectDistinctOn([profileScan.source], {
      id: profileScan.id,
      source: profileScan.source,
      outcome: profileScan.outcome,
      createdAt: profileScan.createdAt,
    })
    .from(profileScan)
    .where(eq(profileScan.candidateId, candidateId))
    // The id only makes the pick stable when two scans share a time; it doesn't mean newer.
    .orderBy(profileScan.source, desc(profileScan.createdAt), desc(profileScan.id));
  if (scans.length === 0) return [];
  const rows = await db
    .select()
    .from(profileFinding)
    .where(
      and(
        eq(profileFinding.candidateId, candidateId),
        inArray(
          profileFinding.scanId,
          scans.map((s) => s.id),
        ),
      ),
    )
    .orderBy(asc(profileFinding.position));
  const order = new Map<string, number>(PROFILE_SCAN_SOURCES.map((s, i) => [s, i]));
  return scans
    .map((s) => {
      const source = s.source as ProfileScanSource;
      return {
        scanId: s.id,
        source,
        outcome: s.outcome,
        createdAt: s.createdAt,
        // Parsed again on the way out: the table checks a code's shape, not its source.
        findings: rows
          .filter((r) => r.scanId === s.id)
          .flatMap((r) => {
            const parsed = ProfileFinding.safeParse({
              source,
              code: r.code,
              subject: r.subject,
              profile: r.profile,
            });
            return parsed.success ? [parsed.data as ProfileFinding] : [];
          }),
      };
    })
    .sort((a, b) => (order.get(a.source) ?? 0) - (order.get(b.source) ?? 0));
}

// The grade history shows at most this many snapshots: the newest ones.
export const MAX_GRADE_HISTORY = 100;

export type GradeSnapshot = { at: Date; score: number; letter: string };

// The candidate's newest grade snapshots, oldest first, for the chart (NS-556, GRD-004).
export async function readGradeHistory(db: Db, candidateId: CandidateId): Promise<GradeSnapshot[]> {
  const rows = await db
    .select({
      at: profileGradeSnapshot.createdAt,
      score: profileGradeSnapshot.score,
      letter: profileGradeSnapshot.letter,
    })
    .from(profileGradeSnapshot)
    .where(eq(profileGradeSnapshot.candidateId, candidateId))
    .orderBy(desc(profileGradeSnapshot.createdAt), desc(profileGradeSnapshot.id))
    .limit(MAX_GRADE_HISTORY);
  return rows.reverse();
}
