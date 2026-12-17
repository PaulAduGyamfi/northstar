# History: Reply drafts

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- Reply drafts (NS-166, RPL-001) in `packages/profile/src/reply/`:
  - `replyNeed` (`packages/domain`) decides from the mail's kind whether it gets a reply:
    recruiter, assessment and follow-up mail does; interview and scheduling mail gets one with no
    times (until Calendar, NS-169); confirmations, rejections, offers and other mail get none.
  - The `reply-draft` route drafts from the email (untrusted) and `selectEvidence`'s items.
  - `validateReplyDraft` checks each claim like an answer sentence. A claim may not add, outside
    its quotes, a commitment word (accept, salary, start, … by stem), a time, a link, a symbol
    or a lookalike letter. No sentence may hold an invisible character or an unusual space.
  - A sentence that cites nothing is framing. There are at most 3, and each must be one of the
    fixed sentences in `framingSentences`: a greeting, a thank-you or a next step. The only name
    is the sender's first name, from `greetingName`, which is parsed by code and never a word
    that answers or commits.
  - `draftReply` is off by default (real recordings since NS-266). A failing draft becomes
    `needs_human`.

  Since NS-237 (slice 1) a checked draft can be filed with the Gate (RPL-002):
  - `replyEnvelope` (`packages/domain`, `reply-draft.ts`) sets the recipient (one plain address
    from Reply-To, else From; a header naming two is refused), the `Re:` subject and the thread
    headers from the incoming message's own headers, never the model. `replyToOtherDomain` flags a
    Reply-To on another domain than From's.
  - `replyPackage` (`reply/package.ts`, only from a `drafted` result) adds the checked body, its
    cites and follow-ups.
  - `fileReplyDraft` (`packages/db`, `reply-write.ts`) requests approval and stores the draft in
    append-only `reply_draft`, in one transaction. The request is `email_reply`, with a subject
    derived from the Gmail id, so one live reply per message. Its `replyContentSha256` covers the
    message and thread ids, recipient, subject, thread headers and body. The table's foreign key
    pins the request's kind and hash.

  Since slice 2 the Queue shows it: the API's `GET /approvals/reply` (session only) gives a
  reply request's stored draft, and the web app's "Show the reply" lists `To:` first, a warning
  when the reply goes to another domain than the sender's, then the subject, body, questions and
  how many items it cites (`replyLines`). `POST /approvals/decide` never approves an `email_reply`
  with no stored draft (`missing_draft`, via `missingReplyDrafts`), nor one to another domain in
  a batch (`approve_alone`, via `otherDomainReplies`); a reject still clears one.
  Since NS-203 (slice 1) Paul can edit a waiting reply's body first: `editReplyDraft`
  (`reply-write.ts`) keeps the recipient, subject, thread headers, cites and follow-ups and calls
  the Gate's `editRequest` (`approval-write.ts`), which in one transaction withdraws the old
  request by `user` (its `approval.withdrawn` carries `edited: true`: "You edited a request; the
  edited version is waiting for your approval"), files a new one with the same kind and subject
  pinning the edited content, and links them in append-only `approval_edit`. Only a pending
  `email_reply` can be edited (an allowlist in code and in the table's trigger; `editRequest` isn't
  exported, so `editReplyDraft` is the only way in; since slice 4 also a package, through
  `editPackage`, below);
  a decision that lands meanwhile rolls the edit back. The API's `POST /approvals/edit-reply`
  (session only) serves it. Since slice 2 the Queue's "Show the reply" has an Edit button
  (`approval-queue.tsx`): Paul edits the body, and Save sends it there after `editProblem`
  (`src/approvals.ts`: not empty, at most `MAX_REPLY_BODY`, the package schema's 5,000, changed) and says the answer with
  `editResultWords` (a double-click's `409 not_pending` reads as already done), then reloads.
  Since slice 3 an edited request is marked: `listPendingApprovals` (`packages/db`) gives each
  waiting request `edited` (an `approval_edit` row names it as the new request), `GET /approvals`
  passes it on, and the Queue shows "Edited by you" next to it and, in its reply view, in place of
  the cites line (`replyLines(reply, edited)`), since the first draft's cites may no longer back
  Paul's text.
  Since slice 4 Paul can edit a waiting application package's answers too: `editPackage`
  (`packages/db`, `package-edit.ts`) changes only fields the package already fills with text,
  derives the edited package's facts again (`derivePackage`, split out of
  `requestPackageApproval`) with no bank claims, so every field counts as `new` and no policy can
  approve the edit, and files it through `editRequest` (which takes a package only with those
  facts) under the same subject, storing the edited package behind the new request. Migration 0106
  adds `application_package` to `approval_edit`'s trigger allowlist. Since slice 5 the Queue
  serves it: the API's `GET /approvals/package` (session only; `readPackageAnswers`: each filled
  field's form label, value and whether it is editable, never the contact, files or apply URL) and
  `POST /approvals/edit-package` (session only, `editPackage`), and the web app's "Show the
  answers" on a waiting application with Edit for its text answers (`packageLines`,
  `changedAnswers`, `packageEditProblem`, `packageEditResultWords` in `src/approvals.ts`).
  Since NS-318 (slice 1a) the Queue can read the resume a waiting package sends:
  `readPackageResume` (`packages/db`, `package-resume-read.ts`, read-only) finds the package's
  stored PDF by its resume SHA-256 and the job's tailored version naming it, and the API's
  `GET /approvals/resume` (session only, `apps/api/src/package-resume.ts`) answers the PDF as
  base64, lines used of the import's lines, skills added for the job, whether it has the projects
  section, and the requirements it doesn't claim (through `postingText`); never an atom id,
  validation, score, contact or apply URL. Since slice 1b the Queue's "Open the resume" on each
  application request (`app/approvals/resume-preview.tsx`, words in `src/resume-preview.ts`) shows
  the PDF in a frame from a `blob:` URL (revoked on hide or unmount; never a `data:` URL, storage or
  the page URL), an "Open the resume in a new tab" link, what changed and the requirements not
  claimed, before "Show the answers".
  Since NS-413 (#976, slice 1) it also says where each line came from: `readPackageResume` gives
  the import's lines by atom id (the newest edit accepted by the version's time, else the imported
  line, as the tailor read them for that version; `newestLines`' `asOf`), its roles and the stored check's `ok`, and `readJobResume` the same for the resume a
  job sends now (`readUsableTailoredResume`). The API answers `sections` (each line with the resume
  lines it cites, word for word, hidden characters removed; a projects line is its own line) and
  `checks` (`onePage` from `pdfPageCount`, `packages/profile`; `fromYourResume`; `factsUnchanged`;
  `reworded`, from the version's `rewordedFrom`, which words the badges as built from his lines and
  "Reworded by Claude: facts and numbers checked, so read its meaning yourself", NS-424), each only when it holds, never an atom id. "Open the resume" shows a badge per passed check
  (`checkBadges`) and "Where each line came from" (`sectionHeading`, `sourceWords`), and the job
  page has "Your resume for this job" through the API's `GET /jobs/resume` (session only).
  Since slice 2 Paul steers it there ("Change what goes on it", `app/jobs/[id]/job-resume.tsx`,
  words in `src/resume-choices.ts`): always keep a line, leave a line out, or leave off a skill
  Northstar added. `setResumeChoices` / `readResumeChoices` (`packages/db`, no migration) store
  one `resume.choices_set` event by `user` on `job:<id>`, the newest current, holding atom ids and
  each left-off skill's lowercase-name SHA-256 (`skillSha256`), never text. `tailorResume` takes
  `keep` (dropped last to fit) and `leaveOut` (never shown); `tailorForJob`'s optional
  `readChoices` port applies them, ignores ids of an older import and skills the job no longer
  adds, and never rewords a steered page, so it is always his own lines. The worker's tailor, the
  `profile tailor` command and the API bind it. The API's `GET`/`POST /jobs/resume/choices`
  (session only, `apps/api/src/resume-choices.ts`, one save at a time) offers the job's usable
  resume's lines and skills (even after a refusal, `readJobResume`'s `evenIfRefused`, so choices
  that made a page fail can always be changed), refuses any id it didn't offer, stores the choices
  and tailors the job again at once (`tailored`, `invalid` or `refused`). A package already waiting
  in To approve keeps the resume it was filed with, and its answers can no longer be edited (the
  Gate wants the job's newest PDF); the page says to turn it down and prepare it again. Re-filing
  it is a later slice.
  Since slice 3 also follow-up nudges (RPL-004), plain code:
  - `nudgesDue` (`packages/domain`, `follow-up.ts`) picks the applications in `applied`
    (`submitted`, `confirmed`) or `interview` (`in_process`) whose newest linked message the
    company's own domain vouched for (since NS-345 `verified_by = 'company'`; a job site's shared
    mail domain or a link stored before migration 0131 doesn't count) is a `confirmation` or `info_other` (`NUDGE_AFTER_KINDS`: the company's turn), with no
    reply draft filed on it and no status move or such mail for the stage's days
    (`DEFAULT_NUDGE_DAYS` 7 and 5, `parseNudgeDays` 1–60). Since NS-428 nothing is due while
    `heldBy` is set: newer linked mail from any sender (a job site's mail too) sorted as anything
    but a confirmation or other news, or not sorted yet and received in the last 14 days
    (`PENDING_HOLD_DAYS`), or an open status proposal other than a confirmation
    (`readApplicationsWithOpenProposals`: a rejection Paul hasn't decided).
  - `readNudgeCandidates` (`packages/db`, `nudge-read.ts`) reads ids and times for it, and since
    NS-261 the newest message's stored kind (null until it is classified, or in review).
  - `nudgePackage` (`reply/nudge.ts`) builds a reply package with a fixed body per stage
    (`NUDGE_SENTENCES`, no claims; the greeting only from the From header's own name), refuses a
    no-reply recipient, and `fileReplyDraft` files it like any reply. A company that goes quiet
    after Paul's reply isn't nudged yet (one live reply per message).
  - Since NS-281 (slice 2) its caller is `funnel inbox`, only while follow-ups are on (Paul's setting in the app since NS-319 slice 4, else `FOLLOW_UP_NUDGES=on`)
    (`loadFollowUpNudges` checks the file; on by default since NS-398). After the recruiter replies, `runNudges`
    (`packages/funnel`, `nudge.ts`) runs `nudgesDue` over `readNudgeCandidates` with
    `DEFAULT_NUDGE_DAYS`, leaves out any silent over 60 days (`MAX_NUDGE_SILENT_DAYS`: an answer,
    and stale mail when the step is first turned on), takes the most recently due first (so ones
    Paul followed up on himself, which stay due, can't crowd out new ones), files at most 10 a run
    (looking at no more than 30), skips one Paul
    already followed up on (a `SENT` message later in the thread, headers only), reads the reply
    headers (`getReplyHeaders`), builds `nudgePackage` and files it through `fileReplyDraft`. A
    filed nudge is the message's one live reply, so a rerun files nothing. A read that fails, bad
    headers, a no-reply sender or a refused filing is a `mail.nudge` dead letter (the same
    pass-over rule); Gmail not answering stops the step with no letter. Nothing is sent: each nudge
    waits in the Queue, and `funnel drafts` puts an approved one in Gmail drafts.
  Since slice 4 also the Gmail draft writer (ADR-0025, Accepted), a Mail Gateway module in
  `packages/gateways/src/mail/`. `writeReplyDraft` works in this order:
  - It reads the stored `reply_draft`, re-hashes it (`replyContentSha256`) and calls
    `verifyApproval` (`email_reply`, `replySubject`).
  - A grant without `gmail.compose` gives `needs_human` (`scope_missing`).
  - It claims the decision in a ledger port. Another run's live claim is the `InProgress` refusal,
    and an undo-window refusal carries `retryAt`. After an unknown outcome it looks for a `DRAFT` in
    the thread carrying `X-Northstar-Approval: <decision id>` before calling `drafts.create`, the
    one Gmail write, so one approval makes one draft.

  Its token is its own type, `GmailComposeAccess`, with no public accessor: only `drafts.ts` reads
  it back (`bearerOf`). Every request passes a runtime allowlist, the
  `gmail_drafts` kill switch and the `gmail` breaker. `src/mail/drafts.ts` is never imported from
  outside `src/mail/`, and nothing there names a send, update or delete (a boundary test). It
  never sends. Since slice 5 also its own consent flow, `authorizeCompose` (`src/mail/consent.ts`):
  desktop OAuth with PKCE to a one-shot `127.0.0.1` listener, `gmail.compose` only, no refresh
  token, the token in memory for one run (ADR-0014). The scopes come from Google's answer: a grant
  holding any other scope is refused, and one without compose gives a token whose
  `hasComposeScope()` is false (`scope_missing`). The token exchange happens inside the module, and
  nothing outside `src/mail/` but the package entry imports `consent.ts` (the boundary test). The
  writer takes no `fetch` port either: its requests carry the token, so they go through the global
  `fetch`. Since NS-428 it and the Calendar writer ask the kill switch and the stored breaker
  (`refusedUntil`, read without asking) before they claim, so an outage spends no claims, and
  after an unknown outcome a SENT
  message with the marker (a draft Paul sent) counts as the draft, never a received one. So no function hands its caller the token. That is a guard against misuse, not an
  isolation boundary: code in the same process that replaced the global `fetch` could still read
  it, so the boundary test refuses a `fetch`-shaped port under `src/mail/` and any replacement of
  the global `fetch` outside tests, and review catches the rest. Since slice 6 the ledger is stored
  (`packages/db`, `reply-ledger-write.ts`, migrations 0093–0094, append-only): `claimDraft` takes a
  claim per attempt in `reply_draft_claim` under a per-decision advisory lock (`new`; `in_progress`
  with the lease's end inside `DRAFT_CLAIM_LEASE_MS`, 5 min; `unknown`, with a fresh claim, after
  it; `done` once recorded), `recordDraft` writes one `reply_draft_record` per decision with a
  `reply.draft_created` event (decision and message ids; a fixed-word feed line), refusing a
  different second id, and `dbMailLedger(db)` binds both to the writer's ports. Since NS-423 a run
  writes nothing once `DRAFT_WRITE_BUDGET_MS` (2 minutes) has passed since its claim, answering
  `InProgress` at the lease's end, so a run that stalled past its lease never makes a second draft
  beside the one a later run made. Since NS-428 (migration 0163) each Try again Paul presses on a
  decision's letter starts a fresh budget of `MAX_*_CLAIMS` claims (`claimBudget`: the run passes
  the decision's letter count as `round`, at most 99; the prep ledger the same), so a write that
  ran out during an outage can go once Google answers.
  Since NS-281 (slice 1) its caller is a command Paul runs, `funnel drafts` (`packages/funnel`,
  `drafts.ts`): it lists the approved replies not yet written (`readApprovedReplies`,
  `packages/db`, `reply-approved-read.ts`: `email_reply` requests with a stored draft whose newest
  live decision is an approval past its undo window by the Gate's clock, not undone or withdrawn,
  with no `reply_draft_record` for that decision; ids only, at most 50), and only then, while the
  `gmail_drafts` switch is on (asked first, so a run while it is off leaves no claims), asks
  `authorizeCompose` (consent that run, the token in memory, #400). Each goes through
  `writeReplyDraft` with `dbMailLedger`, `verifyApproval` and the stored switch and breaker; it
  prints counts only. A write that throws, or a refusal no later run clears (`draft_not_found`,
  `draft_changed`, `approval_not_valid`, `claims_exhausted`, `draft_conflict`), is a
  `mail.draft_write` dead letter, passed over until Paul retries it; another run's claim, the undo
  window and a held-back request wait for a later run; Gmail not answering (no answer, 429, 5xx)
  stops the run with no letter. Nothing is ever sent.
