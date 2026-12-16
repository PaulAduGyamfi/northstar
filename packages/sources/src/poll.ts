import { randomUUID } from "node:crypto";
import type {
  DedupeCandidate,
  NextState,
  PollResult,
  PreferenceValues,
  Watch,
} from "@northstar/db";
import type { CallDecision, CallOutcome } from "@northstar/domain";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { readPostingDetail } from "./boards/details.js";
import { listBoardRead, postingPrefix } from "./boards/list.js";
import { atsAnswered, boardGone, foundBreaker } from "./boards/types.js";
import type { Extraction } from "./extraction.js";
import type { FetchDeps } from "./fetch.js";
import { matchesPaul } from "./fit/paul-match.js";
import { type DiscoverBoards, type IngestDeps, storeExtraction } from "./ingest.js";

// One poll pass over the watchlist (SRC-003, ADR-0015). Plain function, every dependency passed
// in, no process state: `jobs run` calls it once a minute today, a Temporal activity later.

// Minutes between polls per tier (SRC-012): inside each SLO (15 min, 30 min, 2 h) with room for
// one failed poll.
export const TIER_MINUTES: Record<1 | 2 | 3, number> = { 1: 10, 2: 20, 3: 60 };
// Backoff (RES-002): a failing board's interval doubles per failure, up to 6 hours.
export const MAX_BACKOFF_MINUTES = 6 * 60;
// Quarantine (RES-003): read only now and then, until a probe works or Paul retries it.
export const QUARANTINE_AFTER = 5;
// A quarantined board is probed on its own this long after its last try (NS-374 item 33), still
// under its switch and breaker, so a board down for an afternoon comes back without Paul.
export const QUARANTINE_PROBE_MINUTES = 24 * 60;
// A board whose last answer was gone (a 404 or 410) waits a week: about 50 reads a year at most.
export const GONE_PROBE_MINUTES = 7 * 24 * 60;
// At most this many quarantined boards are probed a pass; the rest stay due for a later pass. A
// backlog (every board quarantined before probes existed is due at once) never fills a pass with
// failing reads that could open an ATS's breaker for Paul's healthy boards, or take every found
// board's slot.
export const QUARANTINE_PROBES_PER_PASS = 2;
// A board gone for good (NS-357, `boardGone`) is quarantined once it fails this many times in a
// row, the last one gone.
export const GONE_QUARANTINE_AFTER = 2;
// Boards Northstar found itself (NS-317, NS-330) read a pass, after all of Paul's own due boards:
// the low-priority lane. A pass runs every minute (`jobs run`, the worker's board poll), so this is
// at most 300 found-board reads an hour, each one page of a listing that pages (NS-374 item 30).
// The rest stay due for a later pass.
export const FOUND_POLLS_PER_PASS = 5;
// Posting details read a board a pass (NS-374 item 30), for the listings that give none: a new
// posting past this waits, unsaved, for the board's next poll, where it is still new.
export const MAX_DETAIL_READS = 20;

// A board's listing closes a saved job only on two complete reads that leave it out at least this
// far apart (NS-426): one bad listing, or two polls ten minutes apart, never closes a job.
export const LISTING_CLOSED_GAP_MS = 6 * 60 * 60 * 1000;

// The kill switch and circuit breaker for each ATS (RES-008, RES-002), both named
// `source:<ats>`. bin.ts wires them to packages/db; tests pass fakes.
export type PollGuard = {
  isOn: (subsystem: string) => Promise<boolean>;
  acquire: (dependency: string) => Promise<CallDecision>;
  report: (dependency: string, outcome: CallOutcome, probeToken: string | null) => Promise<void>;
};

