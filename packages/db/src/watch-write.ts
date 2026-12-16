import { randomUUID } from "node:crypto";
import type { CandidateId } from "@northstar/domain";
import { and, asc, eq, lte, max, sql } from "drizzle-orm";
import type { Db } from "./db.js";
import type { Ats } from "./job-write.js";
import {
  boardDiscovery,
  candidate,
  companyWatch,
  domainEvent,
  type WATCH_KINDS,
  type WATCH_STATUSES,
} from "./schema.js";

// The watchlist's write path (NS-115, ADR-0015). packages/sources decides when a board is next
// due and whether it backs off or quarantines; this module only stores the result.

// A watch's kind: an ATS board or (NS-282) a permissive feed.
export type WatchAts = (typeof WATCH_KINDS)[number];
export type WatchStatus = (typeof WATCH_STATUSES)[number];
export type WatchInput = { ats: WatchAts; board: string; url: string; tier: 1 | 2 | 3 };

export type Watch = WatchInput & {
  id: string;
  status: WatchStatus;
  nextPollAt: Date;
  lastPolledAt: Date | null;
  lastSuccessAt: Date | null;
  consecutiveFailures: number;
  // OK polls in a row with no postings (NS-356).
  consecutiveEmpty: number;
  lastError: string | null;
  droppedPostings?: number;
  jobsFound: number;
  // Who added it (NS-317): Paul, or Northstar's automatic discovery.
  origin: "paul" | "northstar";
};

const toWatch = (r: typeof companyWatch.$inferSelect): Watch => ({
  id: r.id,
  ats: r.ats as WatchAts,
  board: r.board,
  url: r.url,
  tier: r.tier as 1 | 2 | 3,
  status: r.status as WatchStatus,
  nextPollAt: r.nextPollAt,
  lastPolledAt: r.lastPolledAt,
  lastSuccessAt: r.lastSuccessAt,
  consecutiveFailures: r.consecutiveFailures,
  consecutiveEmpty: r.consecutiveEmpty,
  lastError: r.lastError,
  ...(r.droppedPostings ? { droppedPostings: r.droppedPostings } : {}),
  jobsFound: r.jobsFound,
  origin: r.origin === "northstar" ? "northstar" : "paul",
});

// Adds a board, due at once. The same board twice is reported, not duplicated.
export async function addWatch(
  db: Db,
  input: { candidateId: CandidateId; now: Date; watch: WatchInput },
): Promise<{ status: "added" | "exists"; id: string }> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({ id: companyWatch.id })
      .from(companyWatch)
      .where(
        and(
          eq(companyWatch.candidateId, input.candidateId),
          eq(companyWatch.ats, input.watch.ats),
          eq(companyWatch.board, input.watch.board),
        ),
      );
    if (existing) return { status: "exists", id: existing.id } as const;
    const [row] = await tx
      .insert(companyWatch)
      .values({ candidateId: input.candidateId, ...input.watch, nextPollAt: input.now })
      .returning({ id: companyWatch.id });
    if (!row) throw new Error("company_watch insert returned no row");
    await insertEvent(
      tx,
      input.candidateId,
      row.id,
      input.now,
      "source.watched",
      "Board added to the watchlist",
      {
        ats: input.watch.ats,
        tier: input.watch.tier,
      },
    );
    return { status: "added", id: row.id } as const;
  });
}

// What automatic discovery did with one board (NS-317).
export type DiscoverOutcome = "added" | "known" | "already_watched" | "capped";

