# NS-130 slice 14: Make a "What to build next" suggestion a growth track (DNA-006)

Status: draft (autonomous lane, ADR-0016; slice assigned by the orchestrator on 2026-12-09)
Requirements: DNA-006 (`docs/requirements/07-profile-optimization.md`), GRW-001
Rules that apply: ADR-0004, ADR-0016, `.claude/rules/web.md`, `.claude/rules/tests.md`

## Why
DNA-006: "Dimensions or directions held back by weak proof suggest a proof-of-work track." Since
slice 9 the Career DNA page lists them under "What to build next", but Paul has to retype each one
on "Your skills and projects". One click should make it a track, and only his click.

## Behavior
- **The API:** `POST /growth/tracks/add` (session only, `apps/api/src/growth-tracks.ts`), input
  `{ name, type }` (`name` 1–120 characters, `type` one of `TRACK_TYPES`).
  - It reads the current tracks and the keys ever used. A track whose name is the same (case and
    spacing aside) answers `already` and stores nothing.
  - Otherwise it adds one track at the end: `backlogged`, priority 3, no target, the file's own
    defaults, a new key from its name (`newTrackKey`, never a key used before). The whole list is
    then checked by `checkTracks` (the tracks file's own parser) and stored by the same
    `setTracks` port `POST /growth/tracks` uses. A refused list is `400 invalid_track`.
  - At 50 tracks it is `400 too_many` (the file's limit). A read or store that fails is `503`.
  - It answers `added` or `already` only, never the name.
- **The page:** each "What to build next" row gets a "Make it a growth track" button
  (`app/career-dna/make-track.tsx`, never `.primary`). `trackFromGap` (`src/career-directions.ts`)
  names the track with the row's own words ("Build proof for Kubernetes"): `project` for a
  strength, `skill` for something jobs ask for. A name over 120 characters gets no button (never
  cut). The answer is worded by `addTrackWords`, with a link to "Your skills and projects".
- **Afterwards:** `evidenceGaps` already leaves out a gap a planned track names, so the
  suggestion leaves the list on the next visit.
- **Nothing else:** no migration, no new table or event: storing goes through the existing tracks
  write path, which records its own version.

## Acceptance criteria
- [x] The API adds one backlogged track with a fresh key, keeps the others as they were, and stores
      nothing for a name already there (tests).
- [x] A name the tracks file would refuse, and a 51st track, store nothing (tests).
- [x] `trackFromGap` names each kind and gives no track for a name over 120 characters (tests).
- [x] `addTrackWords` words every answer, and the words pass plain words and readability (tests).
- [x] No sideways scroll at 320 and 390; before and after screenshots of the section.
- [x] `turbo run lint typecheck test build` passes for api and web.

## Failure modes
- The tracks can't be read or stored: `503`, and the page says it couldn't save, nothing lost.
- Two saves at once: the second reads the list after the first only if the first finished. A
  track added on another page meanwhile can be dropped by the slower save, as with two tabs of
  "Your skills and projects". One person's app: accepted.

- A done or paused track with the same name: the API answers `already` and adds nothing, so the
  suggestion stays (only active and planned tracks cover one) and the answer links to "Your skills
  and projects", where Paul can start that track again. Two tracks with one name would confuse
  the plan.

## Observability
The endpoint's `api.request` span; an error's class only (`growth.error`), never the name.

## Out of scope
- GRW-009's proof-of-work drafts (a next step, goal or milestones written for Paul).
- DNA-005's Profile Grade handoff and the share card (need Paul).
