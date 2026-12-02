# NS-330: Find thousands of company job boards automatically

Status: slice 1 in review (#594); slices 2 and 3 in progress (one PR, so seeding never runs
without the polite poll)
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
`packages/sources/src/boards/common-crawl.ts`, plain code, no storage:
1. `termsFor` declares `index.commoncrawl.org` an `official-api` source (`commoncrawl`): Common
   Crawl's own public index server. Every request is checked against it first. Paul reads the
   full terms before the first real run (see Open questions).
2. `newestCrawl` reads `https://index.commoncrawl.org/collinfo.json` and takes the first entry's
   id, which must match `CC-MAIN-YYYY-NN`. Anything else is `CrawlIndexUnavailable`. A switched-off
   source or a held-back breaker is `CrawlPaused`, and nothing is asked.
3. `crawlBoards(deps, crawl, pattern, now)` asks `<crawl>-index` for one pattern from the fixed
   `CRAWL_PATTERNS`: `boards.greenhouse.io/*`, `job-boards.greenhouse.io/*`, `jobs.lever.co/*`,
   `jobs.ashbyhq.com/*`, `apply.workable.com/*`, `jobs.smartrecruiters.com/*`, and
   `myworkdayjobs.com` with `matchType=domain` (each Workday tenant has its own host).
   - It always sends `output=json` and `pageSize=1`, so one page is one index block and stays well
     under `safeFetch`'s 2 MB.
   - It asks `showNumPages` first.
   - It then reads at most `MAX_CRAWL_PAGES` (3) pages, with `fl=url` and `filter=status:200`.
   - `pagesToRead` starts at a page that moves with the UTC day, so runs on later days cover the
     rest of the index.
