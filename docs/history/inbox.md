# History: packages/inbox and recruiter grading

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- `packages/inbox/` (NS-113): read-only Gmail (ADR-0014: `gmail.readonly`, desktop OAuth with
  PKCE, token in memory for one run, never stored), the job-mail pre-filter (headers only; ATS
  senders, job phrases, same-thread follow-ups), confirmation rules, and the `mail-classify` route
  with a provenance check (every extracted name must be in the email).
  Since NS-123 also the Verification Catcher's core (`src/verify/`, VER-001…006): verification
  windows (sender allowlist, 10-minute window, single use), deterministic code and link
  extraction, the magic-link host check, and resend-once-then-`needs_human`. Codes and links come
  back in a `VerificationSecret` that prints `[redacted]`. Plain code, windows in memory: no Gmail
  push or database yet. Since NS-149, `offerAssisted(message, pick)` puts an ambiguous mail (several
  codes, or several links) to a pick before it becomes `needs_human`; `modelPick` backs it with the
  `verification-extract` route, which only returns the index of a candidate plain code found
  (never a code or link), and a chosen link still passes `checkLink`. Off by default.
  Since NS-148 also `pollWindow` (`src/verify/poll.ts`): while a window is open it lists the
  window's sender domains since it opened every 5 s (read-only, in-memory token; no Gmail push,
  decided on #89), offers only new messages to the catcher (10 a tick) and stops on `verified`,
  `needs_human` or the window's end (`timed_out`, then `catcher.timeout`). A failed tick, or an
  open `gmail` breaker, just waits for the next. Since NS-322 slice 5b its one binding is the
  account steps' verification wait (`createVerificationPort`, below), with a token swapped from the
  stored grant.
  Since NS-322 (slice 5b) it awaits every offer, so it works over the stored catcher too (its
  `catcher` is a `PollCatcher`: an offer may answer at once or through a promise).
  Since NS-151 also `createStoredCatcher` (`src/verify/stored-catcher.ts`): the same rules, async
  over a `WindowStore`, so the mail reader and the gateway share windows and survive a restart.
  The store settles every race: a message is claimed before it is read, and a result is handed out
  only by the call whose close won (a close loses if the window was resent since it was read).
  `createCatcher` shares the pure rules (`windowMatches`, `buildWindow`, `examineMessage`).
  `@northstar/db`'s `dbWindowStore` is the store; no caller yet (the gateway session, NS-142).
  Since NS-150 also `isVerificationMail` (headers) and `hasVerificationCode` (body), which the
  funnel backfill uses to drop ATS verification mail before it is classified, sent to the model
  or stored (VER-005).
  Since NS-158 also linking mail to applications (`src/link/`, plain code, no model):
  `generateTag`/`taggedAddress` (VER-007: `+ns-<6 base32>`), `tagFromDeliveredTo` (only the
  Gmail-added `Delivered-To`), and `matchMail`: tag, then an already-linked thread, then an
  authenticated company domain inside the application's active window; anything else goes to the
  confirm queue, verification mail is skipped, and `senderVerified` says whether a DMARC pass or
  a DKIM pass aligned with From covers the application's domains (INB-011), read only from
  Gmail's own `mx.google.com` Authentication-Results header (NS-217); shared ATS and
  freemail domains never pick an application. Tags and links are stored in `packages/db`
  (`mail-link-schema.ts`, `mail-link-write.ts`: `assignTag`, `readTags`, `readLinkedThreads`,
  `recordMailLink`, `listConfirmQueue`; append-only). Links never change a status (P1). On mail Gmail
  received, the client reads only the top `Delivered-To`, the one Gmail adds (NS-188); mail it
  never stamped (Sent, drafts, inserted) must be skipped by the loop.
  Since NS-223 (slice 1) also `linkNewMessage` (`src/link/step.ts`), the step for one new message.
  It reads headers only, never a body:
  - It skips mail Gmail didn't deliver to Paul (`isStampedDelivery`: no `SENT` or `DRAFT` label,
    and the top `Delivered-To` is his own address from `GmailClient.profileAddress`).
  - It skips mail an open verification window is waiting for, and verification mail.
  - It then runs `matchMail` and records the result once.

  Callers pass only mail that passed the INB-002 pre-filter (`isJobMail`), or mail to a known tag.

  Its candidates come from `readLinkCandidates` (`packages/db`): open applications, their ATS
  names and, since NS-252, their company's own mail domains. Paul enters those himself
  (`jobs domains`, decided on #313; since NS-369 also Account → How Northstar works → "Company web addresses"): append-only `company_domain` (`packages/db`,
  `company-domain-schema.ts`, `company-domain-write.ts`: `setCompanyDomain`, `readCompanyDomains`;
  source `paul`, a removal is a new row, a domain another company holds is refused, and
  `company.domain_added` / `company.domain_removed` carry ids only). `matchMail` still drops shared
  ATS and freemail domains and links by sender only for an authenticated domain. Never the apply
  URL's host or ATS metadata; suggestions from confirmed links come later, only with Paul's
  acceptance. Since NS-404 (#964, slice 1, migration 0154) Northstar offers domains for him
  to accept. When the link step links a message to one application by its tag or a thread already linked to it,
  and Gmail vouched for its sender (`authenticatedSenderDomains`, matchMail's own reading), the
  shortest vouched domain that isn't shared goes to `suggestCompanyDomain` (`packages/db`,
  `company-domain-suggest.ts`; the step's optional `suggest` port, bound in `runInboxWith`, so the
  worker's reads and `funnel inbox` both file them). That stores one append-only
  `company_domain_suggestion` row per company and domain, ever, with `company.domain_suggested` by
  `system` (ids only). It never offers a shared, hosting, public-suffix or vendor domain
  (`isSharedDomain`, now with the inbox's whole ATS list and the HR, assessment, scheduling and
  signing vendors that write for many companies), one whose registrable label isn't the company's
  name (`isNamedFor`, `siteNameKeys`), one any company holds (or above or below it), one the
  company ever held, or one Paul declined. A failed offer never fails the link; its class goes on
  the `mail.link` span. `readDomainSuggestions` also offers, read at the time, the registrable
  domain of a page Northstar read itself for an open application's job (a `jsonld` source, never a
  feed item, HN comment or pasted text, whose URL anyone can write) when it is named for the
  company. `answerDomainSuggestion` takes only an open one: Yes is `setCompanyDomain` as
  Paul's own (source `paul`), and No is a `dismissed` row with
  `company.domain_suggestion_dismissed` by `user`. Mail linked before his Yes keeps its stored
  `verified_by`; mail after it moves by itself. Since slice 2 he answers them in the app: the API's
  `GET /settings/domains` adds `suggestions` (null when unreadable; the company through
  `postingText`, the address only in plain characters) and `POST /settings/domains/answer`
  (session only, `409 not_suggested`, `held_by_other` or `not_added`); a site suggestion names its
  job (`jobTitle`), and "Company web addresses" lists them first
  with Yes and No, as Activity does for up to 3 (`SuggestionSection`,
  `app/settings/domains/suggestion-list.tsx`, words in `src/company-domains.ts`). No tenant
  keys are stored yet. Since NS-247 (slice 1):
  - The step skips mail labelled `SPAM` or `TRASH` (`spam`) before it reads anything.
  - `pollNewMail` (`src/link/poll.ts`) is its producer. It lists received mail after the caller's
    `since`, less an hour of overlap; the query leaves out sent mail, drafts, spam, trash and
    chats.
  - It handles at most 200 messages a run (`MAX_PER_POLL`), oldest first. Only mail that passes
    `isJobMail`, or goes to one of Paul's known tags, reaches the step.
  - It reports counts, `truncated`, `nextSince` and `nextOverlap` for the caller's next tick.
    There is no hour of overlap after a truncated run, so a burst of 200+ messages in an hour can't
    hold the cursor in place, and `nextSince` never passes the run's start.
  - A failed read or step stops the run at that message (`stoppedAt`, in the report only). The
    caller dead-letters a message that stops it tick after tick and passes its id back in `skip`.
  - Since NS-247 slice 2 the cursor is stored: append-only `mail_poll_cursor` (`packages/db`,
    `mail-poll-write.ts`: `readMailCursor`, `saveMailCursor`; an unchanged cursor stores nothing,
    `since` never moves backwards, a cursor more than 5 minutes after now is refused with
    `FutureCursorError`, no domain event, a `mail.cursor_save` span), and
    `pollFromCursor` (`src/link/cursor.ts`) reads it, polls from it (`firstSince` on the very first
    run; a future one throws `FutureCursorError` before Gmail is asked) and saves the report's
    `nextSince` and `nextOverlap`, even after a stop. Its caller is `funnel inbox` (NS-238 item 1,
    below), run by Paul; nothing runs it on a schedule (#400), and no gateway uses it.
  Since NS-164 also `classifyLinkedMail` (`src/triage.ts`, INB-003/012): one linked message to
  its classification by the backfill's rules (verified senders only) or the `mail-classify`
  route, with the provenance check. Verification mail from any sender (a verification subject
  or a code) is skipped before either; since NS-428 a code in the body counts only when the subject
  also reads as verification (`SUBJECT_HINTS`) or the sender is a job site's (`fromAts`), so a
  confirmation the rules sort ("Job code: R12345" in its body) is kept; mail that only the model
  could sort is still skipped, since a code never reaches the model (INB-012); a refusal, invalid output, missing employer or failed
  provenance check goes to review, and a held-back call is thrown for a retry. Since NS-261 its
  result is stored: append-only `mail_classification` (`packages/db`,
  `mail-classification-write.ts`: `recordMailClassification`, one decision per recorded
  `mail_link` message, the first standing; the kind and stage signal, or a review reason, with
  `rules`/`model` and the prompt version, never a company, role, subject or address;
  `mail.classified` / `mail.needs_review` with fixed-word feed lines; `readMailClassifications`).
  `readInboxThreads` and `readNudgeCandidates` read the stored kind. Since NS-271 verification
  mail the classifier skipped is stored too, as outcome `skipped` (no kind, reason or prompt
  version, by `rules`; `mail.verification_left_alone`, feed "Left a verification email alone"),
  through `funnel inbox`'s own `recordSkipped` port, so later runs never read it again. The Inbox
  shows it as "Email with a code or sign-in link, left alone" (`readInboxThreads` gives the kind `verification`).
  Nothing about the code is kept (VER-005).
  Since NS-238 item 1 (slice 1) the loop has a caller Paul runs, `funnel inbox` (`packages/funnel`,
  `inbox.ts`; Paul decided on #400: Gmail consent each run, no stored token, no schedule). In one
  run it polls from the stored cursor through `linkNewMessage` (the first run reads 7 days back),
  then classifies up to 25 recorded messages with no classification that Paul hasn't dismissed,
  linked and queued, newest first (`readUnclassifiedMail`, `packages/db`, `mail-loop-read.ts`), and
  stores each with `recordMailClassification`; it prints counts only. The model runs behind the
  `agent:mail-classify` switch, the `anthropic` breaker and the spend cap; Gmail behind the `gmail`
  breaker. A message that stops three polls in a run, or that can't be read, sorted or stored,
  becomes a dead letter (`mail.poll` / `mail.classify`, key `<kind>:<gmail id>:<n>`), and later
  runs pass over it unless Paul's newest resolution of it is Retry (`letterState`,
  `readDeadLetterKeys`); a retried one is read again by its id before the poll, since the poll never
  lists it again (`readRecordedMessageIds`). A held-back call, the token, the Claude API or Gmail
  not answering stops that part of the run instead, with no letter.
  Since slice 2 the run then grades recruiter mail, only while grading is on (Paul's setting in the app since NS-319 slice 4, else `RECRUITER_EXTRACT=on`)
  (`loadFunnelConfig`, `src/config.ts`; on by default since NS-398, any other value stops the run naming it):
  `runGrading` (`src/grade.ts`) takes up to 10 classified `recruiter_inbound` messages with no
  grade, newest first (`readUngradedRecruiterMail`), reads each body in memory, runs
  `extractRecruiterFacts` (behind `agent:recruiter-extract`, the breaker and the spend cap) and
  `gradeRecruiterMessage` over Paul's current preferences with **no learned weights**, so the stored
  grade stays the grader's own, and stores it with `recordRecruiterGrade`. Since NS-238 item 3 slice
  3 it also grades the same facts with the newest learned weights (`readRecruiterWeightsVersion`)
  when any exist and stores that beside it (`weighted_grade`, `weighted_points`,
  `weights_position`, migration 0107); the Inbox, the feed line and the reply step use the
  weighted letter, learning the grader's own. A refusal, cut-off or
  malformed answer, an unreadable message or a refused store is a `mail.grade` dead letter (the same
  pass-over rule). `@northstar/funnel` depends on `@northstar/sources` for the grader. Off, the
  run counts recruiter mail waiting for a grade (`countUngradedRecruiterMail`).
  Since NS-238 item 2's caller the run then files reply drafts by grade, only while
  replies are on (Paul's setting, else `RECRUITER_REPLIES`, checked by `loadRecruiterReplies`; on by default since NS-398, its own switch apart from grading).
  `runReplies` (`src/reply.ts`) takes graded recruiter mail from the last 14 days with no
  `reply_draft` ever filed, not dismissed and not F by Paul's newest regrade, else the grader's
  letter (`readReplyCandidates`, `packages/db`). It files at most 10 a run, looking at no more than
  30. It skips one Paul already answered: a `SENT` message later in the thread, read by headers
  only. For the rest it reads the reply headers (`getReplyHeaders`, a new metadata-only read of
  From, Reply-To, Subject, Message-ID and References; a header that appears twice is joined, so
  the envelope refuses it), builds `recruiterReplyPackage` with that letter and files it through
  `fileReplyDraft`. Nothing is sent or written to Gmail: each reply waits in the Queue. A read that
  fails, bad headers, a no-reply sender, a refused filing or an unknown stored letter is a `mail.reply` dead letter (the same
  pass-over rule). `@northstar/funnel` depends on `@northstar/profile` for it, loaded only when
  the step is on.
  Since NS-229 (slice 1) also Gmail labels (`src/labels/`, ADR-0027, **Rejected** 2026-11-27: `gmail.modify` held
  only by this writer, ADR-0014's per-run token, labels add-only and outside the Gate):
  `threadLabels(kind, origin)` gives a thread's fixed `Northstar/…` type label (INB-005) and
  origin label (`Started-by-Northstar` or `Outside`, INB-008), and `createLabelWriter` lists,
  creates missing `Northstar/` labels and calls `threads.modify` with `addLabelIds` only, behind
  the `gmail` breaker and the `gmail_labels` kill switch, refusing any other name or a non-Gmail
  id. Its token is its own type, `GmailLabelAccess` (never the reader's `GmailAccess`, a type
  test), and every request passes the runtime allowlist `requestAllowed`; a recursive boundary
  scan is the tripwire. The caller (#224) writes the feed event. ADR-0027 was rejected, so the writer
  keeps no caller and no code may request `gmail.modify`.
  Since NS-250 the Gmail reader and the Calendar client share one GET (`src/google-get.ts`:
  `createGoogleGet`): retries of a dropped connection, 429, 5xx and rate-limit 403s (`Retry-After`
  up to 60 s), Google's reason code and the dependency's breaker. Each client keeps its own error
  class, span prefix and request checks (Calendar's `requestAllowed` runs first).

- Recruiter grading (NS-167, REC-001/002), slice 1:
  - The `recruiter-extract` route (`packages/inbox`, `src/recruiter/`) reads a recruiter email's
    stated facts: title, seniority, company, place, remote kind, pay range, agency or in-house,
    a quote showing it was written for Paul, and red flags from a fixed list with quotes.
  - `checkRecruiterFacts` drops any value not stated in the email:
    - whole words;
    - pay only as an amount written with its currency ("$150k", "150,000 USD", "$150-180k"),
      and a written period;
    - `remote` not when the email also says on site;
    - quotes of 4+ whole words.

    It adds the red flags code finds itself (gift cards, a fee to pay, bank or ID numbers). It
    can't tell whether the email's statements are true.
  - `extractRecruiterFacts` is off by default (real recordings since NS-266).
  - `gradeRecruiterMessage` (`packages/sources`, `src/recruiter/grade.ts`) is plain code that
    grades A–F. It uses the Fit Score's own title, pay, place and dealbreaker checks, with
    points per factor. A dealbreaker, an upfront fee or a request for sensitive data makes it F;
    any other red flag caps it at D. Dealbreakers are matched against the email's text too.
    Its reasons are codes only, and confidence is low when two or more of title, pay and place
    are unknown.

  Since NS-238 (slice 1) also storage and the view: append-only `recruiter_grade` (`packages/db`,
  `recruiter-grade-schema.ts`, `recruiter-grade-write.ts`): one grade per message the mail loop
  recorded (`recordRecruiterGrade` checks its `mail_link`), with the letter, points, reason codes (only
  `RECRUITER_GRADE_REASONS`, a fixed list in `packages/domain`, by Zod, a CHECK and the API) and confidence. `recordRecruiterGrade` writes it once, with a
  `recruiter.graded` event whose feed line is its fixed-word `reason` ("Graded a recruiter email:
  B"). `readInboxThreads` gives each thread its newest grade, `GET /inbox` passes it on, and the
  Inbox tab shows it in words (`gradeWords`). Its caller is `funnel inbox` (NS-238 item 1 slice 2),
  only while grading is on (on by default since NS-398). Since NS-238 slice 2 also replies by grade (REC-002), plain code built like a nudge:
  `recruiterReplyPackage` (`packages/profile`, `reply/recruiter.ts`) gives A/B an interested
  sentence, C a "share more" sentence and D a polite no (`RECRUITER_REPLY_SENTENCES`: no fact,
  number, link or commitment word, so nothing to cite), filed by `fileReplyDraft`; an F gets no
  reply (`ArchiveSuggested`). Its caller is `funnel inbox`, only while replies are on (Paul's setting in the app since NS-319 slice 4, else `RECRUITER_REPLIES=on`).
  Since NS-238 item 3 (slice 1, REC-003) Paul can regrade a graded recruiter email: append-only
  `recruiter_regrade` (`packages/db`, `recruiter-regrade-write.ts`: `regradeRecruiterMessage`, one
  row per change of his letter, the newest current; the same letter again stores nothing; an
  ungraded message is refused; `recruiter.regraded` by `user` with both letters, feed "You regraded
  a recruiter email: B to D"; the newest by an identity `position`; `regradeThread` regrades the
  newest graded message the Inbox shows for that row, dismissed messages left out;
  `readRegrades`). `readInboxThreads` adds his letter as `recruiterGrade.paulGrade`, the API's
  `POST /inbox/regrade` (session only) records it, and the Inbox shows "You graded it D" with a
  Regrade picker on each graded thread. A regrade drafts, sends and archives nothing.
  Since slice 2 grading learns from regrades, in plain code: `learnRecruiterWeights`
  (`packages/domain`, `recruiter-learn.ts`) counts letters A=4 … F=0 and gives each reason on the
  messages Paul regraded the mean of (his letter − the grader's), rounded and held to ±2
  (`MAX_ADJUSTMENT`), once 3 messages carry it (`MIN_REGRADES`); `dealbreaker` and `red_flag:*`
  are never adjusted. It is recomputed from all his current letters, never added up.
  `regradeRecruiterMessage` calls `refreshRecruiterWeights` (`packages/db`,
  `recruiter-weight-write.ts`) in the same transaction, which stores a new version in append-only
  `recruiter_weight` (migration 0103) only when the result changes, with `recruiter.weights_adjusted`
  by `system` (the changed reasons and values; feed "Adjusted recruiter grading from your regrades:
  N changes"); `readRecruiterWeights` gives the newest. `gradeRecruiterMessage` takes them as an
  optional `weights` argument, summed and held to ±2 per grade (`MAX_TOTAL_ADJUSTMENT`) and added
  before the letter is picked, so caps still apply. The caller must keep learning against the
  unweighted grade (spec): since slice 3 `funnel inbox` stores both, deltas stay against
  `recruiter_grade.grade` (the unweighted letter), and the Inbox shows the weighted one, Paul's
  regrade above it, with "adjusted from C by your regrades" when the weights moved it.
