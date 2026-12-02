# NS-317: Find jobs everywhere: automatic company discovery

Status: slice 1 merged (#575); slice 2 and D in progress
Issue: #561. Its title says NS-316, which collided with #560; this ticket is NS-317. (Parent: #493)
Requirements: SRC-003 (watchlist), SRC-012…016 (freshness), RES-002/003 (fail small); ADR-0003
(no LinkedIn, Indeed or Glassdoor, nothing whose terms forbid automation), ADR-0015 (board polling)
Rules that apply: `.claude/rules/gateways.md`, `.claude/rules/db.md`, AGENTS.md

## Why
Paul's ask: Northstar should find jobs well beyond the companies he types in. Every saved posting
already tells us about other companies' job boards: an HN comment's apply link, a feed item's
link, a description that names "jobs.lever.co/acme", a page saved with the extension. Today those
links are thrown away.

## Slices
1. **Discovery from postings** (this slice).
2. Companies to watch marks discovered boards ("Northstar added this one…"), still removable, with a line
   saying how discovery works.
3. Seed from good matches: companies behind well-scored jobs with no board yet are looked up on
   the ATSs' public APIs by name.
4. Company careers pages: board links on the careers page of a domain Paul entered, read the way
   `readCompanySite` reads.
- D. `docs/job-data-apis.md`: job-data APIs whose terms allow this use, and Jobright.

## Slice 1 behavior
1. **`boardsIn` (plain code, `packages/sources/src/boards/discover.ts`).**
   - It takes the posting's own URL, its apply link and its description, all untrusted text.
   - It finds https links with one linear pattern: at most 100,000 characters read, at most 200
     links, trailing punctuation dropped.
   - It turns each into a whole board: a board link through `detectBoard`, and a posting link
     through `detectAts`, then its board's URL through `detectBoard`.
   - Kept: Greenhouse, Lever (not its EU host, which board polling can't read), Ashby,
     SmartRecruiters, Workable, Workday. Never the HN thread or a feed. At most 10 boards a
     posting, each once.
   - No request is made and no model is called.
2. **`discoverBoard` (`packages/db`, `watch-write.ts`)** records one board in one transaction,
   under the candidate's row lock:
   - **Known** when the board was ever discovered before (in the append-only `board_discovery`
     log), so a board Paul removed is never re-added.
   - **Already watched** when Paul watches it: the log gets a row, so removing it later is
     respected too.
   - **Capped** when today's added count (UTC, the database clock) has reached the daily cap.
     Nothing is stored, so a later posting may add it another day.
   - **Added** otherwise: a new watch at tier 3 with origin `northstar`, a log row and a
     `source.discovered` event (the ATS only). Its feed line reads "Northstar found a Lever board
     in a job posting and started checking it every hour" (it says where the board came from).
3. **The hook (`ingest.ts`).** After a posting is created or merged, an optional `discover` port
   gets `boardsIn`'s boards. The port is wired in the `jobs` CLI (add, poll, run), the API
   (extension captures) and the worker's board poll. A discover failure never fails the save: it
   is caught, and the posting is counted on its `job.ingest` span. The daily cap is
   `DISCOVERY_DAILY_CAP` = 10.
4. **Schema (migration 0119).**
   - `company_watch.origin`: `paul` (the default, for every existing row) or `northstar`, by a
     CHECK.
   - New append-only `board_discovery`: candidate, ATS, board, discovered time, and whether it
     added a watch. Unique per candidate and board. Its trigger is named `*_reject_change`, and
     the migration ends with `northstar_grant_app_role()`.

## Acceptance criteria
- [ ] `boardsIn` tests: board links, posting links, both hosts' spellings, EU Lever skipped, HN
      and feeds skipped, punctuation, duplicates, the caps, and text that only looks like a link.
- [ ] `discoverBoard` tests: added, known (also after Paul removed it), already watched, capped;
      the same board twice adds one; the event and its feed line.
- [ ] Ingest test: a saved posting with an apply link to another board calls `discover`, and a
      throwing `discover` still saves the posting.
- [ ] `app-role.test.ts` passes for the new table.

## Slice 2 and D behavior
1. The API's `GET /settings/companies` gives each board `foundByNorthstar`: a yes/no from the
   stored origin, never the posting or link that named it.
2. Companies to watch shows "Northstar added this one. A saved job had a link to it. Remove it if
   you don't want it." under each such board (`foundLine`), and one line about discovery above the
   add form (`DISCOVERY_NOTE`). Remove works as for Paul's own boards.
3. The words make no promise the code doesn't keep: a board is never re-added once discovery has
   logged it, which covers every board discovery added. A board Paul added and removed before any
   posting named it can still be added later, so the page doesn't promise otherwise.
4. `docs/job-data-apis.md` compares job-data APIs for finding jobs at companies Paul hasn't
   named, each fact with its source and date, and says what couldn't be verified. Jobright: no
   API or partner program found, never scraped, no links to scrapers. Nothing is signed up for or
   wired.

## Slice 2 and D acceptance criteria
- [ ] `foundByNorthstar` is true for a discovered board and false for Paul's (API test).
- [ ] `foundLine` gives the line for a discovered board and null for Paul's (web test).
- [ ] Both strings pass NS-328's readability rules (`plain-words.test.ts`).
- [ ] The doc cites a source for every fact or lists it under "Couldn't verify".

## Decisions made without Paul (ADR-0016)
- A schema change (migration 0119, above).
- Discovery is on with a daily cap of 10 and no switch of its own. Each discovered board is still
  read only under its ATS's own `source:<ats>` switch and breaker, at tier 3 (hourly), and Paul
  removes any in Companies to watch.
