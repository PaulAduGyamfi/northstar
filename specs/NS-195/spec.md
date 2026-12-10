# NS-195: Turn thesis drafting on, in the command and the app

Issue: #166 (Parent: #95), step 3. Requirements: DX-009. ADRs: ADR-0004 (no fabrication),
ADR-0013 (fixtures), ADR-0016 item 8, ADR-0021 (spend cap).

## Problem

The `positioning-thesis` route has had real recordings and a real baseline since NS-266. But
`draftTheses` is still called with `enabled: false`, so `profile thesis draft` says drafting is
off. The app's "Your one-line summary" page (NS-324 slice 2c) can't draft at all. Paul writes
every sentence from scratch.

## Decision

Paul, relayed by the orchestrator on 2026-12-10: "Turn them all on by default", and "No more
waiting for me I approve all bash commands and anything that needs approval". So drafting is on.

## What to build (no migration)

1. `packages/profile` `bin.ts`: `profile thesis draft` calls `draftTheses` with `enabled: true`.
2. API `POST /profile/thesis/draft` (session only, `apps/api/src/thesis.ts`). It runs only when
   Paul presses the button: never on page load, never in the background.
   - It reads the current resume (`readThesisProfile`) and calls `draftTheses` with
     `enabled: true` through the API's gateway. So the call sits behind the
     `agent:positioning-thesis` switch, the `anthropic` breaker and the spend cap.
   - It answers only the drafts that pass `thesisProblems`, the same check a save runs. Each
     draft comes with its cited lines (ids of the current import only) and a count of the drafts
     it dropped.
   - `none` means there are no resume lines, so no call is made.
   - `failed` means the model refused, its answer was cut off, or its answer was malformed.
   - `503 paused` means the switch, breaker or cap held the call back. `503 unavailable` covers
     anything else, with only the error's class on the span.
   - One draft at a time: a second press while one runs gets `409 busy`.
   - Drafts are never saved and never go in an event, span or error.
3. Web: "Draft it for me" on the page. It lists each draft with "Use this one", which puts the
   sentence in the box and ticks its lines. Paul still saves it himself, through the same checked
   save. The answer is worded in `src/thesis-settings.ts` (`draftWords`).

## Rules that apply

- The check proves "backed by the cited resume lines", not "true". The page says to read each
  draft before saving.
- A draft is untrusted model output. It is shown as text only and never saved without Paul.

## Done when

`profile thesis draft` drafts. The page drafts on Paul's press and fills the form from a chosen
draft. Tests cover the API answers (drafted, none, failed, paused, busy) and the words.
`checks` is green.
