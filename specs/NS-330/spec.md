# NS-330: Find thousands of company job boards automatically

Status: draft
Issue: #590 (agent-filed, Parent: #493). Follows NS-317 (#561), which finds boards one at a time
from saved postings.
Requirements: SRC-003 (watchlist), SRC-012…016 (freshness), RES-002/003/008 (breakers, backoff,
kill switches); ADR-0003 (public sources only; LinkedIn, Indeed and Glassdoor never fetched),
ADR-0015 (board polling)
Rules that apply: `.claude/rules/gateways.md`, `.claude/rules/db.md`, AGENTS.md, NS-328's plain
words for every page string

## Why
Paul wants Northstar to find jobs the way Jobright does: across thousands of companies he never
named. Paid plans are ruled out (Adzuna only if he asks). He approved "use every way possible" for
free, legal sources. Discovery from saved postings (NS-317) finds a few boards a day. Common Crawl's
public URL index lists every ATS board page it has crawled, which is enough to seed thousands.

## Slices
1. **Common Crawl reader** (plain code, no storage): query the index for the ATS hosts, turn each
   URL into a board.
2. **Seeding run**: validate each board with one read of its own public API, keep the ones with at
   least one job matching Paul's titles and places, and add them as found boards, capped per day.
3. **Polite polling**: found boards are polled after Paul's own, a few per pass, and save only
   postings that match his titles and places.
4. **Visible and pausable**: Companies to watch says "Northstar is watching N companies it found",
   with a button to pause finding new ones.

## Slice 1 behavior
1. `commonCrawlTerms` declares the source's terms status (`official-api`: Common Crawl's own public
   index server). Paul reads the full terms before the first real run (see Open questions).
2. `newestCrawl(deps)` reads `https://index.commoncrawl.org/collinfo.json` once per run through
   `safeFetch` and takes the first entry's id. The id must match `CC-MAIN-YYYY-NN`; anything
   else stops the run (`CrawlIndexUnavailable`).
3. `crawlBoards(deps, crawl, host)` asks `https://index.commoncrawl.org/<id>-index` for one host
   pattern from the fixed list (`CRAWL_PATTERNS`): `boards.greenhouse.io/*`,
   `job-boards.greenhouse.io/*`, `jobs.lever.co/*`, `jobs.ashbyhq.com/*`,
   `apply.workable.com/*`, `jobs.smartrecruiters.com/*`, `*.myworkdayjobs.com`
   (`matchType=domain`). It sends `output=json`, `fl=url`, `filter=status:200` and asks
   `showNumPages` first, then reads at most `MAX_CRAWL_PAGES` (3) pages per host.
4. Each answer line is parsed on its own: JSON with a string `url` of at most 2,000 characters.
   A bad line is skipped and counted. Each URL becomes a board through NS-317's `boardOf`
   (`detectBoard`, else `detectAts` then its board). Only `DISCOVERABLE` kinds are kept, each once.
   No URL is ever fetched.
5. Every request goes through `safeFetch` (https only, public addresses, size and time limits),
   behind the `source:commoncrawl` kill switch and the `commoncrawl` breaker. A 503 or 429 opens
   toward the breaker and stops that host's pages for the run.
6. The run sends no identity of Paul's: a fixed User-Agent naming Northstar, nothing else.

## Slice 2 behavior
1. `jobs discover` (Paul runs it on his machine): while the `source:discovery` switch is on, it
   reads the newest crawl, gathers boards for every pattern, drops ones discovery ever logged or
   Paul watches (`readKnownBoards`, read-only), and validates the rest freshest-pattern-first, at
   most `SEED_VALIDATIONS_PER_RUN` (200) a run.
2. Validation is one `listBoard` read through the board's own `source:<ats>` switch and breaker,
   with a pause of at least 1 s between reads of the same ATS. A board is kept only when at least
   one posting passes `titleFit` against Paul's preference titles and `placeCheck` isn't
   `mismatch`. Nothing read is saved.
3. Kept boards go through `discoverBoard`, so the database still decides: never one discovery
   logged, never more than the day's cap. Seeding uses `SEED_DAILY_CAP` (100); posting discovery
   keeps 10. They share one count per day, so a full seeding day leaves posting discovery capped.
4. Prints counts only: crawl id, URLs read, boards found, already known, validated, kept, added,
   capped, failed.

## Slice 3 behavior
1. `pollDue` reads Paul's own due boards first, then at most `FOUND_POLLS_PER_PASS` (20) due found
   boards. The rest stay due for the next pass. With hourly passes over thousands of found boards,
   each is read less often than tier 3 says; that is the low-priority lane.
2. A found board saves only postings that pass the same title and place checks; the rest are
   counted as `skipped` and never stored. Paul's own boards save everything, as today.

## Slice 4 behavior
1. `GET /settings/companies` adds `foundCount` and `discoveryOn` (the `source:discovery` switch).
2. Companies to watch says "Northstar is watching N companies it found." and offers "Stop finding
   new companies" (or "Start finding new companies"), which flips `source:discovery` through the
   existing kill-switch endpoint. Paused, neither seeding nor posting discovery adds a board;
   found boards already added keep being checked until Paul removes them.
3. Every string passes NS-328's rules.

## Acceptance criteria
- [ ] Slice 1: recorded-shape fixtures of collinfo and index answers (synthetic boards, no
      network) give the expected boards; bad lines, long URLs, non-ATS hosts and the EU Lever host
      give none; a 503 stops that host and reports to the breaker; a switched-off source makes no
      request.
- [ ] Slice 2: a board with no matching posting is not added; a known board is never validated;
      the cap holds across two runs on one day; switched off, nothing is read.
- [ ] Slice 3: Paul's boards are read before found ones; at most 20 found boards a pass; a found
      board stores only matching postings.
- [ ] Slice 4: the count and the switch show; pausing stops both kinds of discovery (test); words
      pass `plain-words.test.ts`.

## Failure modes
- Common Crawl slow, down or 503: that host's pages stop for the run, the breaker counts it, the
  run prints which hosts were skipped. Nothing else is affected.
- Garbage lines: skipped and counted, never parsed further.
- An ATS answering errors during validation: that board is skipped this run (not logged, so a later
  run can try again), its breaker counts it.
- Database down: the run stops with one line, nothing half-added (`discoverBoard` is one
  transaction).

## Observability
- Spans: `discover.crawl` (crawl id, host, pages, urls, boards, bad lines, outcome) and
  `discover.seed` (counts only). Never a board name or URL in a span.
- Events: each added board is NS-317's `source.discovered` (feed line unchanged).

## Out of scope
- Slug lists from other projects (optional per the issue; only with a license check, later).
- Running seeding on a schedule in the worker (Paul runs it; the worker's board poll then polls
  what it added).
- Any source but Common Crawl's index and the ATSs' own public APIs.

## Decisions made without Paul (ADR-0016)
- No migration: the pause is the `source:discovery` kill switch and Common Crawl's guard is
  `source:commoncrawl` with the `commoncrawl` breaker, all names the existing pattern accepts.
  (If #565's feature switches land first, the pause may move there.)
- Seeding and posting discovery share one daily count rather than adding a column.

## Open questions
- Common Crawl's terms: this session couldn't reach commoncrawl.org. Search summaries say the data
  may not be republished or resold and must be used lawfully; Northstar only reads the index for
  Paul's own use. Paul reads https://commoncrawl.org/terms-of-use before the first real run.
- The CDX parameters come from Common Crawl's announcement and the pywb CDX server docs, via
  search; the fixtures follow that documented shape, not a recorded answer.
