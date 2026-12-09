import type { CandidateId } from "@northstar/domain";
import { and, eq, sql } from "drizzle-orm";
import { boardPollLease } from "./board-poll-lease-schema.js";
import type { Db } from "./db.js";

// One board poll pass at a time per candidate (NS-356): `jobs run` and the worker's board poll
// are separate processes, so the guard lives in the database. Times are the database's clock.

// How long a lease lasts without renewal. A pass renews before each board, and one board's read
// and save fit well inside this; a pass that died frees the boards after it.
export const POLL_LEASE_SECONDS = 300;

// Takes the lease for `holder`, or renews it when `holder` already has it. True when `holder`
// holds it afterwards; false while another holder's lease is live. One statement, so two passes
// racing for a free lease can't both win.
export async function takePollLease(
  db: Db,
  candidateId: CandidateId,
  holder: string,
): Promise<boolean> {
  const expires = sql`now() + make_interval(secs => ${POLL_LEASE_SECONDS})`;
  const rows = await db
    .insert(boardPollLease)
    .values({ candidateId, holder, expiresAt: expires })
    .onConflictDoUpdate({
      target: boardPollLease.candidateId,
      set: { holder, expiresAt: expires },
      // Only our own lease, or one that has run out.
      setWhere: sql`${boardPollLease.holder} = ${holder} or ${boardPollLease.expiresAt} <= now()`,
    })
    .returning({ holder: boardPollLease.holder });
  return rows.length === 1 && rows[0]?.holder === holder;
}

// Gives the lease back, only if `holder` still has it (never another pass's).
export async function releasePollLease(
  db: Db,
  candidateId: CandidateId,
  holder: string,
): Promise<void> {
  await db
    .delete(boardPollLease)
    .where(and(eq(boardPollLease.candidateId, candidateId), eq(boardPollLease.holder, holder)));
}