export type PollDeps = FetchDeps & {
  guard: PollGuard;
  // Automatic company discovery (NS-317): boards the saved postings name.
  discover?: DiscoverBoards;
  store: {
    observe?: (
      channel: "direct" | "feed",
      ids: string[],
      expiry: ReadonlyMap<string, Date>,
    ) => Promise<void>;
    due: (now: Date) => Promise<Watch[]>;
    candidates: () => Promise<DedupeCandidate[]>;
    save: IngestDeps["store"]["save"];
    record: (watch: Watch, now: Date, result: PollResult, next: NextState) => Promise<void>;
    // Paul's search preferences (NS-330): a found board saves only postings matching them.
    preferences: () => Promise<PreferenceValues | null>;
    // A board's complete listing as a closure signal (NS-426): judges the saved jobs whose links
    // are all under `postingPrefix` against what the listing showed. Optional: without it, no
    // board closes a job.
    listing?: (
      watch: Watch,
      input: {
        postingPrefix: string;
        seen: { urls: ReadonlySet<string>; atsIds: ReadonlySet<string> };
        now: Date;
      },
    ) => Promise<{ closed: number; reopened: number; marked: number; failed: number }>;
    // One pass at a time per candidate (NS-356): `jobs run` and the worker's board poll both call
    // pollDue, from different processes. `take` claims or renews the lease for this holder on the
    // database's clock and answers false while another holder's lease is live; `release` gives it
    // back. A holder that dies leaves a lease that expires on its own.
    lease: {
      take: (holder: string) => Promise<boolean>;
      release: (holder: string) => Promise<void>;
    };
  };
};

export type PassSummary = {
  boards: number;
  added: number;
  failed: number;
  quarantined: number;
  // Boards held back by a kill switch or an open breaker; set only when there was one.
  paused?: number;
  // Found boards due but left for a later pass (FOUND_POLLS_PER_PASS); set only when there was one.
  deferred?: number;
  // Another pass held the lease (NS-356): this one read nothing, or stopped before the next board.
  busy?: true;
  // Postings read from a board that couldn't be saved (#794 R8); set only when there was one. They
  // stay unsaved, so the board's next poll tries them again. A count only.
  saveFailed?: number;
};

export function pollDue(deps: PollDeps, now: Date): Promise<PassSummary> {
  return trace
    .getTracer("@northstar/sources")
    .startActiveSpan("source.poll_pass", async (span): Promise<PassSummary> => {
      try {
        const holder = randomUUID();
        // A take that throws fails the pass: nothing is ever read without the lease.
        if (!(await deps.store.lease.take(holder))) {
          span.setAttribute("source.lease", "busy");
          return { boards: 0, added: 0, failed: 0, quarantined: 0, busy: true };
        }
        span.setAttribute("source.lease", "taken");
        try {
          const summary = await pollHeld(deps, now, holder);
          if (summary.busy) span.setAttribute("source.lease", "lost");
          span.setAttribute("source.boards", summary.boards);
          return summary;
        } finally {
          // A release that fails leaves the lease to expire (POLL_LEASE_SECONDS) and never fails
          // the pass; its error's name goes on the span.
          await deps.store.lease.release(holder).catch((error: unknown) => {
            span.setAttribute("source.lease_release_failed", errorName(error));
          });
        }
      } finally {
        span.end();
      }
    });
}

