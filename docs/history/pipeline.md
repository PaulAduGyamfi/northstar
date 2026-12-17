# History: packages/pipeline

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- `packages/pipeline/` (NS-161, ADR-0023): plain-code pipeline steps, no model or network.
  `assemblePackage` builds an application package for a job: each form question is answered from
  a factual setting (`answerFactual`) or a banked answer (`adaptAnswer`), with every answer's
  source. A required question it can't answer (no setting, no banked answer, too long, not one of
  the choices), or a required cover letter, makes it `NeedsHuman`; an optional one stays blank.
  It also gives the Gate's policy facts (factual settings count as `new`, never reuse).
  Since NS-233 it also takes an optional `confirmed` map (field name → `ConfirmedMatch` from
  `confirmQuestion`, run by the caller beforehand). Only a model's pick is used, and only where
  code's own match of the label left it new and the pick is one of `confirmCandidates(label)`;
  every other entry is ignored and code matches the label itself. Each bank source carries
  `confirmedBy`, and a model's pick always counts as `new` for the Gate, never `bank_exact` or
  `bank_high_confidence`.
  Since NS-388 a factual Yes or No that equals no choice fills the one choice starting with that
  word (`yesNoOption`, `packages/domain`: the whole word, then the end or `,` `.` `:` `–` `—`, or `-`
  with a space after it;
  two such choices (a full-width twin counts), a disguised one, or one whose words after the mark
  are negated or qualify it (`but`, `unless`, `pending`, `sponsorship`, a second Yes or No…)
  refuse; never a banked answer).
  It still counts as `new`. Since NS-399 (ADR-0047) the general filler uses the same rule.
  The negation check runs on the normalized label (curly quotes, NFKC):
  since NS-244 one `isNegatedQuestion` (in `packages/domain` since NS-249, re-exported by `packages/profile`) serves the matcher, `confirmQuestion`
  and assembly.
  `filePackage` files the package with the Gate (`requestApproval`, actor `system`, key
  `package:<packageId>`); it never submits. Since NS-227 (slice 4) also `formQuestions`
  (`form.ts`): a stored Greenhouse form as `FormQuestion`s. The standard contact, resume and cover
  letter fields (and their paste-in alternatives) and hidden fields are not questions; it flags a
  required cover letter or phone, and lists a required upload it can't fill as `unsupported`.
  Choices are the option labels.
  Since NS-227 (slice 5) `packages/db` reads a package's inputs in one place:
  `readPackageInputs` (`package-read.ts`) gives the application and its company, the job's
  sources, contact, settings, the newest banked answer per canonical question, the newest tailored
  resume and its PDF hash, the current form, the fit score and `formSeenBefore`. That last one is
  true only when the Apply Gateway sent another job's application (its `apply_submission` row
  finished `submitted`) while that job's form had the same ATS and SHA-256. Paul's own submissions
  never count. `recordPackageNeedsHuman` (`package-write.ts`) writes `package.needs_human` on the
  application (not `application.*`, which the feed reads as a status move): reason codes and counts
  only, once per basis, with the feed line "The application package needs you: N items".
  Since NS-227 (slice 6) also the caller, `preparePackage` (`prepare.ts`, plain code): for a
  `queued` application (or one a crashed run left at `package_ready`) it reads
  `readPackageInputs`, takes its Greenhouse source and form, stops on `no_ats_source`, `no_form`,
  `no_contact`, `no_resume_file`, `no_phone`, `file_upload` or an unanswered question's reason
  (`recordPackageNeedsHuman`, once per SHA-256 of its inputs). Otherwise it opens a round
  (`queued → package_ready`), files the package and moves it to `awaiting_approval`. The id
  (`packageIdFor`) is a v8 UUID from the application, the round (`readPackageRounds` in
  `packages/db`, from its own events) and the package's hash, so a crashed round replays the same
  Gate request and a round after a rejection gets a new one. Since NS-374 (finding 4) a crashed
  round whose inputs changed is never stuck: one whose package was stored moves on to
  `awaiting_approval` (`resumed`, filing nothing new), and one never filed moves back
  `package_ready` → `queued` by `system` (reason code `inputs_changed`) and a fresh round is filed
  in the same call. `autoApproved` only for a policy's approval at filing. The
  resume goes as `<first>-<last>-resume.pdf`. Nothing calls it yet (the worker, #230).
  Since NS-213 (slice 1) `filePackage` files through the Gate's own entry point,
  `requestPackageApproval` (`packages/db`, `package-approval.ts`), which derives the package's
  policy facts from stored records instead of trusting the producer: the stored fit score, the
  slice-5 form-seen-before check (only for the package's ATS), each field's words (0 for a
  choice the stored form lists) and, per field, `new` unless a bank claim verifies (an
  answerable field of the stored form whose value is exactly the newest version of Paul's banked
  answer, with only `{company}` filled by a plain short name, `isSafeCompany` in
  `packages/domain`). A package must name the job's own posting, Paul's stored contact and the
  newest tailored PDF, or it is refused. Since NS-249 (slice 3) the Gate also checks which
  question a verified answer belongs to and its exact/high split: `labelReuse` (`packages/domain`,
  `question-reuse.ts`) matches the stored form label itself, so an answer counts only if the label's
  match is that answer's own narrative question (never a negated label), and the claim counts no
  more than that reading (`weakerReuse`). `packages/pipeline` uses the same rule
  (`isExactWording`, `REUSE_HIGH_CONFIDENCE`). A wording with `{company}` counts as exact only for
  an `isSafeCompany` name, and the Gate counts a label with invisible formatting characters,
  modifier letters or Greek or Cyrillic letters as `new` (a disguised "not"). Since NS-272 the producer
  applies the same rule (`isDisguisedLabel`): `assemblePackage` never answers such a label from the
  bank (`not_matched`, like a negated label), a model's pick included. Since NS-273 the rule also
  refuses every combining mark (so a decomposed label too), IPA and phonetic letters ("nᴏt"), the
  braille blank, private-use and unassigned code points and any character outside the Latin, Common
  and Inherited scripts (Armenian, Cherokee, Hangul fillers…), on the label and its NFKC form, and the producer checks it before the factual path,
  so a disguised label is never answered from settings either. Since NS-274 `isNegatedQuestion` also
  reads the label's `negationSkeleton` (backtick and acute as apostrophes, marks stripped, 0/1/3 and
  ø, ꝋ, ŧ… as letters), so "wouldn`t", "n0t" and "nót" count as negated everywhere it is used. Since NS-277 (#429, option
  2) `bank_high_confidence` also needs every word of the label (NFKC, lowercased; `labelWords`) to
  come from the canonical question's wording or examples, an `isSafeCompany` company name or
  `KNOWN_FILLER` (`isKnownWording`, `packages/domain`); the Gate's `reuseStrength` and the
  producer's `bankSource` both apply it, so a split "wouldn t", a lookalike letter or an ask in
  other words counts as `new` (a second ask made only of known words still passes). Since NS-278 a
  company name earns reuse credit only when `isReuseCompany` accepts it (`isSafeCompany`, at most 3
  words and 40 characters), for exact wording too, and its words count only as the whole name where
  the label writes it (apostrophes folded; never inside a word joined by one; a possessive "'s"
  goes with it), at most as many times as a wording has `{company}`, never one by one, and never
  for a canonical question with no `{company}` slot. Since NS-249 (slice 1) `requestApproval` refuses
  facts from every caller (`InvalidRequest` on `facts`; its input says `facts: null`): a package
  filed there waits for Paul and, with no stored package, can't be submitted. Only
  `requestPackageApproval` passes facts, through `requestApprovalWithFacts`, which
  `approval-write.ts` exports for it but the package's index doesn't. The Gate's own tests file
  packages through a test-only fixture (`src/test/package-fixture.ts`).
  Since NS-248 (item 1) the package's email is the application's tagged address (VER-007):
  `preparePackage` assigns the application's tag once its inputs are complete (`assignTag`, kept for
  good, so a rerun builds the same package) and puts `taggedAddress(email, tag)` in the contact;
  an address with its own `+` part goes out as it is. The Gate accepts Paul's stored address or
  that address with this application's own tag (`readApplicationTag`), never another one's.
  `MAIL_TAG_PATTERN`, `generateMailTag`, `isTaggableAddress` and `taggedAddress` live in
  `packages/domain` (`mail-tag.ts`), a copy of `packages/inbox`'s rules held equal by a parity test
  in `packages/funnel`. No per-tenant tags yet (no account creation).
  Since NS-280 (slice 1) also the queueing rule, `queueReadyJobs` (`queue.ts`, plain code): a
  ready job whose newest Fit Score (by `scored_at`) is in the `queue` band, with no application yet
  and a posting not known closed (`readQueueCandidates`, `packages/db`, `queue-read.ts`, freshest
  first, at most 50 a pass), becomes a `queued` application through `createApplication`
  (`startedBy: northstar`, key `job:<jobId>:queue`, so a repeat replays the first), at most the
  caller's `dailyCap` a UTC day by the Gate's clock (`countQueuedToday`; never over APPLY-007's 25,
  `MAX_QUEUE_DAILY_CAP`). Since NS-354 it also leaves out a job at a company Paul already applied
  to (`readJobsAtAppliedCompanies`, `packages/db`, `queue-read.ts`, read-only: no application of
  its own, and an application not yet closed for another job at the same stored company), so
  nothing is tailored or sent to a model for it; once that application closes, the job can be
  queued again. A pass also queues only the freshest of several new jobs at one company
  (`readQueuePass`), and the pass's `QueueResult.sameCompany` counts every job held back.
  Since NS-409 (#980) it also leaves out a job a stored duplicate suggestion (NS-129) pairs with a job
  Paul already applied to (`readDuplicatesOfApplied`, `packages/db`, `duplicate-hold-read.ts`,
  read-only: pairs he didn't mark "Not the same job", the other job's application not rejected
  or withdrawn, `CLOSED_FOR_DUPLICATES`, the terminal statuses), and queues only the freshest of a pair in one pass
  (`readDuplicatePairs`); `QueueResult.duplicate` counts both. The shingle rule needs no copy here:
  `findDuplicate` merges such postings into one job at ingest. `GET /jobs` and `GET /jobs/detail`
  answer `duplicateOf` (the applied job's title and company through `postingText`, and its
  application). Jobs and the job page distinguish queued from applied and show the posting
  board or hostname when known. "Prepare an application" remains available for unconfirmed
  suggestions. Confirmed pairs with a standing application block new queue entries.
  Since NS-380 it also leaves out a job no application package can be built for, so it never
  uses a day's slot and then stops for good: `preparableKind` (`packages/domain`, `preparable.ts`)
  names `greenhouse` (a Greenhouse source with a posting id) or `generic` (no source has an ATS and
  one source's page passes `genericHost`; since NS-401 also a job whose every ATS source is Ashby),
  else null (Lever, SmartRecruiters, Workable, Workday). `preparePackage` and `genericApplyUrl` decide through the same rule, and the pass
  counts the rest as `cantPrepare`. The worker also passes `termsFor` as `mayOpen`, so a job whose
  only page is on a prohibited site is never queued either. Since NS-374 (#794 item 31, slice 1)
  it also leaves out a job whose posting date, else first-seen date, is over `MAX_QUEUE_AGE_DAYS`
  (30) old by the Gate's clock (`readQueuePass`'s `maxAgeDays`, counted as `tooOld`, checked
  before the preparable and company rules), since such a posting is likely filled. Paul can still prepare any job himself.
  Since NS-374 (finding 6) Jobs says why: `GET /jobs` gives each listed and added job in the queue
  band with no application and no open one at its company a `notQueued` code, `too_old` (by
  `MAX_QUEUE_AGE_DAYS`) or `cant_prepare` (`readCantPrepare`, `packages/db`, read-only:
  `preparableKind` over the same sources with the queue's `mayOpen`, `queueMayOpen` exported by `packages/pipeline`), null on a failed read, and
  the page words it beside NS-354's line (`CANT_PREPARE`, `TOO_OLD`, `apps/web/src/jobs.ts`). `GET /jobs` marks it `appliedAtCompany` (in the list and under "Added by you"),
  and Jobs says "You already applied to this company…" beside "Prepare an application", which
  still queues it (Paul's override). Since NS-293 Paul can queue a job himself: `queueJobForUser`
  (`packages/db`, `queue-write.ts`) creates the same `queued` application (`startedBy: northstar`,
  event by `user`, the rule's own key `queueKey`, so the two never make two), refusing another
  candidate's job, a draft, a closed posting and a job that already has its one application;
  `countQueuedToday` counts only the rule's (`actor = system`). The API's `POST /jobs/queue`
  (session only) serves it, `GET /jobs` gives each job its id and application
  (`readJobApplications`), and `/jobs` has "Prepare an application" (`app/jobs/queue-button.tsx`,
  `queueResultWords`), or a link to the job's application in Applications. Since NS-293 slice 2
  (#474 superseded: by hand only) Paul can also send an application whose package he turned down
  back to be prepared: `requeueTurnedDown` (`packages/db`, `requeue-write.ts`) moves it
  `awaiting_approval` → `queued` through `transitionApplication` by `user` with
  `reasonCode: "prepare_again"` (feed "You asked Northstar to prepare an application again"), keyed
  per turned-down request, only when the newest stored package's request has a rejection past its
  undo window and no withdrawal (`canPrepareAgain` for the page). The next round is a new package
  under a new id; the rejected request stays rejected. The Gate never lets a policy approve a round
  of an application Paul rejected, undid or withdrew before (`applicationDeclinedBefore`, given the
  package's application by `requestPackageApproval`). The API's `POST /applications/requeue`
  (session only) serves it, `GET /applications/timeline` gives `canPrepareAgain`, and
  `/pipeline/<id>` has "Prepare it again" (`prepare-again.tsx`, `prepareAgainWords`). It submits nothing. Its caller is the worker's job pipeline starter
  (NS-280 slice 3, on by default since NS-398). Since slice 2 `preparePackage`'s `filed` result also carries the package's
  `packageSha256`, which names its submission round.
  Since NS-393 (#819, slice 1) `preparableKind` also names `by_hand`: a job none of whose sources has an ATS, with one on a site
  Paul applies to himself (`byHandSite`, `packages/domain`: Google careers postings on
  `www.google.com` or `google.com` under `/about/careers/applications/`, `careers.google.com`, and
  `apply.deloitte.com`, and since NS-464 `jobs.apple.com`, whose apply flow needs an Apple
  account; https, whole hosts). Paul chose "Prepare, you click" (2026-12-10): Google
  needs his own sign-in and Deloitte refuses automated browsers. `genericApplyUrlOf` never names
  such a page, the general driver refuses every such host (`byHandHost`) before loading
  (`readGenericPage` answers `bad_url` and `submitGeneric` `HostNotAllowed` before any claim), and
  `preparePackage` reads no form, opens no browser and files nothing: once his contact and the
  job's tailored PDF are stored it records `package.needs_human` with `apply_by_hand`
  (`BY_HAND_REASON`). The application page says to apply there himself and links to the site's own
  posting (`applyByHandLink` over the timeline's `byHandUrl`, through `safeHref`) and his saved answers. Since slice 2 he says he
  applied: `markAppliedByHand` (`packages/db`, `by-hand-write.ts`) moves the application
  `queued` → `submitted` by `user` (reason code `applied_by_hand`, `submittedVia: "handoff"`, one
  key per application). `transitionApplication` refuses that move otherwise (`NotAppliedByHand`),
  and it checks in the move's own transaction that the newest stop is `apply_by_hand`. The API's
  `POST /applications/applied-by-hand` and `GET /applications/by-hand-resume` (session only,
  `apps/api/src/by-hand.ts`; the job's newest tailored PDF, named by `resumeFileName`) serve the
  page's "I applied" and "Download your resume for this job" (`by-hand-actions.tsx`, words in
  `src/by-hand.ts`).
  Since the robustness pass of 2026-12-10 (#794) the same exit also follows a question Northstar
  can't fix with what is stored now (`NO_FIX_QUESTION_REASONS`, `packages/domain`: `too_long`, `not_a_choice`,
  `missing_slot`, `unsafe_company`; `mayApplyByHand` is the move's check). The application page
  shows "Or apply on the job site yourself" with the job's own posting (the timeline's
  `postingUrl`, through `safeHref`), the resume and "I applied" (`stoppedOnQuestions`,
  `applyYourselfLink`, `src/progress.ts`). Other question stops stay Northstar's to finish, since
  showing the site then could send the application twice. A later change may still clear
  such a stop and the daily rerun prepare it again, so the page tells Paul to press "I applied" at
  once (`APPLY_YOURSELF_HINT`); `no-fix-parity.test.ts` holds the web copy of the codes equal.
  Since its follow-up (`specs/NS-374/choice-exit.md`) a required list or radio group no setting
  answers (`assemblePackage`'s `not_matched` or `no_bank_answer` on a choice field) stops as
  `no_choice_answer`, one of those codes: typed answers and drafts fill text boxes only. A
  disguised label keeps `not_matched`. And a stop on a factual question names which "Answers for
  application forms" answers to add: `missingSettingsForApplication` (`packages/pipeline`,
  read-only, the stored assembly `draftableForApplication` shares) gives each setting's key once
  with why (`no_setting`, `no_qualifier`, `form_mismatch`), `GET /applications/questions` answers it
  as `settings` (keys only, sent only when some are missing), and the page lists each in the
  form’s own words, linked to its question (`missingAnswerRows`, `src/answers.ts`). Since NS-463 it
  covers a general filler job too (`genericMissingSettings`, `generic.ts`: its stored page mapped as
  the producer maps it), and fill-only prints those keys as a stop's cause.
  Since its guard (`specs/NS-374/by-hand-guard.md`) no rule ever approves a round of an
  application once offered that exit, since Paul may have applied there: inside the filing
  transaction `applicationOfferedByHand` (`packages/db`, `by-hand-offered-read.ts`) reads the
  application's own `package.needs_human` events for `apply_by_hand` or a no-fix code
  (`BY_HAND_OFFER_CODES`), and the outcome is `offered_by_hand`. `GET /approvals` marks such a
  package `byHandOffered` (`packagesOfferedByHand`), the card warns he may have applied
  (`MAY_HAVE_APPLIED`), a batch refuses it (`approve_alone_by_hand`) and the Approve page sends
  him to To approve (`approve_in_queue`). No migration.
  Since NS-402 (#853, slice 3, ADR-0048) the extension fills such a form by label. The
  application page's "Fill the form with the extension" (`ByHandCode`, `app/prefill-code.tsx`) asks
  the API's `POST /applications/by-hand-grant` (session only, `apps/api/src/by-hand-fill.ts`) for a
  grant, only while the newest stop is `apply_by_hand` and the job has a by-hand posting
  (`readByHandTarget`, `packages/db`, `by-hand-fill-write.ts`). The grant is ADR-0029's kind (random,
  hashed in memory, one application, single use, 2 minutes, at most 20), in its own store
  (`createByHandGrants`), so neither kind's code opens the other's read. Paul pastes
  `<applicationId>.<grant>` into the popup. A tab on a by-hand site sends it to
  `POST /applications/by-hand-values` (`auth: "extension"`), any other tab to the handoff read
  (`runPrefill`). That read uses up the grant, checks the target again and writes one
  `by_hand.prefilled` event (`recordByHandPrefill`: by `user`, ids and counts, keyed per grant,
  never `application.*`, which would clear the stop). Only then does it answer the site, Paul's
  stored contact and `byHandAnswers`: each canonical question's wordings with the slots filled
  (`{company}` only with an `isSafeCompany` name), answered by `answerFactual` or the newest
  banked answer (`readNewestBankAnswers`, through `adaptAnswer`). A label with two values is
  dropped, and it never sends a draft, file or password. `fillByLabel`
  (`apps/extension/src/by-hand.ts`) fills only visible, enabled text boxes, lists and radio
  groups (by legend) whose label, normalized, equals a sent one or a fixed contact label. It runs
  in the main frame, on the job's own site (Google held to its careers path), and never touches a
  box already typed in, a password, a file or a button. It never clicks or submits. The
  extension's `byHandSite` copy is held equal by `packages/domain`'s `by-hand-parity.test.ts`.

NS-492: `recordPackageNeedsHuman` writes the same stop again once an `application.*` event (a
removal and put back, a fill-only run) came after it, keyed on that event, so the app shows
**Needs you** instead of **Filling in the form** forever. At most once per move: a stop whose
reasons flip between runs with no move writes no more than before (security review). Stop A, B, A
with no move still reads as B.
