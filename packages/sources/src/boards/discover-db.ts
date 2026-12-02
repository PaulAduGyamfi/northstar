import { type Db, type DiscoverOutcome, discoverBoard } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import type { DiscoverBoards } from "../ingest.js";

// How many boards automatic discovery may add a day (NS-317): each is read hourly, so the
// watchlist grows slowly and Paul can remove any in Companies to watch.
export const DISCOVERY_DAILY_CAP = 10;

// The discovery port bound to packages/db, for the jobs CLI, the API and the worker. One board at
// a time; a board that throws doesn't stop the rest. `onOutcome` lets a caller count them.
export function dbDiscover(
  db: Db,
  candidateId: () => Promise<CandidateId> | CandidateId,
  now: () => Date,
  onOutcome?: (outcome: DiscoverOutcome | "failed") => void,
): DiscoverBoards {
  return async (boards) => {
    const owner = await candidateId();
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
        onOutcome?.("failed");
      }
    }
  };
}
