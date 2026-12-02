import { type Db, type DiscoverOutcome, discoverBoard } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import type { DiscoverBoards } from "../ingest.js";

// How many boards automatic discovery may add a day (NS-317): each is read hourly, so the
// watchlist grows slowly and Paul can remove any in Companies to watch.
export const DISCOVERY_DAILY_CAP = 10;

// Thrown after every board was tried when any of them failed, so the ingest step puts the class on
// its span (never a silent drop). It names a count only.
export class DiscoveryFailed extends Error {
  constructor(readonly failed: number) {
    super(`${failed} board(s) could not be added`);
    this.name = "DiscoveryFailed";
  }
}

// The discovery port bound to packages/db, for the jobs CLI, the API and the worker. One board at
// a time; a board that throws doesn't stop the rest, and the port then throws DiscoveryFailed.
// `onOutcome` lets a caller count them.
export function dbDiscover(
  db: Db,
  candidateId: () => Promise<CandidateId> | CandidateId,
  now: () => Date,
  onOutcome?: (outcome: DiscoverOutcome | "failed") => void,
): DiscoverBoards {
  return async (boards) => {
    const owner = await candidateId();
    let failed = 0;
    for (const b of boards) {
      // `boardsIn` only yields ATS boards (never the HN thread or a feed).
      if (b.ats === "hn_hiring" || b.ats === "feed") continue;
      try {
        const outcome = await discoverBoard(db, {
          candidateId: owner,
          board: { ats: b.ats, board: b.board, url: b.url },
          dailyCap: DISCOVERY_DAILY_CAP,
          now: now(),
        });
        onOutcome?.(outcome);
      } catch {
        failed++;
        onOutcome?.("failed");
      }
    }
    if (failed > 0) throw new DiscoveryFailed(failed);
  };
}
