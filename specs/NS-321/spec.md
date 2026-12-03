# NS-321: Emails move an application's status by themselves

Status: slice 1 merged (#641); slice 2 in progress
Issue: #567 (agent-filed, Parent: #493; was blocked by NS-320, #566, now closed)
Requirements: INB-004 (P2), INB-011, INB-003, UX-020, OBS-001
Rules that apply: `.claude/rules/db.md`, `.claude/rules/worker.md`, `.claude/rules/web.md`,
`.claude/rules/llm.md` (untrusted mail), AGENTS.md product rules ("Untrusted text is data",
"Code decides, the model drafts", "Safe to repeat")

## Why
Today a rejection or an interview invite lands in the Inbox, but the application still says
"Applied" until Paul moves it himself. `mailStatusChange` (`packages/domain`, NS-164) already
decides what an email means for the status, but nothing calls it (#224). Paul wants the pipeline to
keep up on its own when Northstar can prove which application an email is about and who sent it,
and to ask him when it can't.

## Behavior
- After the inbox loop sorts mail (`funnel inbox`, and the worker's 15-minute reads since NS-320),
  a new step looks at recently sorted emails linked to an application whose kind points to a
  status (confirmation, rejection, assessment, interview request, scheduling, offer).
- For each it runs `mailStatusChange` with the application's current status and how the email was
  linked: `match` for a tag, thread or sender link `matchMail` made, `other` for one Paul linked
  from the queue; `senderVerified` from the stored link.
- A move to Closed (`rejected`) or Offer (`offer`) can't be undone by the state machine (nothing
  leads out of `rejected`, only `withdrawn` out of `offer`), so it happens by itself only when the
  rules sorted the email. When the model sorted it, it becomes a proposal (`model_classified`):
  the sender proves who wrote the email, not what it means (`mailStatusDecision`).
- Only emails whose kind can still move their application are read (`MAIL_MOVABLE_FROM`), so a
  late confirmation or a second rejection isn't read again run after run.
- `apply` (a `matchMail` link from a verified sender): the status moves through
  `transitionApplication`, by `system`, keyed per email (`mail:<gmail id>:status`), so a rerun
  moves nothing twice. The move's event names the email's kind, never its text.
- `propose`: one `mail.status_proposed` event per email (`mail:<gmail id>:status_proposed`), with
  the target status and why it waits. Nothing moves. Paul sees it in the Inbox's confirm queue with
  Confirm (moves it, by `user`, under the move's own key `mail:<gmail id>:status`, so an email
  never moves a status twice) and Dismiss (`mail.status_proposal_dismissed`,
  `mail:<gmail id>:status_dismissed`). Three keys, since `transitionApplication` replays whatever
  event holds its key.
  A proposal whose move is no longer legal (the status moved on meanwhile) leaves the queue.
- `none` (no target, already there, not a legal move): nothing is written.
- Every move is an `application.*` event, so it shows in the feed and on the application's live
  progress line (NS-318), which read the status.
- The model never decides a move: it only classified the email; code decides, and only on the
  stored link and verification.

## Slices
1. **The step, by itself.** `packages/db` reader of candidates (ids, kinds, link step, sender
   verified, current status, whether a move or proposal exists for the email; at most 25 a run,
   received in the last 14 days, oldest first, at most 200 read and 25 written a run), the funnel step `runStatusMoves` after classification in
   `runInboxWith`, verified moves applied, proposals recorded as events. Feed lines for both.
2. **Paul's confirm queue.** The API's list of open proposals and Confirm / Dismiss (session
   only), and the Inbox's "Did this email change anything?" group in plain words. Both choices
   lock the application's row and check the other keys first, so one email gets one decision; a
   proposal stays listed while its move still applies, and says where the application stands now
   when it moved on since the email came. A confirm moves only from the status the page showed, so
   an older email's news never moves an application that went further without Paul seeing that.

## Acceptance criteria
- [x] Slice 1: a verified rejection linked by `matchMail` and sorted by the rules moves the
      application to Closed by itself; a verified interview request moves it to Interviewing
      (tests on PGlite). A rejection or offer the model sorted files a proposal instead.
- [x] Slice 1: an unverified sender, or a link Paul made, files one proposal and moves nothing.
- [x] Slice 1: running the step twice moves and proposes nothing new (keyed per email).
- [x] Slice 1: a kind with no status, the same status or an illegal move writes nothing.
- [x] Slice 1: no subject, sender, address or body reaches an event, span or log.
- [x] Slice 2: Paul confirms or dismisses a proposal in the Inbox; a confirm moves it once, by him.

## Failure modes
- The database fails mid-step: the step stops with no letter; the next run tries again (keys make
  it safe). One email whose move is refused (a stale status) is skipped and counted.
- The model misclassified an email: a verified-sender move still happens by itself, as INB-011
  allows; Paul can see it in the feed and on the application. (Undo is out of scope.)
- Mail sorting off or held back: nothing new is sorted, so the step finds nothing.

## Observability
- `application.*` events for moves (by `system` or `user`), `mail.status_proposed` and
  `mail.status_proposal_dismissed` with ids, the kind, the target status and the reason code only.
- A `mail.status_moves` span with counts (moved, proposed, refused) and the error class when it
  stopped. In the worker's 15-minute pass that span is the only trace of a stop, like grading,
  replies and nudges; the next run tries again.

## Follow-ups
- #636 (NS-335): count only a sender the company's own domain signed (a shared ATS domain signs
  for every company), and a pause switch for the step. Both need a migration.

## Out of scope
- Undoing an automatic move; a timeline badge for "moved by an email" beyond the feed line.
- Moves from calendar invites (NS-240 detections never move a status).

## Open questions
- Proposals and dismissals are stored as domain events (keyed per email), not a new table, so no
  migration is needed (agent 4 holds the migration lane). Recorded as a decision in the PR.
