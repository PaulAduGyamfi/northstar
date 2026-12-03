import { type Db, type DiscoverOutcome, discoverBoard, isSubsystemOn } from "@northstar/db";
import type { CandidateId } from "@northstar/domain";
import type { DiscoverBoards } from "../ingest.js";
import { DISCOVERY_SOURCE } from "./seed.js";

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
// Paused (the `source:discovery` switch, "Stop finding new companies", NS-330 slice 4), it adds
// nothing, as seeding from the crawl doesn't. The switch is asked before each board, so a stop
// pressed mid-run holds the rest back. A switch that can't be read adds that board nothing (fail
// closed) and counts it failed, so DiscoveryFailed puts it on the ingest span. `isOn` is the
// switch read, the stored `source:discovery` unless a test passes its own.
export function dbDiscover(
  db: Db,
  candidateId: () => Promise<CandidateId> | CandidateId,
  now: () => Date,
  onOutcome?: (outcome: DiscoverOutcome | "failed" | "paused") => void,
  isOn: (owner: CandidateId) => Promise<boolean> = (owner) =>
    isSubsystemOn(db, owner, DISCOVERY_SOURCE),
): DiscoverBoards {
  return async (boards) => {
    const owner = await candidateId();
    let failed = 0;
    for (const b of boards) {
      // `boardsIn` only yields ATS boards (never the HN thread or a feed).
      if (b.ats === "hn_hiring" || b.ats === "feed") continue;
      let on: boolean;
      try {
        on = await isOn(owner);
      } catch {
        failed++;
        onOutcome?.("failed");
        continue;
      }
      if (!on) {
        onOutcome?.("paused");
        continue;
      }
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