async function pollHeld(deps: PollDeps, now: Date, holder: string): Promise<PassSummary> {
  const dueNow = await deps.store.due(now);
  // The quarantined boards' probes, at most QUARANTINE_PROBES_PER_PASS a pass, in due order. A
  // probe held back by its switch or breaker still takes its slot: the rest wait a pass.
  let probes = 0;
  const all = dueNow.filter(
    (w) => w.status !== "quarantined" || probes++ < QUARANTINE_PROBES_PER_PASS,
  );
  // Paul's own boards first, then at most FOUND_POLLS_PER_PASS of the ones Northstar found.
  const found = all.filter((w) => w.origin === "northstar");
  const due = [...all.filter((w) => w.origin !== "northstar"), ...found];
  const summary: PassSummary = { boards: due.length, added: 0, failed: 0, quarantined: 0 };
  // Only an admitted read spends a found-board slot. Otherwise five overdue
  // boards on one paused source can block every other source indefinitely.
  let admitted = 0;
  const held = new Set<Watch["ats"]>();
  // The stored jobs dedupe compares against and their seen-before index (NS-426): read once a
  // pass, when the first board answers, and kept current as the pass saves, so a posting on a
  // later board is compared with one an earlier board saved. A read that fails fails that board,
  // and is tried again for the next.
  let stored: Promise<Stored> | null = null;
  const existing = () => {
    stored ??= deps.store.candidates().then(
      (jobs) => ({ jobs, known: new Known(jobs) }),
      (error: unknown) => {
        stored = null;
        throw error;
      },
    );
    return stored;
  };
  // Read once a pass, and only when a found board is due.
  let prefs: PreferenceValues | null | undefined;
  const preferences = async () => {
    if (prefs === undefined) prefs = await deps.store.preferences();
    return prefs;
  };
  // One board at a time: a pass is small, and it keeps each ATS at one request at a time.
  for (const [i, watch] of due.entries()) {
    if (watch.origin === "northstar") {
      if (admitted >= FOUND_POLLS_PER_PASS) {
        summary.deferred = due.length - i;
        summary.boards = i;
        break;
      }
      // Every found board on this ATS shares its switch and breaker. Do
      // not hit the database once per board during an outage.
      if (held.has(watch.ats)) {
        summary.paused = (summary.paused ?? 0) + 1;
        continue;
      }
    }
    // Renewed before each board after the first, so a long pass keeps its lease, and a pass whose
    // lease lapsed and was taken by another stops instead of reading beside it.
    if (i > 0 && !(await deps.store.lease.take(holder))) {
      summary.busy = true;
      // Only the boards this pass got to; the rest are the other pass's to read.
      summary.boards = i;
      break;
    }
    const admission = await admit(deps.guard, watch);
    if (!admission.ok) {
      // Not read and not recorded: the board stays due, its own backoff untouched, and it is
      // read on the first pass after the switch is back on or the breaker lets calls through.
      pausedSpan(watch, admission);
      if (watch.origin === "northstar") held.add(watch.ats);
      summary.paused = (summary.paused ?? 0) + 1;
      continue;
    }
    if (watch.origin === "northstar") admitted++;
    const keep =
      watch.origin === "northstar"
        ? await (async () => {
            const p = await preferences();
            // No preferences yet: a found board saves nothing.
            return (x: Extraction) => p !== null && matchesPaul(x, p);
          })()
        : null;
    // Renewed before each posting's details read too (NS-374 item 30): a board with many new
    // postings can take longer than the lease, and a lost lease stops the board where it is.
    const renew = () => deps.store.lease.take(holder);
    const { result, gone, leaseLost } = await pollBoard(
      deps,
      watch,
      admission,
      now,
      existing,
      keep,
      renew,
    );
    // Without saved search preferences, there is no evidence of a miss.
    if (prefs === null) delete result.matched;
    const next = nextState(watch, result.outcome === "ok", now, result.seen === 0, gone);
    await deps.store.record(watch, now, result, next);
    summary.added += result.added;
    if (result.failed > 0) summary.saveFailed = (summary.saveFailed ?? 0) + result.failed;
    if (result.outcome === "failed") summary.failed++;
    // Newly quarantined only: a probe that failed again is no news.
    if (next.status === "quarantined" && watch.status !== "quarantined") summary.quarantined++;
    if (leaseLost) {
      summary.busy = true;
      summary.boards = i + 1;
      break;
    }
  }
  return summary;
}

type Admission =
  | { ok: false; by: "kill_switch" | "breaker" }
  // The check itself failed; `error` is the error's name, never its message.
  | { ok: false; by: "guard_error"; error: string }
  | { ok: true; dependency: string; probeToken: string | null };

// May this board be read now? Its ATS's switch must be on and its breaker must allow the call.
// A check that throws (Postgres down) holds the board back: no unguarded call goes out.
// A board Northstar found has its own breaker (`foundBreaker`), under the same switch.
async function admit(guard: PollGuard, watch: Watch): Promise<Admission> {
  const name = `source:${watch.ats}`;
  const breaker = watch.origin === "northstar" ? foundBreaker(watch.ats) : name;
  try {
    if (!(await guard.isOn(name))) return { ok: false, by: "kill_switch" };
    const decision = await guard.acquire(breaker);
    if (!decision.allowed) return { ok: false, by: "breaker" };
    return {
      ok: true,
      dependency: breaker,
      probeToken: decision.probe ? decision.probeToken : null,
    };
  } catch (error) {
    return { ok: false, by: "guard_error", error: errorName(error) };
  }
}

