# ADR-0054: Profile answers and immediate application retry

**Status:** Accepted · **Date:** 2026-12-13

## Context

Applications repeatedly stop when a form asks a short question that is absent from the answer
bank. After the person supplies an answer, the retry is durable but can wait for the next
10-minute pipeline sweep. The existing answer bank only records an answer after an approval
decision on an application draft.

## Decision

1. A signed-in person may save text for a known reusable narrative question in Settings before
   applying. Their Save action is authorship and approval of those words. A new bank row has
   `authored_by_user = true` and no Gate decision; Gate-banked rows keep their decision. Every
   version remains append-only. Events record IDs and versions, never answer text.
2. The settings page can import a local JSON draft for review before Save. The server accepts only
   canonical reusable narrative IDs. Questions about a specific company still require an
   application-specific answer. No resume or personal profile is included in this repository.
3. After a handoff retry is saved, the API attempts to start that queued application through the
   worker immediately. The same pipeline round and resume key are used by the regular starter,
   so duplicate starts are safe. A failed immediate start leaves the durable retry for the sweep.
4. The application page also exposes **Try again now** for queued work after a missing answer is
   supplied. The worker verifies that this application is currently eligible for preparation.
   A retry event participates in the resume key, including retries on the same day.

## Consequences

- Common answers can be prepared once, reducing form handoffs. A saved answer is still subject
  to the normal application approval and submission rules.
- The immediate retry depends on a running worker and Temporal. The UI reports when the retry
  stays queued for the background sweep.
- Unanswered or ambiguous personal questions remain with the person. No answer is invented.
