# NS-337: Show live progress while Northstar works on an application

Status: approved (autonomous lane, ADR-0016; issue #658, parent #493)
Requirements: OBS-002 (the feed and live progress), UX-020 (one status vocabulary) · ADR-0009, ADR-0038
Rules that apply: `.claude/rules/web.md` (plain words, readability, phone width, motion only in the
reduced-motion block, tokens only), `.claude/rules/tests.md`.

## Why
Paul, testing the beta (2026-12-03): "When Northstar is working on an application there has to be
more than just still words that let the user feel and know that work is actively being done. Right
now it's on tailoring resume, but can I get some type of realtime progress indicator, something
loading, spinning, or an estimated percentage."

NS-318 gives each application a step (`progress`) and Today's "Working on now" asks again every
5 seconds, but every step reads as still text.

## Behavior
**Slice 1 (web only): motion and an honest percentage.**
- `progressPercent(progress)` (`apps/web/src/progress.ts`): the share of the journey reached, from
  the step's place in it (found 0, matched 17, tailoring 33, filling 50, waiting 67, sending 83,
  sent 100; a step off the journey counts where `journeySteps` puts it; interviewing and offer are
  100). Null for a closed application or an unknown step. It never moves inside a step: the bar
  stays at the step's share until the next step lands.
- `ProgressBar` (`app/progress-bar.tsx`): a `role="progressbar"` with `aria-valuenow` and the words
  "About N% of the way" beside it (never color alone). While the step is one Northstar is working
  on (tailoring, filling, sending: `isWorking`) it shows a small spinner and "Working…", and the
  bar's filled part shimmers. A stop for Paul (needs you, your hands) or waiting for his OK shows
  no spinner: nothing is moving.
- Where it shows: each item of Today's "Working on now" (it already asks again every 5 s), each
  card on My applications whose step is a working one, and the application's page beside its
  journey, where the current step pulses while working. Today's card already asks again every
  5 seconds; the application's page asks for itself again every 5 seconds only while working
  (`RefreshWhileWorking`, never while the tab is hidden), so its bar moves on without a reload.
  Checks continue for the entire working step, including runs longer than 30 minutes.
  The page and drawer pause while hidden and check once on return. The drawer waits for
  each response before scheduling another read and stops at an answer form or sign-out.
- Motion only inside the one `@media (prefers-reduced-motion: no-preference)` block: with reduced
  motion the same bar, percentage and words show, still.
- Plain words and the readability test; tokens only; nothing scrolls sideways at 390 or 320 wide.

**Slice 2 (API and db read): "about N minutes left".**
- The API sends when the current step began (from the stored event that started it) and, for a
  working step, its usual length: the median of that step's length over the candidate's last
  finished runs (at least 3), else a fixed default per step. The page says "About N minutes left"
  only while that time hasn't passed; past it, "Taking longer than usual", never a negative or a
  made-up number.
- As built: two stretches, "prepare" (the move into `queued` to the move into `awaiting_approval`:
  tailoring and filling) and "send" (the move into `submitting` to the next move).
  `usualStepMinutes` (`packages/domain`, `step-timing.ts`) takes the median of the newest 20 runs
  (at least 3; runs over 6 hours dropped; at least 1 minute), else 5 and 3 minutes.
  `readStepStartedAt` (`packages/db`) gives each application's newest step-changing move or
  creation. The handoff to `package_ready` continues the preparation stretch. The API caches the usual minutes for 10 minutes (`cachedFor`), since they read every
  application's moves and the page asks every 5 seconds, and sends `estimate: { startedAt,
  usualMinutes }` on a queued application being tailored or filled and on one being sent. A
  `package_ready` application gets none: its newest move is the middle of the stretch. The words
  (`timeLeftWords`) are worked out in the browser only (`TimeLeft`, ticking every 30 s), so the
  server's render never shows a stale time. A queued application's stretch counts from its move
  into `queued`, so the starter's wait (up to a 10-minute pass) is part of both the median and the
  time left; a step that began over 6 hours ago (say, queued while preparing was off) gets no words.
  The runs come from `readApplicationHistories`, which reads the oldest 5,000 applications: past
  that many, "newest 20" would be from older ones (far off at 25 a day).

## Elapsed time for preparation (UX-015, UX-019, DSH-006)

The list and timeline return `progress.stepStartedAt` independently of the estimate.
Tailoring starts at the latest queue entry. Filling starts when the tailored resume is
saved, bounded by the latest queue entry when a retry reuses a saved version. This is
wall time in the displayed phase, which can include a wait for the worker.
A pending pickup, a stop or an unknown start has no running timer.

## Acceptance criteria
- [x] Keep checking past 360 reads. Verify a late step change, timer reset, approval stop,
      hidden tab, return to the page and cleanup on leaving.
- [x] Visible preparation timers use a shared clock, resume from their recorded timestamps,
      reset at the form step and disappear on a stop. Cover retries and phone widths.
- [ ] `progressPercent` gives each step's share and null for closed or unknown (test).
- [ ] The bar renders with its words and an accessible value; a working step shows the spinner and
      "Working…", a stop doesn't (test).
- [ ] Every animation sits inside the reduced-motion block (`shell.test.tsx`).
- [ ] The plain-words, readability and phone tests pass.
- [x] Slice 2: the estimate's words for before, at and past the usual length, and the median's
      fallback (tests).
- [x] AGENTS.md and `.claude/rules/web.md` describe it.

## Failure modes
A list that can't be read shows `Unreadable` as today, never a bar. An unknown step has no bar. In
slice 2 a missing start time or too few past runs falls back to the default length; no time read at
all shows no estimate.

## Observability
None new in slice 1 (a view). Slice 2 adds no event: a read.

## Out of scope
A pushed stream (the 5-second poll stays); progress inside a step (no stage reports a fraction);
changes to how steps are decided (`progressOf`).

## Open questions
None.
