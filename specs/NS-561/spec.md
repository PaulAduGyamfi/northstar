# NS-561: A "search yourself" reminder on the footprint page (VIS-005)

Status: built
Requirements: VIS-005 (docs/requirements/07-profile-optimization.md)
Parent: #1421 (NS-555) → #1327 → #1257
Rules that apply: ADR-0003 (no evasion, no background crawling), ADR-0077 (nothing loads LinkedIn
in the background), ADR-0016, ADR-0058, UX-045 (no guilt copy), `.claude/rules/web.md`,
`.claude/rules/db.md`, NS-484 (no job sources on screen)

## Why

VIS-005 asks the candidate to see what a recruiter sees when they search the candidate's name
and target role. The requirement names Google and LinkedIn search.

## Premise check

Northstar never runs a web search, never loads a results page, and never loads LinkedIn by itself
(ADR-0003, ADR-0077). So it can't run the check, only remind the candidate and open the
search for them. The search opens only from the candidate's own click, in their own browser, in a
new tab: an ordinary link, just like the job posting links the app already shows. Nothing is
fetched, read or stored from the results.

## Behavior

- **Where:** a "Search yourself" card on `/settings/footprint`.
- **Search links:** built in the web app by `searchLinks` (`apps/web/src/self-search.ts`, plain
  code) from the contact name and the first saved target job title, as
  `"First Last" Title`:
  - Google: `https://www.google.com/search?q=…`
  - LinkedIn people search: `https://www.linkedin.com/search/results/people/?keywords=…`

  The query is URL-encoded. With no saved name there are no links: the card asks for the name
  first, on "Contact details". With no title, the search uses the name alone.
- **"I looked":** records that the candidate checked. It is one `profile.self_search_checked`
  event by `user` on `candidate:<id>`, with an empty payload and fixed words for the reason. No
  table and no migration (`self-search-write.ts`: `recordSelfSearch`, `readLastSelfSearch`). What
  the candidate found is never stored.
- **Reminder:**
  - The API's `GET /profile/self-search` gives `lastCheckedAt` (or null) and `due`. `due` is true
    with no check, or when the last one was over `SELF_SEARCH_EVERY_DAYS` (30) ago, by the
    server's clock.
  - The card says when the candidate last looked, in words (`calendarDay`).
  - When it is time again, the card says so plainly, with no guilt copy.
- **API:** `GET /profile/self-search` and `POST /profile/self-search`, both session only and
  candidate-scoped.
- **Buttons:** none is `.primary`. The links open in a new tab with `rel="noopener noreferrer"`.

## Acceptance criteria

- [x] `searchLinks` builds both https links with the encoded `"name" title` query; with no name
      it gives none; with no title it uses the name alone (web tests).
- [x] `recordSelfSearch` writes one event per press with no payload text; `readLastSelfSearch`
      gives the newest by the candidate's own `user` events only (db tests).
- [x] The API refuses without a session (401), reports `due` with no check and after 30 days,
      not before, and records a press (api tests).
- [x] The page passes the plain-words, readability, no-sources, phone, page-actions and nav tests.

## Failure modes

- The reminder read fails: the card still offers the search links and leaves out the
  last-checked line.
- A press fails: the card says so (`REACH_FAILED` or `TIMED_OUT_MESSAGE`).
- Contact details can't be read: the card says the name can't be read right now (`Unreadable`),
  never "add your name". Preferences can't be read: the search uses the name alone.

## Observability

The `profile.self_search_checked` event and its span carry no personal text.

## Out of scope

- Running or reading any search.
- Storing what the candidate found.
- Push reminders.

## Decisions made without Paul

1. **Reminder, not a check.** The requirement says "what Google / LinkedIn search shows". The
   no-evasion rules mean Northstar can only open the search for the candidate.
2. **No table.** The last check is an event, as with other single facts (NS-479's plain-email
   choice).
3. **Over ~300 lines.** About 650 lines with tests and this spec, about 320 without them. One PR,
   so the reminder ships with its storage and its API.