4. `boardsInIndex` reads at most 20,000 lines a page. Each line must be JSON with a string `url` of
   at most 2,000 characters; any other line is counted and read no further.
   - The URL is only a name. `http://` is read as `https://`.
   - Each URL becomes a board through NS-317's `boardOf`, so only `DISCOVERABLE` kinds are kept
     (not Lever's EU host), each once across pages and patterns.
   - No crawled URL is ever fetched.
5. Every request goes through `safeFetch`, behind the `source:commoncrawl` kill switch and breaker.
   - Only no answer, 429 and 5xx count against the breaker; a 404 or 400 is the server answering.
     A 404 is the index's "no captures": an empty page, not a failure.
   - A failed or held-back request stops that pattern for the run, and the boards found before it
     are kept.
   - A guard check that throws holds the request back.
   - An answer that ends on another host (a redirect) is never parsed and doesn't count against
     the breaker; neither does our own refusal (too big, a private address). A page count over a
     million is refused.
   - Nothing about Paul is sent: the query is the fixed pattern only.
6. `crawlAll` runs every pattern on the newest crawl. Each pattern gets one `discover.crawl` span:
   the crawl id, pattern, counts and outcome, never a board name or crawled URL.

## Slice 2 behavior
1. `jobs discover` (Paul runs it on his machine) runs only while the setting `DISCOVERY_SEED=on`
   (default off; Paul read Common Crawl's terms and found them fine, #593). Off, the command says
   so and asks nothing. While the `source:discovery` switch is on and Paul has set job titles, it
   reads the newest crawl, gathers boards for every pattern, drops ones discovery ever logged or
   Paul watches (`readKnownBoards`, read-only), and checks the rest in pattern order, at most
   `SEED_CHECKS_PER_RUN` (200) a run. A board whose ATS is switched off or held back by its
   breaker is skipped, not counted, and checked by a later run.
2. Validation is one `listBoard` read through the board's own `source:<ats>` switch and breaker,
   with a pause of at least 1 s between reads of the same ATS. A board is kept only when at least
   one posting passes `titleFit` against Paul's preference titles and `placeCheck` isn't
   `mismatch`. Nothing read is saved.
3. Kept boards go through `discoverBoard`, so the database still decides: never one discovery
   logged, never more than the day's cap. Seeding uses `SEED_DAILY_CAP` (100); posting discovery
   keeps 10. They share one count per day, so a full seeding day leaves posting discovery capped.
4. It stops checking once the day's cap is reached (`capped`) and says how many are left.
5. Pages are chosen by the UTC day and unmatched boards aren't stored, so a second run the same day
   checks the same boards: the command says "Run it again tomorrow for more".
6. Prints counts only: the crawl id, boards found, already known, checked, kept, added, failed,
   left and patterns that stopped early. One `discover.seed` span with the same counts.

## Slice 3 behavior
1. `pollDue` reads Paul's own due boards first, then at most `FOUND_POLLS_PER_PASS` (5) due found
   boards. The rest stay due for the next pass. A pass runs every minute (`jobs run` and the
   worker's board poll), so found boards make at most 300 reads an hour, however many there are;
   with thousands found, each is read less often than tier 3 says. That is the low-priority lane.
2. A found board saves only postings that pass the same title and place checks (`matchesPaul`);
   the rest are never stored. With no preferences yet, a found board saves nothing. Paul's own
   boards save everything, as today.
3. Found boards and seeding's checks have their own breaker per ATS, `source:<ats>:found`, under
   the same `source:<ats>` kill switch: nothing a found board does can pause Paul's own boards.
   A found board that is gone (404), answers in a shape we don't know, or that we refuse (its host
   no longer resolves) backs off and is quarantined like any board, but counts as answered
   (`atsAnswered`). Paul's own boards keep their breaker and count every failure, as today. The
   Status page names the new breaker "New jobs from companies Northstar found on <site>".

## Slice 4 behavior
1. `GET /settings/companies` adds `foundCount` and `discoveryOn` (the `source:discovery` switch).
2. Companies to watch says "Northstar is watching N companies it found." and offers "Stop finding
   new companies" (or "Start finding new companies"), which flips `source:discovery` through the
   existing kill-switch endpoint. Paused, neither seeding nor posting discovery adds a board;
   found boards already added keep being checked until Paul removes them.
3. Every string passes NS-328's rules.

## Acceptance criteria
- [x] Slice 1: documented-shape fixtures of collinfo and index answers (synthetic boards, no
      network) give the expected boards; bad lines, long URLs, non-ATS hosts and the EU Lever host
      give none; a 503 stops that host and reports to the breaker; a switched-off source makes no
      request.
- [x] Slice 2: a board with no matching posting is not added; a known board is never validated;
      the cap holds across two runs on one day; switched off, nothing is read.
- [x] Slice 3: Paul's boards are read before found ones; at most 5 found boards a pass; a found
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
- Spans: `discover.crawl` (crawl id, pattern, pages, urls, boards, bad lines, outcome, and a flag
  when a breaker report failed) and
  `discover.seed` (counts only). Never a board name or URL in a span.
- Events: each added board is NS-317's `source.discovered` (feed line unchanged).

## Out of scope
- Slug lists from other projects (optional per the issue; only with a license check, later).
- Running seeding on a schedule in the worker (Paul runs it; the worker's board poll then polls
  what it added).
- Any source but Common Crawl's index and the ATSs' own public APIs.

## Decisions made without Paul (ADR-0016)
- No migration: the pause is the `source:discovery` kill switch and Common Crawl's guard is the
  `source:commoncrawl` switch and breaker, all names the existing pattern accepts.
  (If #565's feature switches land first, the pause may move there.)
- Seeding and posting discovery share one daily count rather than adding a column.
- A crawled board's feed line says where it came from: `source.discovered` carries `via: "crawl"`,
  and its template reads "…in a public web index…" (the reviewer found "in a job posting" untrue).
- Slices 2 and 3 ship in one PR: seeding without slice 3's limit would grow hourly reads without
  bound (security review).

## Open questions
- Common Crawl's terms: settled. Paul read https://commoncrawl.org/terms-of-use and found them fine
  for a personal job-search tool (#593, 2026-12-02).
- The CDX parameters come from Common Crawl's announcement and the pywb CDX server docs, via
  search; the fixtures follow that documented shape, not a recorded answer.