// Automatic discovery's one write (NS-317 slice 1): a board a saved posting named. Under the
// candidate's row lock, so two postings naming boards at once can't pass the cap together:
// - known: discovery saw this board before (even if Paul has since removed its watch), so it is
//   never added again;
// - already_watched: Paul watches it; logged, so his later removal is respected too;
// - capped: today's discoveries (UTC, the database clock) that added a watch reached `dailyCap`;
//   nothing is stored, so another posting may add it another day;
// - added: a tier-3 watch with origin `northstar`, due at once, a log row and a `source.discovered`
//   event (the ATS only).
export async function discoverBoard(
  db: Db,
  input: {
    candidateId: CandidateId;
    board: { ats: Ats; board: string; url: string };
    dailyCap: number;
    now: Date;
    // Where it was found: a saved posting (NS-317, the default) or Common Crawl's index (NS-330).
    via?: "posting" | "crawl";
  },
): Promise<DiscoverOutcome> {
  const { candidateId, board, now } = input;
  return db.transaction(async (tx) => {
    await tx
      .select({ id: candidate.id })
      .from(candidate)
      .where(eq(candidate.id, candidateId))
      .for("update");
    const [seen] = await tx
      .select({ id: boardDiscovery.id })
      .from(boardDiscovery)
      .where(
        and(
          eq(boardDiscovery.candidateId, candidateId),
          eq(boardDiscovery.ats, board.ats),
          eq(boardDiscovery.board, board.board),
        ),
      );
    if (seen) return "known";
    const [watched] = await tx
      .select({ id: companyWatch.id })
      .from(companyWatch)
      .where(
        and(
          eq(companyWatch.candidateId, candidateId),
          eq(companyWatch.ats, board.ats),
          eq(companyWatch.board, board.board),
        ),
      );
    if (watched) {
      await tx
        .insert(boardDiscovery)
        .values({ candidateId, ats: board.ats, board: board.board, added: false });
      return "already_watched";
    }
    const [active] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(companyWatch)
      .where(and(eq(companyWatch.candidateId, candidateId), eq(companyWatch.origin, "northstar")));
    if ((active?.n ?? 0) >= 500) return "capped";
    const [today] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(boardDiscovery)
      .where(
        and(
          eq(boardDiscovery.candidateId, candidateId),
          eq(boardDiscovery.added, true),
          sql`${boardDiscovery.discoveredAt} >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'`,
        ),
      );
    if ((today?.n ?? 0) >= input.dailyCap) return "capped";
    const [row] = await tx
      .insert(companyWatch)
      .values({
        candidateId,
        ats: board.ats,
        board: board.board,
        url: board.url,
        tier: 3,
        origin: "northstar",
        nextPollAt: now,
      })
      .returning({ id: companyWatch.id });
    if (!row) throw new Error("company_watch insert returned no row");
    await tx
      .insert(boardDiscovery)
      .values({ candidateId, ats: board.ats, board: board.board, added: true });
    await insertEvent(
      tx,
      candidateId,
      row.id,
      now,
      "source.discovered",
      input.via === "crawl"
        ? "Northstar found a job board in a public web index and started checking it"
        : "Northstar found a job board in a posting and started checking it",
      input.via === "crawl"
        ? { ats: board.ats, tier: 3, via: "crawl" }
        : { ats: board.ats, tier: 3 },
    );
    return "added";
  });
}

// Every board discovery ever logged, and every board the candidate watches, as `<ats>:<board>`
// (NS-330): Common Crawl seeding checks none of them again. Read-only.
export async function readKnownBoards(db: Db, candidateId: CandidateId): Promise<Set<string>> {
  const logged = await db
    .select({ ats: boardDiscovery.ats, board: boardDiscovery.board })
    .from(boardDiscovery)
    .where(eq(boardDiscovery.candidateId, candidateId));
  const watched = await db
    .select({ ats: companyWatch.ats, board: companyWatch.board })
    .from(companyWatch)
    .where(eq(companyWatch.candidateId, candidateId));
  return new Set([...logged, ...watched].map((r) => `${r.ats}:${r.board}`));
}

export async function listWatches(db: Db, candidateId: CandidateId): Promise<Watch[]> {
  const rows = await db
    .select()
    .from(companyWatch)
    .where(eq(companyWatch.candidateId, candidateId))
    .orderBy(asc(companyWatch.tier), asc(companyWatch.createdAt));
  return rows.map(toWatch);
}

// The boards to poll now: their next poll has passed. A quarantined board is among them once its
// slow probe is due (NS-374 item 33; packages/sources sets how long). Tier 1 first, so the
// tightest SLOs go first in a busy pass.
export async function dueWatches(db: Db, candidateId: CandidateId, now: Date): Promise<Watch[]> {
  const rows = await db
    .select()
    .from(companyWatch)
    .where(and(eq(companyWatch.candidateId, candidateId), lte(companyWatch.nextPollAt, now)))
    .orderBy(asc(companyWatch.tier), asc(companyWatch.nextPollAt));
  return rows.map(toWatch);
}

export type PollResult = {
  dropped?: number;
  matched?: boolean;
  threadStartedAt?: Date;
  outcome: "ok" | "failed";
  seen: number;
  added: number;
  // New postings that couldn't be saved (one bad posting never sinks the board).
  failed: number;
  // The error's name only (TimeoutError, FetchRefused...), never its message.
  errorName: string | null;
};

export type NextState = {
  nextPollAt: Date;
  status: WatchStatus;
  consecutiveFailures: number;
  consecutiveEmpty: number;
};

