# NS-555: Profile footprint checklist (VIS-001, VIS-002)

Status: built
Requirements: VIS-001, VIS-002 (docs/requirements/07-profile-optimization.md)
Parent: #1421 (agent-filed under #1327 → #1257)
Rules that apply: ADR-0012 (append-only), ADR-0016 (autonomous lane), ADR-0018 and ADR-0058
(Daylight), `.claude/rules/db.md`, `.claude/rules/web.md`, `.claude/rules/api.md`, NS-484
(no job sources on screen)

## Why

Recruiters look for software engineers in many places. A candidate needs to know which profiles
matter, which ones they already have, and which ones are worth their time. A checklist in priority
order solves that, and it marks the profiles you set up once and then leave alone, so nobody feels
they must keep 20 profiles current. The profile grade (NS-554, agent 3) is a separate feature on
its own route.

## Behavior

- **The site list (domain).** `packages/domain/src/footprint.ts` lists `FOOTPRINT_SITES` in
  priority order (VIS-002, roughly by recruiter traffic for software roles). Each site has:
  - a key;
  - `setAndForget`: true when a profile there needs no upkeep after setup;
  - the hosts a link may point to (`anyHost` for your own website and link page).
- **The sites, in order:** LinkedIn, GitHub, your own website, Wellfound, Welcome to the Jungle
  (formerly Otta), Built In, Dice, Indeed, Work at a Startup, Glassdoor, Stack Overflow,
  Levels.fyi, Credly, a blog (dev.to, Hashnode or Medium), X or Bluesky, and a link page.
  - Kept up: LinkedIn, GitHub, your website, a blog, X or Bluesky.
  - Set up once and left alone: every other site.
- **The status (VIS-001).** Each site is `missing`, `exists` or `optimized`.
  - `exists` and `optimized` need a link. `missing` has none.
  - A link must be `https`, at most 500 characters, with no control characters.
  - Its host must be one of the site's hosts or a subdomain of one. Your own website and link
    page take any public host name.
  - `footprintLinkProblem` and `footprintRows` are pure code. `footprintRows` gives the rows in
    priority order, with every site you haven't touched counted as `missing`.
- **Storage (migration 0196).** A new table, `profile_footprint`:
  - append-only (`approval_reject_change` triggers);
  - one row per change, holding `candidate_id`, site, status and link;
  - the newest row per candidate and site is current;
  - CHECKs hold the site key list (kept equal to the domain's list by a test), the status list,
    the rule "a link exactly when not missing", https, length and no control characters.
- **Writing.** Only `footprint-write.ts` (`setFootprint`, `readFootprint`) writes it.
  - It checks with the domain first and refuses by code.
  - The same status and link stores nothing.
  - It writes `profile.footprint_set` (by `user`, payload `{ site, status }`, with fixed words for
    the reason). The link never goes in an event, span, log or error: it is the candidate's own
    profile address.
- **API:** `GET /profile/footprint` and `POST /profile/footprint`, both `auth: "session"`.
  - Every read and write is scoped to the candidate.
  - A refusal is a code (`invalid:link_host`), never the link.
- **Web:** a separate page, `/settings/footprint` ("Where recruiters can find you"), with its own
  components and words in `src/footprint.ts`. It does not share NS-554's grade route.
  - The rows come in priority order. Each shows the site's name, one line on why it matters, a
    status in words (never color alone), and a "Set up once" badge where it applies.
  - A link opens only through `safeHref` (new tab, `noopener noreferrer`).
  - A per-row form changes the status and link. It never uses `.primary`.
  - A summary line says "N of M set up". The first missing site that needs upkeep is named as
    the next step; a set-once site never is.
  - Account links to the page through `SETTINGS_GROUPS`.
- Northstar never fetches, checks or visits a link stored here. It is just a link the candidate
  saved.

## Acceptance criteria

- [ ] `footprintRows` lists every site once, in `FOOTPRINT_SITES` order, a site without a row
      `missing` (domain test).
- [ ] `footprintLinkProblem` refuses http, a wrong host, a look-alike host (`github.com.example`),
      control characters and over-long links; it takes a subdomain and any public host where
      allowed (domain tests).
- [ ] The migration's site CHECK equals `FOOTPRINT_SITE_KEYS` (db test reads the migration).
- [ ] `setFootprint` stores a row and an event without the link, stores nothing for the same
      value twice, refuses a bad link by code, and reads only the caller's candidate (db tests).
- [ ] Updates and deletes on `profile_footprint` are refused; app-role grants match
      (`app-role.test.ts`); `db:generate` reports no schema changes (snapshot coverage).
- [ ] The API refuses without a session (401), returns rows, maps refusals to codes (api tests).
- [ ] The page passes plain-words, readability, no-sources, phone and settings-index tests; its
      site list equals the domain's (parity test).

## Failure modes

- Database down: the API answers 503. The page shows `Unreadable` with Try again. A save shows
  `REACH_FAILED` or `TIMED_OUT_MESSAGE`, and nothing is lost.
- A link the server refuses: the row's form names the problem in words and keeps the input.
- An unknown site from the API is left off, never shown raw. An unknown status fails the read
  (`Unreadable`); the API's own output schema never sends one.

## Observability

- `profile.footprint_set` event and a `profile.footprint_set` span. Each carries the site key and
  status, never the link.
- A feed line comes from the event's fixed-word reason.

## Out of scope (follow-ups to file)

- VIS-003: a one-click profile kit per site.
- VIS-004: `sameAs` JSON-LD for the personal site.
- VIS-005: the periodic "search yourself" check.
- Ranking per target role. This ticket uses one software-engineering order.

## Decisions made without Paul (unclear spec)

1. **Two sites are left off: the discussion board's profile and its parent's name.**
   - Why: `SOURCE_DENYLIST` (NS-484) forbids naming "Hacker News" and "Y Combinator" on screen.
   - What stays: Work at a Startup, under that name only.
   - Also skipped:
     - the "Hired-style marketplace" entry, since Hired has closed;
     - the "Anthropic/Skilljar credential" entry; Credly covers badges;
     - the "Google Knowledge Panel" entry, which belongs to VIS-004.
2. **One priority order, not one per target role.** Northstar's target roles are software
   engineering, and the requirement lists those sites. Ranking per role is a follow-up.
3. **A new table, not events.** A link is the candidate's personal data, and events never carry
   personal text. The migration waited for the lane (agent 1 held 0195 for NS-552); it is
   0196.
4. **One pull request, over ~300 lines.** The domain, API and page were built first, while the
   migration waited; the table, its writer and the API's wiring land with the migration in the
   same PR, so no half of the checklist ships without storage.

## Open questions

- The order is a judgment of recruiter traffic, not measured data. It lives in one list, so it is
  easy to change.
