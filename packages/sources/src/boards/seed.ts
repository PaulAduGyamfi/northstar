import type { DiscoverOutcome, PreferenceValues } from "@northstar/db";
import { trace } from "@opentelemetry/api";
import { nameKey } from "../dedupe.js";
import { matchesPaul } from "../fit/paul-match.js";
import { type CrawlDeps, CrawlIndexUnavailable, CrawlPaused, crawlAll } from "./common-crawl.js";
import type { BoardTarget } from "./detect.js";
import { listBoard } from "./list.js";
import { atsAnswered, foundBreaker } from "./types.js";

// Where callers have always found it.
export { matchesPaul };

// Seeding boards in bulk (NS-330 slice 2): Common Crawl's index names thousands of ATS boards
// (slice 1). Each new one is checked with one read of its own ATS's public API, and kept only
// when it has an open job matching Paul's titles and places. Kept boards are added through the
// same `discoverBoard` as NS-317, so the database still refuses a board discovery ever logged and
// holds the day's cap. Nothing read during a check is saved.

// Boards seeding may add a day. They share discovery's daily count, so a full seeding day leaves
// discovery from postings capped too.
export const SEED_DAILY_CAP = 100;
// Board checks a run: each is one request to that ATS.
export const SEED_CHECKS_PER_RUN = 200;
// The least time between two checks on the same ATS, so no ATS sees a burst from us.
export const SAME_ATS_GAP_MS = 1_000;
// The switch that pauses every kind of automatic discovery (NS-330 slice 4 shows it on the page).
export const DISCOVERY_SOURCE = "source:discovery";

export type SeedDeps = CrawlDeps & {
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  // Every board discovery ever logged or Paul watches, as `<ats>:<board>`.
  alertCompanies?: () => Promise<string[]>;
  known: () => Promise<Set<string>>;
  // Null before Paul has set any.
  preferences: () => Promise<PreferenceValues | null>;
  // `discoverBoard` with SEED_DAILY_CAP.
  add: (board: BoardTarget) => Promise<DiscoverOutcome>;
  // The caller's own on/off setting, asked before each board with the `source:discovery` switch
  // (NS-382: the worker's `discovery_seed`), so turning it off stops a run under way. Absent, only
  // the switch is asked.
  stillOn?: () => Promise<boolean>;
};

export type SeedSummary = {
  crawl: string;
  found: number;
  known: number;
  checked: number;
  kept: number;
  added: number;
  failed: number;
  // Boards not checked this run: past SEED_CHECKS_PER_RUN, or from the one the day's cap refused.
  left: number;
  // Boards whose job site was paused (its switch off, its breaker open): a later run checks them.
  skipped: number;
  // Patterns whose index pages stopped early (paused or failed).
  patternsStopped: number;
  capped: boolean;
  // Paused while the run was under way (the switch, or the caller's setting): the rest were left.
  pausedMidRun: boolean;
};

export type SeedResult =
  | { status: "done"; summary: SeedSummary }
  | { status: "paused" }
  | { status: "no_titles" }
  | { status: "index_unavailable" };

type Check = "match" | "no_match" | "failed" | "paused";

// One board's check: its ATS's switch and breaker first, one read, the outcome told to the breaker
// as a poll would. Never throws.
async function check(
  deps: SeedDeps,
  board: BoardTarget,
  prefs: PreferenceValues,
  now: Date,
): Promise<Check> {
  const name = `source:${board.ats}`;
  // Checks count against the found boards' own breaker, never the one Paul's boards use.
  const breaker = foundBreaker(board.ats);
  let token: string | null = null;
  try {
    if (!(await deps.guard.isOn(name))) return "paused";
    const decision = await deps.guard.acquire(breaker);
    if (!decision.allowed) return "paused";
    token = decision.probe ? decision.probeToken : null;
  } catch {
    return "paused";
  }
  const report = async (ok: boolean, error = "Error") => {
    try {
      await deps.guard.report(breaker, ok ? { ok: true } : { ok: false, error }, token);
    } catch {
      // The next check reports again.
    }
  };
  try {
    const postings = await listBoard(deps, board, now, { firstPageOnly: true });
    await report(true);
    return postings.some((p) => matchesPaul(p.extraction, prefs)) ? "match" : "no_match";
  } catch (error) {
    // Crawled names are often stale: a board that is gone (404) or answers in a shape we don't
    // know is the ATS working, and so is our own refusal (a host that no longer resolves). Only
    // no answer, 429 and 5xx count against the found boards' breaker.
    await report(atsAnswered(error), error instanceof Error ? error.name : "Error");
    return "failed";
  }
}

// Whether discovery may go on: the `source:discovery` switch, then the caller's own setting.
async function stillOn(deps: SeedDeps): Promise<boolean> {
  try {
    if (!(await deps.guard.isOn(DISCOVERY_SOURCE))) return false;
    return deps.stillOn === undefined ? true : await deps.stillOn();
  } catch {
    return false;
  }
}