// A held-back board leaves a trace, so "why wasn't this board read?" has an answer.
function pausedSpan(watch: Watch, admission: Admission & { ok: false }): void {
  const span = trace.getTracer("@northstar/sources").startSpan("source.poll.paused");
  span.setAttributes({
    "source.ats": watch.ats,
    "source.watch_id": watch.id,
    "source.paused_by": admission.by,
  });
  // Tells "Postgres down" from a bad name in traces, by error name only.
  if (admission.by === "guard_error") span.setAttribute("source.guard_error", admission.error);
  span.end();
}

// When the board is next due and in what state, from this poll's outcome.
// `empty` (NS-356): the board answered with no postings at all. Only an OK poll counts toward the
// empty streak; a failure or a poll with postings starts it again.
// `gone` (NS-357): the board read failed in a way every later poll gets too (`boardGone`), so it
// is quarantined after GONE_QUARANTINE_AFTER failures instead of QUARANTINE_AFTER.
export function nextState(
  watch: Watch,
  ok: boolean,
  now: Date,
  empty = false,
  gone = false,
): NextState {
  const base = TIER_MINUTES[watch.tier];
  if (ok) {
    return {
      nextPollAt: addMinutes(now, base),
      status: "ok",
      consecutiveFailures: 0,
      consecutiveEmpty: empty ? watch.consecutiveEmpty + 1 : 0,
    };
  }
  const failures = watch.consecutiveFailures + 1;
  // A gone answer quarantines on the second failure in a row, so one stray 404 (a deploy, a CDN
  // blip) still heals by itself after one backoff, as posting liveness wants two answers. A board
  // already quarantined stays so until a probe works.
  const quarantined =
    watch.status === "quarantined" ||
    (gone && failures >= GONE_QUARANTINE_AFTER) ||
    failures >= QUARANTINE_AFTER;
  // Quarantined, the next try is a slow probe, never the backoff's few hours.
  const wait = quarantined
    ? gone
      ? GONE_PROBE_MINUTES
      : QUARANTINE_PROBE_MINUTES
    : Math.min(base * 2 ** failures, MAX_BACKOFF_MINUTES);
  return {
    nextPollAt: addMinutes(now, wait),
    status: quarantined ? "quarantined" : "backing_off",
    consecutiveFailures: failures,
    consecutiveEmpty: 0,
  };
}

