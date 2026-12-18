# ADR-0061 — Human verification in the active Ashby session

Status — Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed · NS-121 follow-up · APPLY-006, RES-006, NFR-TOS-002

## Context

Opening the application in a second browser loses the pending check. Repeating Submit can
send a duplicate. A live browser endpoint would also expose more than the check needs.

## Decision

Keep the approved browser open for up to two minutes of user verification after one press.
The signed-in API lists pending checks and relays only a view request, a point on the visible
provider frame or a numeric code for a dedicated email dialog. Tickets are single use and
bound to the web session. Recheck the page, frame image or formless dialog before acting.
The user completes each check. The gateway still requires Ashby's receipt (ADR-0059).

## Amendment (NS-533, proposed)

The same applies on a hosted Lever posting, for the puzzle hCaptcha shows after the one press. Only
the one visible frame that hCaptcha itself names as its challenge is relayed, never its hidden
ones, and there is no email code there. The site's own script then sends the form from that press.
The send still counts only on Lever's receipt page after the form's POST.

## Consequences

The API and worker share a private Unix socket directory scoped to the candidate and OS user.
All processes under that OS account are trusted. Directory permissions exclude other users
but cannot authenticate a process running under the same account. Do not use a shared account.
There is no remote control port. A lost response triggers a fresh view, never a replayed click.
Keep codes and puzzle images out of logs, saved HTML and screenshots. Save only the matching
receipt text after verification. An unavailable connection, unsupported check or timeout
leaves the normal manual handoff available if the site has not confirmed submission.
