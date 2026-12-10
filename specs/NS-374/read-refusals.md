# NS-374 (#794): Gmail, Claude and Calendar refusals become letters

Status: in progress. From the robustness pass of 2026-12-10 (#794), findings 2 and 3.

## Problem

- The worker's interview pass drops `runInterviewsWith`'s report (`wiring.ts`), so a Calendar
  read Google refuses (API not enabled, missing permission) or a failed store reads as "Running" on
  Status with no letter. NS-357's `interviews_refused` can't fire: detection catches every error.
- The inbox pass counts every `GmailError` and `LlmTransportError` as an outage (`OUTAGE_STOPS`),
  which the breakers show. But Google refusing (a 403 that isn't a rate limit) and Claude refusing
  the request (a non-retryable error, such as a bad key) never count against a breaker, so Status
  shows "Having trouble" with no reason and nothing under "Needs your attention".

## Change

1. `packages/funnel`: `stopName(e)` names an account-wide refusal apart: a Gmail 403 refusal
   (`isGoogleRefusal`) is `GmailRefused`, a non-retryable `LlmTransportError` is `LlmRefused`, else
   the error's class as before. Every step's `<step>StoppedBy` uses it. `GmailRefused` never blames
   a message (it joins `NOT_THE_MESSAGE`).
2. `packages/inbox`: interview detection says what stopped it: `read` (Calendar not answering),
   `read_refused` (Google refused, `isGoogleRefusal`), `candidates` (the applications couldn't be
   read), `record`, `dead_letter`.
3. `apps/worker`: the interviews pass returns its stop as a `detect` step, and the existing NS-375
   rule letters it once a day (`interviews_detect_stopped`), except Calendar not answering, which
   the `calendar` breaker shows. Refusals aren't in `OUTAGE_STOPS`, so they letter too.
4. `apps/web`: words for `interviews_detect_stopped`.

No migration: reason codes are free text checked by shape.

## Tests

- funnel: a Gmail 403 refusal stops the poll as `GmailRefused`; a non-retryable Claude error stops
  sorting as `LlmRefused`; a 5xx GmailError stays `GmailError`.
- inbox: a refused Calendar read reports `read_refused`; an unanswered one `read`; a failed
  applications read `candidates`.
- worker: an interviews stop other than `read` records one `interviews_detect_stopped` letter a
  day; `read` records none and reads as stopped; `GmailRefused` / `LlmRefused` inbox stops letter.
