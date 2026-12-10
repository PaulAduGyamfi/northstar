# NS-374: Status points to what waits on other pages

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374). This is #946's first Remaining note. The "needs your attention" push
counts stopped packages and emails that may change an application, and its tap opens Status.
Status listed neither: an application stopped for Paul shows on its own page and on Activity, and
an email to decide shows in the Inbox.
Requirements: RES-013, OBS-002, UX-013.

## Behavior
- Status shows a "Needs you" line for each, under its headline:
  - "One application is waiting for you." with "See your applications" (`/pipeline`);
  - "N emails may change an application." with "Check them in the Inbox" (`/inbox`).
  Each line is worded by `elsewhereLines` (`apps/web/src/status-elsewhere.ts`).
- The counts come only from those pages' own lists, `GET /applications` and
  `GET /inbox/status-proposals`.
- An application counts when it sits in Activity's "Needs you" lane but isn't waiting for Paul's
  OK (`stoppedForYou`). To approve has its own count, push and tab.
- A list that can't be read adds no line: never a guess, and never a zero shown as a problem.
- The headline never says "Everything is working." above such a line. With every part working
  it reads `WAITING_ELSEWHERE` ("Northstar is working. Some things below are waiting for you.",
  `statusView`'s `elsewhere`).
- What differs from the push, on purpose:
  - Status counts everything open now; the push looks only at the last 24 hours.
  - Status also counts handoffs and `apply_by_hand` stops: they need Paul too.
  - An application whose progress couldn't be read isn't counted, rather than guessed.
  - The lists are capped at 50 proposals and 500 applications.
- No API change and no migration.

## Tests
`apps/web/src/status-elsewhere.test.ts`:
- which applications count: a queued package stop and a job-site check count, a stop for new
  inputs only doesn't;
- both lines with their links;
- no line when nothing waits;
- no line for an unreadable list.

`apps/web/src/health.test.ts`: the headline reads `WAITING_ELSEWHERE` above such a line.
The plain-words and readability test checks the new wording.
