# NS-374 item 23 (rest): a push when something needs Paul's attention

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374), item 23: "Push misses most stalls: dead letters, mail proposals,
`package.needs_human` and a broken Google grant." The "applied" and "reply" pushes merged in #899;
this is the "needs your attention" one.
Requirements: APPLY-006, APR-003, RES-007, OBS-002. Rules: ADR-0032, ADR-0007, ADR-0016.

## Why
Today these stall quietly:
- an item that stopped after its retries (a dead letter);
- an email that may change an application (a proposal);
- a package that needs Paul (`package.needs_human`);
- a broken Google grant.

Paul sees each only when he opens Status or Activity. Handoffs, waiting requests, replies and
sends are pushed already.

## Behavior
- **The push.** A new strict payload, `{ v: 1, kind: "attention", count }` (`AttentionPush`,
  `packages/domain`), at most 256 bytes.
  - Words: "Needs your attention" / "N things need you in Northstar. Open it to see them."
  - A tap opens Status (`/health`). One replacing tag, `attention`. Status lists the stuck work
    and the sign-in; an email to decide is in the Inbox and a stopped package on its application,
    both also on Activity; since `specs/NS-374/status-pointers.md` Status points to both.
  - The words are fixed and mirrored in `sw.js`, and the parity test holds them equal.
  - It names no item, company or reason.
- **What counts.** The candidate's `domain_event`s of these types, from the last 24 hours by the
  Gate's clock (`ATTENTION_PUSH_WINDOW_HOURS`), with no claim yet:
  - `dead_letter.recorded`, but never one of kind `push.notify` (a failed push would push again);
  - `mail.status_proposed`;
  - `package.needs_human`, but never reason `apply_by_hand`, since Paul chose to apply there
    himself. Its page says so already.
  - `google.grant_broken`.

  So turning push on sends no backlog.
- **One push for all.** Every item a pass finds (at most `MAX_ATTENTION_PER_PUSH`, 50) is claimed
  together under its own key, all or nothing in one transaction, like `quick_items`. One push
  covers them, and its result is recorded for every claim.
- **Never a flood.** At most one attention push an hour (`ATTENTION_PUSH_GAP_MINUTES`, 60, by the
  database clock that stamps claims, from the newest attention claim, as the quick-items day is), checked again under a per-candidate lock when claiming. Items found in between wait unclaimed for the
  next one, while still in the window.
- **Same rules as every push.**
  - Claimed before sending.
  - Nothing is claimed while `push` is off or no browser listens.
  - A held-back push stops the pass.
  - A push no browser took, and a stale claim, are `push.notify` letters on
    `candidate:<id>`, the overflow push's own subject.
- **Order.** It goes after fresh jobs, the last of the pass.
- **Claim keys.** `attention_event:<domain_event id>:notify`. Migration 0152 widens
  `push_notification_item_key_shape`.

## Out of scope
- Pushing each item by itself.
- A push setting per kind.

## Tests
- `push-sw-parity.test.ts` (domain): the payload is strict, its words, its path (`/health`, which
  `notificationclick` now takes), and `sw.js` parity.
- `push-attention.test.ts` (db):
  - reads the four kinds within the window, oldest first;
  - leaves out `push.notify` letters, `apply_by_hand` stops, claimed items, other candidates'
    items and old items;
  - the claim is all or nothing, and refuses an id outside the rule;
  - the hour's gap holds, and lifts after an hour;
  - one result per claim and one event on `candidate:<id>`, a repeat storing nothing, and claims
    paired with the wrong events refused.
- `notify.test.ts` (worker, real write paths on PGlite):
  - one push covers several items;
  - nothing goes while `push` is off or no browser listens;
  - a second pass within the hour sends nothing;
  - an undelivered push is one letter, never pushed again, and a stale claim is `outcome_unknown`,
    both on `candidate:<id>`, and a lost push of several events is one `outcome_unknown` letter
    (`readStalePushClaims` reports an attention batch once, by its shared claim time);
  - nothing is claimed or sent while `push` is switched off;
  - a `push.notify` letter is never pushed.

## Decisions made without Paul
- Migration 0152 (a widened CHECK only), in the slot the orchestrator gave after 0151.
- A single counted push rather than one per item, and an hour's gap. Both keep a run of failures
  from flooding Paul's phone. The words name no item, so a lock screen shows nothing private.