// Reads one board and saves its new postings. Never throws: any failure, ours or the board's,
// becomes a result for this board alone (ADR-0007), so the pass goes on. One posting that won't
// save is counted and skipped; the board fails only when every new posting failed (the database
// is down, say) or the board itself couldn't be read.
function pollBoard(
  deps: PollDeps,
  watch: Watch,
  admission: { dependency: string; probeToken: string | null },
  now: Date,
  // The pass's stored jobs and their index, read once a pass (NS-426); this board's saves are
  // added to both.
  candidates: () => Promise<Stored>,
  // For a found board: which postings to save; the rest are never stored (NS-330).
  keep: ((x: Extraction) => boolean) | null = null,
  // Claims the pass's lease again; false once another pass holds it.
  renew: () => Promise<boolean> = async () => true,
): Promise<{ result: PollResult; gone: boolean; leaseLost: boolean }> {
  return trace
    .getTracer("@northstar/sources")
    .startActiveSpan(
      "source.poll",
      async (span): Promise<{ result: PollResult; gone: boolean; leaseLost: boolean }> => {
        span.setAttribute("source.ats", watch.ats);
        // The watch's random id, never the board's name or a hash of it: board names are short
        // and public, so a hash could be reversed to learn which companies Paul watches.
        span.setAttribute("source.watch_id", watch.id);
        let seen = 0;
        let added = 0;
        let failed = 0;
        let lastError: string | null = null;
        // The board itself is gone for good (NS-357): quarantined at once by the caller.
        let gone = false;
        // Posting details (NS-374 item 30): read, failed, and new postings left for the next poll.
        let detailsRead = 0;
        let detailsFailed = 0;
        let deferred = 0;
        // Another pass took the lease mid-board: this one saves nothing more (NS-356).
        let leaseLost = false;
        // What the read left out, whether it was the board's whole list, and what that list
        // closed or reopened (NS-426).
        let matched = false;
        let threadStartedAt: Date | undefined;
        let dropped = 0;
        let complete = false;
        let listing: { closed: number; reopened: number; marked: number; failed: number } | null =
          null;
        const finish = (outcome: PollResult["outcome"]) => {
          span.setAttributes({
            "source.outcome": outcome,
            "source.seen": seen,
            "source.added": added,
            "source.failed": failed,
            "source.gone": gone,
            "source.details_read": detailsRead,
            "source.details_failed": detailsFailed,
            "source.deferred": deferred,
            "source.lease_lost": leaseLost,
            "source.dropped": dropped,
            "source.complete": complete,
            ...(listing
              ? {
                  "source.listing_closed": listing.closed,
                  "source.listing_reopened": listing.reopened,
                  "source.listing_failed": listing.failed,
                }
              : {}),
          });
          if (outcome === "failed") {
            span.setStatus({ code: SpanStatusCode.ERROR, message: lastError ?? "Error" });
          }
          return {
            result: {
              outcome,
              seen,
              added,
              failed,
              errorName: lastError,
              ...(dropped ? { dropped } : {}),
              ...(threadStartedAt ? { threadStartedAt } : {}),
              ...(keep && !leaseLost && (matched || (complete && !failed && !deferred))
                ? { matched }
                : {}),
            },
            gone,
            leaseLost,
          };
        };
        // Tells the ATS's breaker how the board read went. Only the read counts: saving postings
        // is our database, not the ATS. A report that fails is noted and the poll goes on.
        const report = async (outcome: CallOutcome) => {
          try {
            await deps.guard.report(admission.dependency, outcome, admission.probeToken);
          } catch {
            span.setAttribute("source.breaker_report_failed", true);
          }
        };
        try {
          let read: Awaited<ReturnType<typeof listBoardRead>>;
          try {
            // A found board's listing is read one page a poll: Northstar sends no more to boards
            // Paul never picked than it did before paging (NS-374 item 30).
            read = await listBoardRead(deps, { ats: watch.ats, board: watch.board }, now, {
              firstPageOnly: watch.origin === "northstar",
            });
          } catch (error) {
            // A found board that is gone is the ATS answering: it backs off and is quarantined like
            // any board, but doesn't count against the found boards' own breaker either (NS-330).
            // Gone for good (NS-357): quarantined at once by the caller, and, Paul's own board
            // too, never counted against the ATS's breaker (Paul, 2026-12-09: "Stop counting it"):
            // one board that left says nothing about the ATS, and five of them in a row would
            // pause every board on it. A failure that may pass (no answer, 429, 5xx) still counts.
            // Never the HN thread: its 404 is Algolia's search, not a board that left (NS-357).
            gone = watch.ats !== "hn_hiring" && boardGone(error);
            const answered = gone || (watch.origin === "northstar" && atsAnswered(error));
            await report(answered ? { ok: true } : { ok: false, error: errorName(error) });
            throw error;
          }
          await report({ ok: true });
          const { postings } = read;
          seen = postings.length;
          dropped = read.dropped;
          threadStartedAt = read.threadStartedAt;

          const { jobs: existing, known } = await candidates();
          const observed = new Set<string>();
          const expiry = new Map<string, Date>();
          function observe(id: string, until?: Date) {
            observed.add(id);
            if (until && until.getTime() > (expiry.get(id)?.getTime() ?? 0)) expiry.set(id, until);
          }
          let tried = 0;
          // Off once one details read fails: the board's other new postings this pass are saved
          // without one, so a broken details answer costs one try and never stops jobs being saved.
          let readDetails = true;
          for (const p of postings) {
            let x = p.extraction;
            const eligible = !keep || keep(x);
            if (eligible) matched = true;
            // Even a known link can be new evidence of syndication.
            const previous = known.get(p.url, x);
            if (previous) {
              observe(previous, p.expiresAt);
              continue;
            }
            if (!eligible) continue;
            // A newly discovered undated inventory is not a wave of new jobs.
            if (
              !x.fields.postedAt &&
              (!watch.lastSuccessAt || watch.ats === "feed" || watch.ats === "workday")
            )
              x = { ...x, fields: { ...x.fields, backlog: true } };
            if (p.detail && x.fields.description === null && readDetails) {
              if (detailsRead + detailsFailed >= MAX_DETAIL_READS) {
                deferred++;
                continue;
              }
              // A lease that can't be read counts as lost: stop rather than read beside another pass.
              if (!(await renew().catch(() => false))) {
                leaseLost = true;
                break;
              }
              try {
                const description = await readPostingDetail(deps, p.detail, now);
                x = { ...x, fields: { ...x.fields, description } };
                detailsRead++;
              } catch (error) {
                detailsFailed++;
                readDetails = false;
                span.setAttribute("source.details_error", errorName(error));
              }
            }
            tried++;
            try {
              const saved = await storeExtraction(deps, existing, p.url, x);
              if ("jobId" in saved) observe(saved.jobId, p.expiresAt);
              if (saved.status === "created") added++;
              // So the next posting on this board is compared against this one too.
              if (saved.status === "created" || saved.status === "merged") {
                remember(existing, saved.jobId, p.url, x);
                known.add(saved.jobId, p.url, x);
              }
            } catch (error) {
              failed++;
              lastError = errorName(error);
            }
          }
          if (observed.size && deps.store.observe) {
            const channel = watch.ats === "feed" || watch.ats === "hn_hiring" ? "feed" : "direct";
            await deps.store.observe(channel, [...observed], expiry);
          }
          // A complete read is the board's whole list: a saved job of this board it leaves out
          // has closed (NS-426). Never after a lost lease, whose pass stopped partway. A step that
          // fails is noted on the span and never fails the board.
          const prefix = postingPrefix(watch);
          if (read.complete && !leaseLost && prefix !== null && deps.store.listing) {
            // The lease again first: a pass that ran past it (slow details reads) must not judge
            // the board beside the pass that took it.
            if (!(await renew().catch(() => false))) {
              leaseLost = true;
              return finish(tried > 0 && failed === tried ? "failed" : "ok");
            }
            try {
              listing = await deps.store.listing(watch, {
                postingPrefix: prefix,
                seen: seenOf(postings, watch.ats),
                now,
              });
            } catch (error) {
              span.setAttribute("source.listing_error", errorName(error));
            }
          }
          complete = read.complete;
          return finish(tried > 0 && failed === tried ? "failed" : "ok");
        } catch (error) {
          lastError = errorName(error);
          return finish("failed");
        } finally {
          span.end();
        }
      },
    );
}

