# NS-324: Build your profile in the app

Status: draft
Issue: #570 (Parent: #493, Paul's beta launch). Words held to #574's standard.
Requirements: GRW-001…004 (growth tracks, settings, weekly plan), ANS-007/008 (voice), CPG-001…
(stories), DX-009 (thesis), DX-010 (independent work), DX-011 (employment facts).
Rules that apply: AGENTS.md, `.claude/rules/db.md` (growth, voice, story, thesis, facts tables are
written only through their write paths), ADR-0004 (no fabrication), ADR-0018 (session only).

## Why

Profile building works only from the terminal (`profile interview`, `profile growth …`,
`profile voice`, `profile work|thesis|facts set`), so someone who has never used one can't do it.
Move each into the app with **the same checks as the command**, and **no new model routes**.

## Slices (one PR each)

1. **Growth tracks** (this PR, issue item 2).
2. Independent work, positioning thesis and employment facts (item 4): forms over
   `parseIndependentWork`, `checkThesis` and the facts parser.
3. Voice samples (item 3): paste 5–10, see the guide, keep or drop each phrase.
4. Story interview (item 1): the fixed STAR script, answers saved as you go, the drafted story
   with its quotes, Approve and Edit (the existing `story-draft` route through the API's gateway).

## Slice 1: growth tracks

### Behavior

**API** (`apps/api/src/growth-tracks.ts`, session only, wired in `bin.ts`):

- `GET /growth/tracks`: the current tracks in order, each with its key, name, kind, status,
  priority, target day, days before it counts as untouched, next step (title and minutes), goal,
  "done when" and milestones (title, done day), plus the planner's settings (stored or default).
  Nothing about touches or check-ins.
- `POST /growth/tracks` `{ tracks }` (at most 50, each field held to the file's own limits, a
  1 MiB body so the largest list the file allows still saves): saves the whole list as the next version.
  - A track with no key is new. Its key comes from its name (`newTrackKey`: lowercase words
    joined by dashes, made unique with `-2`, `-3`…). A track that keeps its key keeps its
    check-ins.
  - Leaving a track out removes it. Its past time still shows in last week's review (stand-ins,
    NS-214).
  - **The command's own checks:** any text holding `|`, a line break or a control character is
    refused (`400 invalid`, naming the track by its place). The list is then written in the
    file's own format (`formatGrowthTracks`, `packages/profile`) and read back by
    `parseGrowthTracks`. A problem there is `400 invalid` with the track's place. Only what the
    parser accepts is stored, through `setGrowthTracks`.
  - Answers `set` or `unchanged` and the track count.
- `POST /growth/settings` `{ weeklyMinutes, wipLimit, blockMinutes, maintenanceMinutes,
  minFocusSessions }`: checked by `parsePlanSettings` (a refusal is `400 invalid:<fields>`), then
  `setGrowthSettings`.
- `POST /growth/plan`: plans this week the way `profile growth plan` does (`planWeek` over the
  current tracks and settings, `saveWeekPlan`). A week already planned stays as it was
  (`already`). No tracks is `409 no_tracks`.
- Track text is Paul's own: it never goes into a span, event or error (the write paths' rules).

**Web** (`/grow/tracks`, "Your skills and projects", in the Grow section):

- Each track as a card of plain fields: name, what it is (project, course, certification,
  skill), whether you're working on it now, how much it matters (1–5), a target day, the next
  step and its minutes, the goal, "you're done when", and milestones with a done day each. "Add
  a skill or project" and "Remove" on each.
- One "Save" for the list. The answer is in words: "Saved." / "Nothing changed." / which card to
  check.
- "How much time you have": the five planner settings in words (hours a week, skills in focus at
  once, a focus session's minutes, a short session's minutes, focus sessions a week), with Save.
- On `/grow`: a "Plan my week" button, always there once you have skills ("Planned your week." /
  "This week is already planned.")
  and a link to "Change your skills and projects". The empty Grow page points there instead of
  to a command.
- Body text 18px or more, tap targets 48px, at 390 and 1280 wide with nothing scrolling sideways.

### Acceptance criteria

- [ ] `formatGrowthTracks` then `parseGrowthTracks` gives back the same tracks (tests).
- [ ] `POST /growth/tracks` refuses what the command's parser refuses, refuses `|` and line breaks
      without storing anything, keeps keys, makes unique keys for new tracks, and never echoes
      track text in an error (tests over a real http server with fake ports).
- [ ] `POST /growth/settings` refuses out-of-range values by field name only; `POST /growth/plan`
      plans once a week (tests).
- [ ] The web words pass `plain-words.test.ts` and the readability check; screenshots at 390 and
      1280.
- [ ] `/verify` green for `packages/profile`, `apps/api`, `apps/web`.

### Failure modes

- The database can't be read or written: `503 unavailable`, and the page says it couldn't save,
  with Try again.
- A stale page saves over a newer list: the newest save wins as a new version. Every version is
  kept, append-only, and nothing is lost.

### Observability

The write paths' own spans and events (`growth.tracks_set`, `growth.planned`, versions and counts
only); `api.request` per call.

### Out of scope

Logging time and the weekly review (already on Grow), calendar blocks, the other three slices.

## Decisions made without Paul (ADR-0016)

- **Over ~300 lines.** About 1,700 lines with tests and docs: the API, the page and their tests
  belong together (the page can't be checked without the endpoints). Splitting the plan button and
  settings out would have saved about 300 lines and added a PR for no gain in review.
- **A new read in `packages/db`, no schema change.** `readGrowthKeysEverUsed` reads keys across
  versions, touches and check-ins, read-only.

- **Validation through the file format.** Building a second validator would drift from the
  command's. Writing the list in the file format and reading it back with `parseGrowthTracks`
  makes them the same check; refusing `|` and line breaks first means the round trip can't
  reinterpret Paul's words as options.
- **Keys made from names.** The file's key is a terminal idea. The page never shows it; new
  tracks get one from their name. A new track's key is unlike any key used before (any version, touch or check-in,
  `readGrowthKeysEverUsed`), so a removed track's time never comes back under a new one.
