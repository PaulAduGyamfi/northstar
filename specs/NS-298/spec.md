# NS-298: Set Northstar up in the app, not the terminal

Status: in progress (slice 1 merged; slice 2)
Requirements: APPLY-001 (contact details), MAT-001/MAT-003 (search preferences), SRC-012/SRC-013
(watched boards), ANS-001 (factual answers), UX-020 (plain words), #493 (beta direction)
Rules that apply: ADR-0002 (every change is Paul's, behind his session), ADR-0018 (session sign-in),
`.claude/rules/web.md`, `.claude/rules/api.md`, AGENTS.md (no new storage, the same validation as
the CLI)

## Why
The beta is for a nontechnical person ("made for a nontechnical person, so no jargon … and no
clutter"). Today every setup step is a terminal command: `profile contact set`, `jobs prefs set`,
`jobs watch add`, `profile settings set`. Someone who has never opened a terminal can't set
Northstar up, and the setup checklist on Today (#506, #498) needs pages to send them to.

## Behavior
Four Settings pages, each a new file under `apps/web/app/settings/`, linked from Today until
#494's "More" menu lands. Each page reads and writes through a session-only API endpoint. Each
endpoint calls the existing write path with the same checks the CLI uses, so the page can't store
anything the CLI would refuse. No new storage and no new events: each write path already records
its own feed line. A refused value says in words what to fix, never a code.

1. **Your contact details** (`/settings/contact`, `GET` / `POST /settings/contact`): first and last
   name, email and an optional phone, through `setContact` and the `ContactDetails` schema. A
   refusal names the fields to fix.
2. **What jobs you want** (`/settings/jobs`, slice 2): job titles, seniority, places, remote or not,
   the lowest and target pay, and deal-breakers, saved through the search-preference write path.
   Saving re-scores jobs, as `jobs prefs set` does.
3. **Companies to watch** (`/settings/companies`, slice 3): paste a careers page link. It uses the
   same `detectAts` and board rules as `jobs watch add`. Each watched company is listed in plain
   words ("Checked every 10 minutes", "Paused: couldn't reach it") with Remove and Try again.
4. **Answers for application forms** (`/settings/answers`, slice 4): work authorization per
   country, years per skill and the other factual settings, in everyday words. Never defaulted.

## Acceptance criteria (slice 1)
- [ ] `GET /settings/contact` answers the current details (or none). `POST /settings/contact`
      stores them through `setContact`. Both answer 401 without a session.
- [ ] A refused value is `400 invalid:<fields>` (for example `invalid:email,phone`), naming the
      fields only, never a value.
- [ ] `/settings/contact` shows the form in plain words, says what to fix for each refused field,
      and is linked from Today.
- [ ] API and web tests cover each case; the copy passes #494's banned-word test once it lands.

## Acceptance criteria (slice 2)
- [x] `GET` / `POST /settings/jobs` (session only): each field checked by `applyPreference`, the
      check `jobs prefs set` uses; every refused field named (`400 invalid:<fields>`); a saved
      change re-scores every open job and records it, and answers how many; an unchanged one
      re-scores nothing; a failed re-score still answers saved. The score thresholds stay as they
      are. A line holding a comma, or only "-", refuses its field rather than becoming two
      choices or clearing the list (tests).
- [x] `/settings/jobs` in plain words: lists one per line, the ways of working as boxes, pay with
      the separators people type dropped, and what to fix for each refused field (tests).
- [x] Listed on Settings (NS-292's `/settings`). "Your resume" is added there by #510.

## Failure modes
- API down: the page says Northstar isn't answering and shows no form.
- Database error: `503 unavailable`, and the page says "Not saved. Try again in a moment."
- A refused value: the fields to fix, in words. Nothing is stored.
- A slow re-score after saving your jobs: the browser's 15 s limit may say "may have gone
  through"; the save stands and the next scoring pass catches up. A re-score that fails puts its
  error's class name (never its message) on the `api.request` span.

## Observability
Nothing new: `setContact` already writes `profile.contact_set` (fixed words, a phone flag only) and
its span. The API's `api.request` span covers each call. Contact details never go into a log,
span or error.

## Out of scope
Uploading a resume (it needs file storage and the import model; its own issue). Anything sent
outside Northstar. The "More" menu itself (#494).

## Open questions
- #494's banned-word test isn't on `main` yet. The copy follows its spirit now and will be run
  against it once it lands.