// The public index groups results by host. A large first host can otherwise
// consume every check, especially when the same index pages recur each day.
// Interleave providers and advance within each group even on a one-page index.
export function dailyBoards(boards: BoardTarget[], now: Date): BoardTarget[] {
  if (boards.length <= SEED_CHECKS_PER_RUN) return boards;
  const groups = new Map<string, BoardTarget[]>();
  for (const board of boards) {
    const group = groups.get(board.ats) ?? [];
    group.push(board);
    groups.set(board.ats, group);
  }
  const day = Math.abs(Math.floor(now.getTime() / 86_400_000)) || 0;
  const stride = Math.floor(SEED_CHECKS_PER_RUN / groups.size);
  const ordered: BoardTarget[] = [];
  for (let i = 0; ordered.length < boards.length; i++) {
    for (const group of groups.values()) {
      if (i >= group.length) continue;
      const board = group[(day * stride + i) % group.length];
      if (board) ordered.push(board);
    }
  }
  return ordered;
}

export async function seedBoards(deps: SeedDeps): Promise<SeedResult> {
  return trace
    .getTracer("@northstar/sources")
    .startActiveSpan("discover.seed", async (span): Promise<SeedResult> => {
      const end = (r: SeedResult): SeedResult => {
        // Counts and the outcome only: never a board, URL or preference.
        span.setAttribute("discover.seed.status", r.status);
        if (r.status === "done") {
          for (const [k, v] of Object.entries(r.summary)) {
            span.setAttribute(`discover.seed.${k}`, v);
          }
        }
        span.end();
        return r;
      };
      try {
        try {
          if (!(await deps.guard.isOn(DISCOVERY_SOURCE))) return end({ status: "paused" });
        } catch {
          return end({ status: "paused" });
        }
        const prefs = await deps.preferences();
        if (prefs === null || prefs.titles.length === 0) return end({ status: "no_titles" });
        const now = deps.now();
        let run: Awaited<ReturnType<typeof crawlAll>>;
        try {
          run = await crawlAll(deps, now);
        } catch (error) {
          if (error instanceof CrawlPaused) return end({ status: "paused" });
          if (error instanceof CrawlIndexUnavailable) return end({ status: "index_unavailable" });
          throw error;
        }
        const known = await deps.known();
        const fresh = dailyBoards(
          run.boards.filter((b) => !known.has(`${b.ats}:${b.board}`)),
          now,
        );
        // Only reorder public index results. Never request a domain or slug supplied by mail.
        if (deps.alertCompanies) {
          const key = (s: string) => nameKey(s).replaceAll(" ", "");
          const employers = new Set((await deps.alertCompanies()).map(key).filter(Boolean));
          if (employers.size) {
            const first = new Set(
              fresh.filter((b) => employers.has(key(b.board.split(".wd")[0] ?? ""))),
            );
            fresh.sort((a, b) => Number(first.has(b)) - Number(first.has(a)));
          }
        }
        const summary: SeedSummary = {
          crawl: run.crawl,
          found: run.boards.length,
          known: run.boards.length - fresh.length,
          checked: 0,
          kept: 0,
          added: 0,
          failed: 0,
          left: 0,
          skipped: 0,
          patternsStopped: run.patterns.filter((p) => p.outcome !== "ok").length,
          capped: false,
          pausedMidRun: false,
        };
        // When each ATS was last read, for the gap between checks.
        const lastRead = new Map<string, number>();
        // Job sites found paused this run: their other boards are skipped without asking again.
        const paused = new Set<string>();
        for (const [i, board] of fresh.entries()) {
          if (summary.checked >= SEED_CHECKS_PER_RUN) {
            summary.left = fresh.length - i;
            break;
          }
          // A pause holds the rest of a run (NS-382): asked before each board, as dbDiscover does.
          // A switch or setting that can't be read counts as paused.
          if (!(await stillOn(deps))) {
            summary.pausedMidRun = true;
            summary.left = fresh.length - i;
            break;
          }
          if (paused.has(board.ats)) {
            summary.skipped++;
            continue;
          }
          const last = lastRead.get(board.ats);
          const at = deps.now().getTime();
          if (last !== undefined && at - last < SAME_ATS_GAP_MS) {
            await deps.sleep(SAME_ATS_GAP_MS - (at - last));
          }
          const outcome = await check(deps, board, prefs, deps.now());
          if (outcome === "paused") {
            paused.add(board.ats);
            summary.skipped++;
            continue;
          }
          lastRead.set(board.ats, deps.now().getTime());
          summary.checked++;
          if (outcome === "failed") summary.failed++;
          if (outcome !== "match") continue;
          summary.kept++;
          try {
            const added = await deps.add(board);
            if (added === "added") summary.added++;
            if (added === "capped") {
              // This board and every one after it wait for another day.
              summary.capped = true;
              summary.left = fresh.length - i;
              break;
            }
          } catch {
            summary.failed++;
          }
        }
        return end({ status: "done", summary });
      } catch (error) {
        // Ended on every path, failures included; the error goes on to the caller.
        span.setAttribute("discover.seed.status", "error");
        span.end();
        throw error;
      }
    });
}
