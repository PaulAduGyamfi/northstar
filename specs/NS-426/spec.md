# NS-426: sourcing that scales and closes filled jobs

Status: in progress (agent 7, autonomous lane)
Parent: #794 (issue #1012), from Paul's audit of 2026-12-10 (sourcing slice)
Requirements: SRC-003 (board polling), SRC-006 (dedupe), SRC-010 (posting liveness),
SRC-012…016 (freshness first), RES-002/003/007 (backoff, quarantine, no silent drop)
Rules that apply: ADR-0003, ADR-0007, ADR-0015, `.claude/rules/gateways.md`

## Why
The audit found that the board poll and the liveness pass read every row they ever stored, so
both slow down as Northstar runs and the dedupe read breaks outright past Postgres's 65,535
bind parameters. It also found that filled jobs close late or never, that a new board's backlog
is announced as fresh, and that the list of boards Northstar found itself only grows.

## Slices (slices 1 and 2 share the first PR; one PR each after)
1. **Bounded dedupe reads (P1-1).** `readDedupeCandidates` reads the candidate's sources with
   one query on `job_source.candidate_id` (never `inArray` over every job id) and groups them
   with a Map. Only jobs first seen in the last `CONTENT_DEDUPE_DAYS` (90) carry their
   description, so the content rule compares against recent jobs only; ATS ids and links still
   match every stored job. A poll pass reads the candidates once, not once a board, and keeps
   them current as it saves.
2. **Liveness reads (P1-2).** Each job's last two answers only, and a job closed more than 30
   days ago is no longer re-checked.
3. **Closures from a board's own listing (P1-3).** A complete board read (not truncated by the
   posting or page caps, not a found board's first page) records `closed` for saved postings
   missing from it, under the two-in-a-row rule. This covers every ATS board, Workday and Workable
   included, which no API check reaches (HN and feeds can't be judged this way).
4. **No false fresh alerts (P1-4).** A posting with no known date (Workday's "30+ Days Ago", an
   undated feed item) and a new watch's first read are backlog: no fresh-job alert and no
   freshness boost.
5. **Found boards retire (P1-5).** A found board with no posting matching Paul after N polls is
   retired, and active found boards are capped.
6. **P2s.** No content merge across different posting ids on one ATS, and both locations
   required; dropped postings counted per board; sort by date before the caps; CDATA stripped
   before the DOCTYPE test; a larger draft cap in a new HN thread's first 48 hours; Greenhouse's
   posted date never from `updated_at`.

## Acceptance criteria (slices 1 and 2)
- [ ] A test shows `readDedupeCandidates` returns every job's sources without an `inArray` over
      job ids, and a description only for jobs first seen in the last 90 days.
- [ ] A test shows one poll pass over several boards reads the candidates once, and a posting on
      a later board is deduped against one an earlier board saved in the same pass.
- [ ] Tests show a job closed before the closed-since cutoff isn't listed for a check, one that
      reopened still is, and a job's state comes from its newest answers however many came before.
- [ ] `@northstar/db` and `@northstar/sources` lint, typecheck and test pass, and the worker's
      board-poll tests too.

## Acceptance criteria (slice 3)
- [ ] `listBoardRead` says a read is complete only when no posting was dropped and no cap, page
      limit or failed later page cut it short; a feed is never complete.
- [ ] `postingPrefix` gives each board's own posting links, and null for a feed.
- [ ] `recordBoardListing` closes a job only on two complete reads that leave it out at least
      `LISTING_CLOSED_GAP_MS` (6 hours) apart, writes `open` for a job seen again after one miss,
      reopens a closed job the board lists again, and leaves alone a job with any source outside
      the prefix, a draft and another board's job; it reads only the board's own jobs' checks.
- [ ] `pollDue` hands only a complete read's links and ids to it, after the board's saves, never
      after a lost lease, and a failure there never fails the board.

## Failure modes
A content duplicate of a job first seen over 90 days ago is saved as a new job (its ATS id and
link still match). That is the intended trade: an old, likely filled posting is not worth reading
every description for. The same holds for a job pasted in the app or a draft completed by the
model: neither is content-merged into a job first seen over 90 days ago. A candidates read that
fails fails the board being read (recorded as failed, counting toward its backoff), and the next
board tries the read again. A job saved by another process during a pass (a capture, `jobs add`)
isn't in the pass's copy: its link and ATS id are still caught when the save re-checks
`job_source` in its transaction, and only a content merge with it is missed.

Slice 3: the cost of a wrong closure is real: the hourly pass then withdraws the job's unsent
application and closes its Gate request, and nothing puts it back (Paul prepares it again by
hand). So a listing judges only jobs every source of which the board's own list API supplied,
never a job Paul added himself (an unlisted posting he pasted would look absent). A Lever or
Workday posting saved by the poll is matched by its link and id as the list builds them. A board
that lists only part of its postings while answering 200 could close jobs it left out. The gap (two misses at least six hours apart) and the `open` answer on any sighting keep a
single bad listing from closing anything; a job closed wrongly reopens on the next listing that shows
it, but an application it withdrew stays withdrawn, as with the API check. HN closes last month's
comments… was the first plan; the security review showed it would also close HN jobs Paul added by
hand and comments still being prepared at the month's turn, so HN never closes a job this way. An
empty listing, or one that ended short of the board's own total, is never complete, and a closed
answer inside the gap is refused again inside its write's transaction, so two passes at once can't
close a job on one listing.

## Observability
No new events. The pass span keeps its counts.

## Decisions made without Paul
- Slice 3: six hours between the two missed listings, at most 200 answers a board a poll; HN and
  feeds never close a job by listing.
- 90 days for content dedupe (the audit's figure; the queue already ignores jobs over 30 days).

## Remaining sourcing work for #1012

Migration 0181 marks undated first-poll inventory and undated feed and Workday
items as backlog. Suppress alerts and freshness boosts for that inventory.
A Workday 30+ label supplies a lower bound. Ignore Greenhouse edit times.
Show dropped records on each board. Retire only discovered boards after 30
successful complete checks without a match. Count no misses without preferences.
Cap discovered watches at 500 per person and keep manual watches independent.
Sort oversize listings before truncation and keep distinct requisitions separate.
Allow up to ten drafts per pass for 48 hours after a new HN thread starts, within
the existing daily budget. Keep closure rules for partial reads unchanged.