// Stores one board's poll: its result, when it's next due and its status, with a counts-only
// `source.polled` event (and `source.quarantined` when it just got quarantined).
export async function savePollResult(
  db: Db,
  input: {
    candidateId: CandidateId;
    watchId: string;
    now: Date;
    result: PollResult;
    next: NextState;
  },
): Promise<void> {
  const { result, next } = input;
  await db.transaction(async (tx) => {
    const [before] = await tx
      .select({
        status: companyWatch.status,
        ats: companyWatch.ats,
        tier: companyWatch.tier,
        origin: companyWatch.origin,
        unmatched: companyWatch.unmatchedPolls,
      })
      .from(companyWatch)
      .where(
        and(eq(companyWatch.id, input.watchId), eq(companyWatch.candidateId, input.candidateId)),
      )
      .for("update");
    if (!before) return;
    const counted =
      before.origin === "northstar" && result.outcome === "ok" && result.matched !== undefined;
    const unmatched = !counted ? before.unmatched : result.matched ? 0 : before.unmatched + 1;
    if (unmatched >= 30 && counted) {
      await tx
        .delete(companyWatch)
        .where(
          and(
            eq(companyWatch.id, input.watchId),
            eq(companyWatch.candidateId, input.candidateId),
            eq(companyWatch.origin, "northstar"),
          ),
        );
      await insertEvent(
        tx,
        input.candidateId,
        input.watchId,
        input.now,
        "source.unwatched",
        "Northstar stopped checking a board after 30 checks without a match",
        { ats: before.ats },
      );
      return;
    }
    await tx
      .update(companyWatch)
      .set({
        status: next.status,
        unmatchedPolls: unmatched,
        ...(before.ats === "hn_hiring" && result.threadStartedAt
          ? { threadStartedAt: result.threadStartedAt }
          : {}),
        nextPollAt: next.nextPollAt,
        consecutiveFailures: next.consecutiveFailures,
        consecutiveEmpty: next.consecutiveEmpty,
        lastPolledAt: input.now,
        ...(result.outcome === "ok"
          ? { lastSuccessAt: input.now, lastError: null, droppedPostings: result.dropped ?? 0 }
          : { lastError: result.errorName }),
        jobsFound: sql`${companyWatch.jobsFound} + ${result.added}`,
      })
      .where(eq(companyWatch.id, input.watchId));
    await insertEvent(
      tx,
      input.candidateId,
      input.watchId,
      input.now,
      "source.polled",
      "Board polled",
      {
        ats: before.ats,
        outcome: result.outcome,
        seen: result.seen,
        added: result.added,
        failed: result.failed,
        ...(result.dropped ? { dropped: result.dropped } : {}),
        tier: before.tier,
        // The empty streak (NS-356), a count only.
        empty: next.consecutiveEmpty,
      },
    );
    // A quarantined board's probe worked (NS-374 item 33): Northstar put it back by itself.
    if (before.status === "quarantined" && next.status === "ok") {
      await insertEvent(
        tx,
        input.candidateId,
        input.watchId,
        input.now,
        "source.retried",
        "Northstar put the board back after a check worked",
        { ats: before.ats },
        "system",
      );
    }
    if (next.status === "quarantined" && before.status !== "quarantined") {
      await insertEvent(
        tx,
        input.candidateId,
        input.watchId,
        input.now,
        "source.quarantined",
        "Board quarantined after repeated failures",
        {
          ats: before.ats,
          failures: next.consecutiveFailures,
          error: result.errorName ?? "unknown",
        },
      );
    }
  });
}

// Paul's "try this board again": back to ok, failures cleared, due now.
export async function retryWatch(
  db: Db,
  input: { candidateId: CandidateId; watchId: string; now: Date },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(companyWatch)
      .set({ status: "ok", consecutiveFailures: 0, consecutiveEmpty: 0, nextPollAt: input.now })
      .where(
        and(eq(companyWatch.id, input.watchId), eq(companyWatch.candidateId, input.candidateId)),
      )
      .returning({ ats: companyWatch.ats });
    const [row] = rows;
    if (!row) return false;
    await insertEvent(
      tx,
      input.candidateId,
      input.watchId,
      input.now,
      "source.retried",
      "Paul put the board back",
      { ats: row.ats },
    );
    return true;
  });
}

export async function removeWatch(
  db: Db,
  input: { candidateId: CandidateId; watchId: string; now: Date },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const rows = await tx
      .delete(companyWatch)
      .where(
        and(eq(companyWatch.id, input.watchId), eq(companyWatch.candidateId, input.candidateId)),
      )
      .returning({ ats: companyWatch.ats });
    const [row] = rows;
    if (!row) return false;
    await insertEvent(
      tx,
      input.candidateId,
      input.watchId,
      input.now,
      "source.unwatched",
      "Paul stopped watching the board",
      { ats: row.ats },
    );
    return true;
  });
}

async function insertEvent(
  tx: Pick<Db, "insert">,
  candidateId: CandidateId,
  watchId: string,
  // The caller's clock, so events line up with the poll that caused them (and with test clocks).
  occurredAt: Date,
  type:
    | "source.watched"
    | "source.polled"
    | "source.quarantined"
    | "source.retried"
    | "source.unwatched"
    | "source.discovered",
  reason: string,
  // Counts, ATS kinds, tiers and error names only: never a board name, company or URL.
  payload: Record<string, string | number>,
  // Who acted, when it isn't the type's own: Northstar's probe putting a board back.
  by?: "system",
): Promise<void> {
  await tx.insert(domainEvent).values({
    id: randomUUID(),
    candidateId,
    aggregate: `company_watch:${watchId}`,
    type,
    actor:
      by ??
      (type === "source.polled" || type === "source.quarantined" || type === "source.discovered"
        ? "system"
        : "user"),
    reason,
    inputsSummary: "",
    payload,
    links: [],
    traceId: null,
    idempotencyKey: `${type}:${watchId}:${randomUUID()}`,
    occurredAt,
  });
}

// A worker pass can find nothing due. Only a successful read advances this time.
export async function readLastBoardScan(db: Db, candidateId: CandidateId): Promise<string | null> {
  const [row] = await db
    .select({ at: max(companyWatch.lastSuccessAt) })
    .from(companyWatch)
    .where(eq(companyWatch.candidateId, candidateId));
  return row?.at?.toISOString() ?? null;
}