// A pass's stored jobs with their seen-before index, kept in step by `remember` and `known.add`.
type Stored = { jobs: DedupeCandidate[]; known: Known };

// The links and ATS ids already stored, for a constant-time "seen before?" per posting.
class Known {
  private readonly keys = new Map<string, string>();
  constructor(existing: DedupeCandidate[]) {
    for (const j of existing) for (const s of j.sources) this.add(j.jobId, s.url, s);
  }
  get(url: string, x: Extraction) {
    return (
      this.keys.get(`url:${url}`) ??
      (x.atsPostingId === null ? undefined : this.keys.get(`ats:${x.ats}:${x.atsPostingId}`))
    );
  }
  add(jobId: string, url: string, x: { ats: string | null; atsPostingId: string | null }) {
    this.keys.set(`url:${url}`, jobId);
    if (x.atsPostingId !== null) this.keys.set(`ats:${x.ats}:${x.atsPostingId}`, jobId);
  }
}

// What a board's listing showed: its posting links, and its ATS posting ids for this ATS only.
function seenOf(
  postings: { url: string; extraction: Extraction }[],
  ats: string,
): { urls: Set<string>; atsIds: Set<string> } {
  const urls = new Set<string>();
  const atsIds = new Set<string>();
  for (const p of postings) {
    urls.add(p.url);
    if (p.extraction.ats === ats && p.extraction.atsPostingId !== null) {
      atsIds.add(p.extraction.atsPostingId);
    }
  }
  return { urls, atsIds };
}

const errorName = (error: unknown) => (error instanceof Error ? error.name : "Error");

function remember(existing: DedupeCandidate[], jobId: string, url: string, x: Extraction): void {
  const source = { url, ats: x.ats, atsPostingId: x.atsPostingId };
  const job = existing.find((j) => j.jobId === jobId);
  if (job) {
    job.sources.push(source);
    return;
  }
  existing.push({
    jobId,
    company: x.fields.company,
    title: x.fields.title,
    location: x.fields.location,
    description: x.fields.description,
    sources: [source],
  });
}

const addMinutes = (d: Date, min: number) => new Date(d.getTime() + min * 60_000);
