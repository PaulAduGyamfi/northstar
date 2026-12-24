# History: Web push

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- Web push (NS-193, ADR-0032, Proposed), slice 1: the sender in `packages/gateways/src/push/`, on
  `node:crypto` with no library. `encryptPayload` (RFC 8291 `aes128gcm`, one record, checked byte
  for byte against the RFC's Appendix A) and `vapidAuthorization` (RFC 8292 ES256, `aud` the
  endpoint's origin, 12 h) from Paul's own key pair, loaded by `loadVapidConfig`
  (`PUSH_VAPID_PUBLIC_KEY`, `PUSH_VAPID_PRIVATE_KEY`, `PUSH_VAPID_SUBJECT` in `.env.app`; none set
  means push is off; a partial set, a placeholder or a mismatched pair is refused by name).
  `createPushSender(...).send` refuses any endpoint `endpointAllowed` rejects (https, default
  port, exactly FCM's, Mozilla's or `web.push.apple.com`, or under `notify.windows.com`; never an
  IP), then asks the `push` kill switch and breaker, and posts through the global `fetch` (10 s, no redirects): `sent`, `gone` (404/410)
  or `rejected`; only no answer, 429 and 5xx count against the breaker. Its span holds the host,
  status and result, never the endpoint's path, keys or payload. The payload is `PushPayload`
  (`packages/domain`, `push-payload.ts`): a strict `{ v, kind: "handoff", id, ats, reason }` from
  fixed lists, at most 256 bytes (`encodePushPayload`), worded by `pushWords` in the feed's own
  words. Since NS-204 (slice 1) also a strict `{ v, kind: "approval", id, request }` (a request
  waiting in the Queue: its id and kind code, `PUSH_REQUEST_KINDS`, never `vault_reveal`), worded
  in fixed words. `pushPath` opens an approval at `/approvals?request=<id>`. The "To approve"
  page focuses that request (`currentRequest`, `focusLine`) with every batch checkbox clear. Other
  checked push kinds open the application, Inbox, Status, To approve or Activity (`/`).
  A push never acts on anything.
  Since NS-325 ADR-0041 (amends ADR-0032 items 4 and 7; Paul accepted it on 2026-12-03) an
  application's notification gets an "Approve" action, only for `application_package`, opening
  `/approvals/approve?request=<id>`. Any link can open it, so it never acts on load: Paul presses a
  button naming the job, inside his session, with the 2-minute undo window. Signed out, it asks for
  the existing passkey sign-in first (a passkey only when signed out); "See it" opens the card with
  its resume, and the Queue's own Approve stays one tap. Since slice 1 the API's
  `POST /approvals/approve` (session only, `apps/api/src/approvals.ts`) approves exactly one
  pending `application_package` with a stored package, its kind and state read from storage. Since
  slice 2 the service worker gives only an application package's push "Approve" and "See it"
  (`pushActions`, `pushApprovePath` in `packages/domain`, mirrored in `sw.js` and held equal by the
  parity test); only "Approve" opens `/approvals/approve?request=<id>` (`app/approvals/approve/`,
  words in `src/approve-one.ts`), which shows the job, what approving does and "Open the resume",
  then one button naming the job (`approveButtonLabel`) and the Queue's own undo countdown; signed
  out it shows "Sign in with your passkey" first (`PasskeyFirst`, the existing sign-in), and a
  request that no longer waits says so.
  Since NS-204 slice 2 (migration 0110, `approval_request:<id>:notify` claim keys) the worker's
  notifier pushes each request newly waiting in the Queue once, after the handoffs and before
  fresh jobs (`apps/worker/src/activities/notify-approvals.ts`). `readApprovalsToNotify`
  (`packages/db`, `push-approval-write.ts`) lists requests with no live decision, not withdrawn,
  never a `vault_reveal` or the request Paul's own edit filed, with no claim (a policy's approval
  is a decision at filing, so it is never pushed), filed in the last 24 hours by the Gate's clock
  (`APPROVAL_PUSH_WINDOW_HOURS`, so turning push on sends no backlog; #180 follow-up, ADR-0032
  item 4 amended), at most 205 a pass. `claimApprovalNotification`
  claims one under the request's row lock (the lock deciding takes). The first 5 a pass
  (`MAX_APPROVAL_PUSHES_PER_PASS`) are pushed alone; the rest are claimed together, all or nothing
  in one transaction (`claimApprovalNotifications`), and share one
  `{ v, kind: "approvals_waiting", more }` push ("N more requests are waiting in the Queue",
  opening `/approvals`, one replacing tag), so none is pushed twice. `recordApprovalPushResult`
  records one push's outcome for every claim it covered with one fixed-word feed line, refusing
  (`ApprovalClaimMismatch`) a claim whose key isn't its request's or a set recorded in part. Stale
  claims, held-back and undelivered pushes are `push.notify` dead letters (`approval:<id>`, or
  `candidate:<id>` for the overflow push).
  Since slice 2 the allowlist (`endpointAllowed`, `allowedEndpoint`) lives in `packages/domain`
  (`push-endpoint.ts`), so the API and the database path check the same rule. Subscriptions are
  append-only `push_subscription` and `push_subscription_removal` (`packages/db`, `push-schema.ts`,
  `push-write.ts`, migration 0108: `subscribePush` stores one live row per endpoint and refuses an
  endpoint or key of the wrong shape by field, `removePushSubscription` by endpoint for Paul or by
  id when the push service says `gone`, `readLivePushSubscriptions`; `push.subscribed` and
  `push.unsubscribed` carry the row id only). The same migration adds `push_notification` and
  `push_notification_result` (one claim per item key, then its outcome) for slice 3, and `push`
  to the kill switches (`SUBSYSTEM_PATTERN`; `/health` always offers it). The API serves
  `GET /push/key`, `POST /push/subscribe` and `POST /push/unsubscribe` (session only,
  `apps/api/src/push.ts`). It reads only `PUSH_VAPID_PUBLIC_KEY` through `loadPushPublicKey`.
  The web app's service worker (`apps/web/public/sw.js`) uses a known push's fixed words or a
  generic line, never a push's text. The tap destination follows `pushPath` with Activity as
  the fallback. Account offers "Turn on notifications" under "Notifications & display"
  (`app/notifications.tsx`, `src/push.ts`). A test in `packages/domain` runs the service worker's
  words against `pushWords`.
  Since slice 3 the worker pushes each new open handoff (issue #162, APPLY-006, APR-003):
  `handoffNotifyWorkflow` (`apps/worker/src/workflows/notify.ts`, on `pipeline`, every minute,
  continuing as new after 100 passes, started by `main.ts` through `ensureHandoffNotifier` only
  while the `PUSH_VAPID_*` settings are set; `loadWorkerConfig` reads them with `loadVapidConfig`)
  runs `notifyHandoffs` (`src/activities/notify.ts`, `notifyPass`; ports in `src/notify-ports.ts`).
  A pass first reports each claim left without a result past its 15-minute lease (longer than
  the activity's 5-minute timeout; `readStalePushClaims`, by the Gate's clock) as a `push.notify`
  dead letter (`outcome_unknown`), never pushing it again. It claims nothing while `push` is
  switched off (asked again before each claim) or no browser is subscribed, so a handoff opened
  then is still pushed later; a handoff whose every send the breaker held back is a `push_paused`
  letter and stops the pass, so the other open handoffs wait for a later pass. Otherwise, for at most 20 open
  handoffs with no claim (`readHandoffsToNotify`), it takes the one claim per handoff
  (`claimHandoffNotification`, key `apply_handoff:<id>:notify`, under the handoff's row lock, the
  same lock `resolveHandoff` takes, so a resolved handoff is never claimed), pushes the payload to
  each live subscription through `createPushSender` (`gone` removes the subscription), and records
  the outcome once (`recordPushResult`: `push.sent` or `push.not_delivered`, fixed-word feed lines,
  ids and counts only; `packages/db`, `push-notify-write.ts`). A push no browser took is a
  `push.notify` dead letter (`not_delivered`), and so is a pass that fails its 3 attempts
  (`notify_failed`, one per run). At most once: nothing is ever pushed twice for a handoff.
  Since NS-199 item 1 (#172, SRC-015), slice 1, fresh-job alerts get the same storage and words:
  `FreshJobPush` (`{ v, kind: "fresh_job", id, age, fit }`: the job id, its age at the alert in
  whole minutes, at most a day, and its fit score; never a title, company, place or URL), worded
  by `pushWords` with the feed line's own numbers ("Posted 12 min ago · Fit 88. Open Northstar to
  see it."; `ageText` moved to `packages/domain`, re-exported by `packages/db`), mirrored in
  `sw.js` and checked by the parity test. In `packages/db` (`push-notify-write.ts`, migration
  0109 widening the claim key to `job_fresh_alert:<job id>:notify`): `readFreshAlertsToNotify`
  (the candidate's `job.fresh_alert` events from the last 60 minutes by the Gate's clock,
  `FRESH_PUSH_WINDOW_MINUTES`, with no claim, oldest first, at most 20; never a held alert, so
  quiet hours stay the alert pass's), `claimFreshJobNotification` (one claim per job, only when
  that job's alert exists) and `recordPushResult` on either subject (`push.sent` /
  `push.not_delivered` on `job:<id>`). Since slice 2 the worker's `notifyPass` pushes them after
  the handoffs, under the same rules (claimed before sent, nothing claimed while `push` is off or
  no browser listens, the switch asked before each claim, a held-back push stops the pass, a push
  no browser took and a stale claim are `push.notify` letters on `job:<id>`), through its
  `freshToNotify` and `claimFresh` ports; the stale-claim report reads both key kinds. The
  `push.notify` words under "Needs your attention" now cover a handoff or a fresh job.
  Since NS-374 item 23 (migration 0147) two more pushes, under the same claim rules
  (`push-event-write.ts`, `packages/db`): `AppliedPush` (`{ v, kind: "applied", id }`, an
  application the Apply Gateway moved to `submitted` with `submittedVia` `auto` or `approved`,
  never Paul's own; "Application sent", opening `/pipeline/<id>`; `readAppliedToNotify`,
  `claimAppliedNotification`, key `application_submitted:<id>:notify`) and `ReplyPush`
  (`{ v, kind: "reply", id, about }`, a sorted email on one of his applications, linked by a step
  or by Paul, whose kind is a company's answer, `PUSH_REPLY_KINDS`: never a confirmation or
  recruiter mail; `about` is `interview`, `assessment`, `offer` or `other`, so a rejection never
  reads "rejected"; "A company wrote back", opening `/inbox`; `readRepliesToNotify`,
  `claimReplyNotification`, key `mail_reply:<classification id>:notify`; an offer the model sorted
  reads as `other`). Each only within 24 hours by the Gate's clock (a reply received and sorted
  in it). The worker's pass pushes them after waiting requests and before fresh jobs;
  their letters are on `application:<id>` and `mail_classification:<id>`, and `sw.js` mirrors both.
  Since #794 (Paul: "I get a confirmation email from the company oh, thank you for applying …
  without me even doing anything"; migration 0153) also `ConfirmedPush` (`{ v, kind: "confirmed",
  id, checked }`, the application's id only). The inbox run's move to `confirmed` by `system` with
  `mail_verified` is `checked` ("Application confirmed", opening `/pipeline/<id>`). Its proposal
  toward `confirmed` is not ("An email may confirm an application", opening `/inbox`). Paul's own
  confirm (`mail_confirmed`) is never pushed. `readConfirmedToNotify` and
  `claimConfirmedNotification` (`push-event-write.ts`) claim
  `application_confirmed:<id>:notify`, once per application, within 24 hours by the Gate's clock.
  The worker pushes it after an application sent, its letters on `application:<id>`, and `sw.js`
  mirrors it. Applications has a Confirmed chip (`inChip`, `apps/web/src/applications.ts`): the
  Sent applications a company confirmed, still counted under Sent as on Activity.
  Since its last part (migration 0152) also "needs your attention": `AttentionPush`
  (`{ v, kind: "attention", count }`, at most `MAX_ATTENTION_PER_PUSH`, 50; "N things need you in
  Northstar", opening Status, `/health`, one replacing tag). It counts the candidate's events from
  the last 24 hours by the Gate's clock that wait for Paul: a dead letter (never `push.notify`, so a
  failed push never pushes again), `mail.status_proposed` (never one toward `confirmed`, which has
  its own push), `package.needs_human` (never
  `apply_by_hand`) and `google.grant_broken` (`push-attention-write.ts`, `packages/db`:
  `readAttentionToNotify`, `claimAttentionNotifications`, all or nothing under a per-candidate
  lock, key `attention_event:<event id>:notify`, `recordAttentionPushResult`, one event on
  `candidate:<id>`). One push covers them all, at most one an hour (`ATTENTION_PUSH_GAP_MINUTES`,
  from the newest such claim by the database clock); events in between wait for the next. The
  worker's pass sends it last, after fresh jobs; its letters are on `candidate:<id>`. Status,
  where the tap lands, also points to the two kinds other pages decide (`elsewhereLines`,
  `apps/web/src/status-elsewhere.ts`): applications stopped for Paul and emails to decide in the
  Inbox, each counted from that page's own list.

NS-604 (ADR-0102, Proposed): the handoff push waits for a submission's mail receipt before it
escalates. A pressed may-have-gone stop (`no_confirmation` / `driver_error` / `outcome_unknown`) is
held back from the push for `WORKER_RECEIPT_CONFIRM_MINUTES` (default 120, capped at
`ENDING_PUSH_WINDOW_HOURS`) from its latest `apply_submission_press`, so the NS-427 reconciliation
can clear it to `submitted` silently first; at the deadline with no receipt it is surfaced.
`readHandoffsToNotify` and `claimHandoffNotification` (`packages/db`) take the window (the Gate's
clock in SQL, `receiptGraceElapsed` in the claim); the notifier passes `config.receiptConfirmMinutes`.
The card stays visible in the Queue throughout (`listOpenHandoffs` unchanged); only the push waits. A
stop with no press never went out, so nothing holds it back. The receipt is the second NS-549 proof
signal (`proof: "mail"`, unchanged); a network 2xx never advances status (NS-436, ADR-0059).
