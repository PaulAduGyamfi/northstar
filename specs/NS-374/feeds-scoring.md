# NS-374: Feeds and Hacker News postings through scoring (#794 item 39, part 2)

Status: in progress
Requirements: SRC-013, SRC-015, MAT-003, RES-002
Rules that apply: `.claude/rules/worker.md`, `.claude/rules/gateways.md`, `.claude/rules/tests.md`

## Why

Item 39 lists feeds and HN through scoring as covered only by fakes. The readers (`boards/feed.ts`,
`boards/hn.ts`) are tested on their own, and the board poll is tested end to end only with a
Greenhouse board. Nothing shows a feed item or an HN comment going through the worker's own pass
(`pollBoards`: `pollDue`, then `scorePending`, then the alert pass) to a stored, scored job. Nor
does anything show that what the readers keep as a draft stays out of scoring.

## Behavior (test only)

`apps/worker/src/feeds-scoring-e2e.test.ts` runs the worker's board poll pass on PGlite, as
`boardPollPorts` binds it, over a fake web shaped like HN's Algolia API and an RSS feed. The
candidate's synthetic resume and preferences come from the loop harness. It shows that:

- An HN comment that follows the first-line convention becomes a ready job. So does a feed item
  whose title reads "Role at Company". Each gets a Fit Score in the queue band and one fresh-job
  alert.
- An HN comment that doesn't follow the convention, and a feed item whose title names no company,
  are saved as drafts. They are never scored or alerted.
- An HN reply and a feed item linking to a prohibited site are never saved.
- A second pass right after reads nothing more (neither watch is due) and scores nothing again.

## Out of scope

The same-company hold and the caps (later parts of item 39), and the readers' own parsing rules,
which their unit tests cover.
