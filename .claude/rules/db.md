---
paths:
  - "packages/db/**"
---

# Database schema and migrations (Postgres 16 + pgvector, Drizzle)

Lives in `packages/db` since NS-105. The event log design and PGlite tests are ADR-0012. The
profile graph (NS-110) is in `src/profile-schema.ts`, the story bank (NS-111) in
`src/story-schema.ts`.

- `profile_source.kind` is `resume`, (NS-133) `linkedin` or (NS-209) `site`, each with its own
  current source.
  Every reader that means "Paul's resume" filters `kind = 'resume'` as well as "not superseded";
  a new reader must too, or LinkedIn or site rows leak into scoring, stories and the thesis.
  The one exception is `readSkillEvidence` (NS-567, ADR-0096): the current LinkedIn
  and site atoms, with no role, which `readTailorInput` passes as `skillEvidence` to back added
  skills only, never a resume line.
- Locked facts (CPG-004): `role` employer/title/dates/is_current and `education` school/degree/field/dates
  are guarded by a trigger. Change them only through `editLockedFact` (Paul's own edits); never
  set `northstar.locked_edit` anywhere else.
- Approved stories (NS-111) are locked by a trigger: no update or delete, and no change to their
  `story_atom` links. Write the story bank only through `story-write.ts`. `story_answer` holds
  Paul's own words: never copy them into events, spans, logs or fixtures.
  Since NS-324 slice 4a the app's interview writes through the same functions, and
  `readInterview` / `readOpenInterviewFor` read an interview's status and an atom's open interview
  without writing (`startInterview` opens one).
- The official employment record (NS-112, DX-011) is `employment_fact`, written only through
  `facts-write.ts`. A new record supersedes the old rows; nothing is deleted. Its events carry
  counts only, never employers, titles or dates.
  Since NS-324 slice 2b the app's `POST /profile/facts` stores only what `parseOfficialRecord`
  reads back from the list written in the file's format, through `setEmploymentFacts`.
- The funnel backfill (NS-113) stores `funnel_message` (Gmail ids, dates and extracted fields;
  never a subject, body or address) and `funnel_manual_row` (Paul's tracker export, replaced per
  import), through `funnel-write.ts` only. Funnel records are derived in `packages/funnel`, never
  stored. Funnel events carry counts and fixed names only.

- Migrations are generated (`db:generate`; `--custom` for SQL Drizzle can't express, such as
  extensions and triggers), reviewed and committed. Never edit an applied migration; add a new one.
  A table a hand-written migration creates also gets a schema file listed in `drizzle.config.ts`
  and an entry in the newest snapshot, so `db:generate` stays at "No schema changes"
  (`snapshot-coverage.test.ts`, NS-503). Name its constraints as Postgres named them.
- The owner's credentials (`DATABASE_MIGRATION_URL`, `POSTGRES_PASSWORD`) live only in the root
  `.env`, for compose and `db:migrate` (NS-235). Apps load `.env.app`, and `loadDbConfig` refuses
  to start while either is set; never read the owner's settings anywhere but `src/migrate.ts`. The
  one exception is the setup check (NS-295, `apps/worker/src/check/run.ts`), which reads `.env`
  only to learn whether `DATABASE_MIGRATION_URL` and `POSTGRES_PASSWORD` are named in it: it keeps
  those two names and nothing else, never a value, and never connects as the owner.
- The apps connect as `northstar_app` (NS-212, migration 0065), which owns nothing. A migration
  that adds a table, or an append-only trigger, ends with `SELECT northstar_grant_app_role();`:
  it grants SELECT and INSERT on tables a `*_reject_change` trigger guards on UPDATE or DELETE
  (plus UPDATE on the first column where the trigger refuses UPDATE: Postgres needs it for
  `SELECT … FOR UPDATE`, and the trigger still refuses the update), and SELECT, INSERT, UPDATE and
  DELETE on the rest (never TRUNCATE). An append-only trigger's function must be named
  `<something>_reject_change`. `app-role.test.ts` fails on any table whose grants don't match,
  and locks every table as the role. The role can't make temporary tables: guard triggers name
  their tables without a schema.
- The app role reads how many migrations are applied only through
  `northstar_applied_migrations()` (migration 0118, NS-295): SECURITY DEFINER with
  `search_path = pg_catalog, pg_temp`, `drizzle.__drizzle_migrations` named in full, `count(*)`
  only, `EXECUTE` revoked from PUBLIC and granted to `northstar_app` alone. Never widen it to rows,
  hashes or times, and never give the app role Drizzle's schema.
- Backward-compatible changes: expand, migrate, contract (RES-011).
- The database guards the data: NOT NULL, CHECK, foreign keys and unique constraints
  (requisition dedupe, idempotency keys) in the schema, not only in TypeScript.
- Every row belongs to a `candidate_id` (Q-02: single tenant now, no shortcuts).
- Approval records and events are append-only.
- Queries use parameters, never string-built SQL.
- Tests only touch databases whose name ends in `_test`. Unit tests use `createTestDb()` (in-process
  PGlite with every migration applied), never a server.
  In `packages/db` (NS-368) every test file shares one: its Vitest setup file
  (`src/test/share-db-setup.ts`) makes `createTestDb()` return the file's database, reset first
  (every table emptied, identity counters restarted, the role and session settings cleared,
  triggers back on), with a `close` that does nothing, and starts a fresh one whenever a test
  changed the schema, roles or grants. A test that closes its database on purpose uses
  `createIsolatedTestDb()`. `createReusableTestDb()` gives the same reset by hand. Starting a
  PGlite per test passed Vitest's 10 s hook limit on a busy CI runner. Since NS-370 the file's
  database starts while that setup file loads (`startSharedTestDb`), outside every hook, so the
  first test's `createTestDb()` only empties it: starting PGlite in the first `beforeEach` was what
  still timed out. Never move that start back into a hook. Since #794's health pass
  `packages/pipeline` uses the same setup file (its vitest config): a fresh PGlite per test ran
  every query cold and passed the 5 s test limit on a loaded runner. Since NS-544 so does
  `packages/funnel`, for the same reason (`status.test.ts` timed out on main). Other packages' tests
  keep a fresh database per call.
- Application status changes go through `transitionApplication` only, so each one writes its event.
  Since NS-393 slice 2 its one `queued` → `submitted` move is Paul's "I applied" on a site he
  applies to himself: by `user`, reason code `applied_by_hand`, `submittedVia: "handoff"`, and
  only while the application's newest status move or package stop is `apply_by_hand` or (2026-12-10
  pass, #794) a question Northstar can't fix with what is stored now (`mayApplyByHand`), checked in the move's own
  transaction (`stoppedForHand`). Never widen it to a stop Northstar can still clear: Paul applying
  then could send the application twice. Its one caller is `markAppliedByHand`
  (`by-hand-write.ts`); never let anything else skip the Gate this way.
  Since NS-374 (finding 4) its one `package_ready` → `queued` move is a crashed round whose
  inputs changed before it filed: by `system`, reason code `inputs_changed`, a key naming the
  application's newest round (`application:<id>:package:<package id>:requeued`), and only while
  no Gate request exists for that round's package, checked in the move's own transaction
  (`NotRequeueable`). Its one caller is `preparePackage`'s `fileRound`; never requeue a filed
  round, which would strand its waiting request. The Gate's package filings take the
  application's row lock first and refuse a round with that key (`refuseRequeuedRound`), and the
  requeue's check takes the same lock: keep both, or a late run files a stale round.
  A move to `submitted` must pass `submittedVia` (INB-007, NS-188); new applications are created
  only through `createApplication`, which records `startedBy`. Origin lives in those events:
  email matching never writes either.
- Jobs (NS-114) are written through `job-write.ts` only: `saveIngestedJob` (create, merge as a new
  `job_source`, or unchanged) and `setJobField` (Paul's edits; since NS-338 slice 3 also
  `fillDraftJob`, a draft's title and company from the app, through it). The one other writer is
  `recordDraftExtract` (`draft-extract-write.ts`, NS-374 item 32), which fills only a draft's
  missing title or company with job-write's own `missingOf` and `companyIdFor`.
  Since #794 (item 30's backfill) so is `recordDescriptionRead` (`description-backfill-write.ts`):
  it fills only a ready job's missing description, under the job's row lock, once per job (one event
  by `system` keyed `job:<id>:description_read`, the ATS and a code only, never the text), and never
  writes over a description already stored. A job missing a title or
  company is a `draft`; a check refuses a `ready` one without them. Job events carry ids, counts
  and methods, never a title, company or URL.
- The watchlist (NS-115, ADR-0015) is `company_watch`, written only through `watch-write.ts`. It
  holds the scheduling state (`next_poll_at`, failures, status); `packages/sources` decides
  backoff and quarantine. Its events carry the ATS kind, tier and counts, never a board name.
  Its `ats` column takes `WATCH_KINDS` (NS-282, migrations 0112 and 0113): the ATSs plus
  `hn_hiring` and `feed`, permissive feeds whose jobs have no ATS (a `feed` watch's board is its
  canonical URL); `job.ats` and `job_source.ats` keep `ATS_KINDS`.
  Since NS-317 (migrations 0119–0120) a watch has an `origin`: `paul`, or `northstar` when
  automatic discovery added it. The only write is `discoverBoard`, which also writes the
  append-only `board_discovery` log: one row per candidate and board, ever (dedupe, the daily
  cap, and never re-adding a board Paul removed). Its rows hold the ATS and board id only.
  Since NS-356 a watch also counts `consecutive_empty` (OK polls in a row with no postings,
  written by `savePollResult`, cleared by `retryWatch`), and `board_poll_lease` (one row per
  candidate: a random holder uuid and an expiry on the database's clock; state, not history, no
  trigger, like `worker_heartbeat`) is written only through `board-poll-lease-write.ts`
  (`takePollLease` in one upsert whose update applies only to the holder's own or an expired
  lease, `releasePollLease` deleting only the holder's own row).
- Search preferences and fit scores (NS-116) are `search_preference` (one row per version; the
  current one is the highest version) and `fit_score` (unique per job, preference version, resume
  import and job fingerprint), written only through `fit-write.ts` (`fit-schema.ts`), which only
  inserts: rows are never edited. Since NS-423 (migration 0162) a `history_reject_change`
  trigger guards both, and `job_source` too (a merge adds a row; nothing edits one), so a test
  that edits a row for its setup turns triggers off (`session_replication_role = replica`). `packages/sources`
  decides the score. Their events (`preferences.changed`, `preferences.rescored`, `job.scored`)
  carry ids, versions, numbers, bands, reason codes, flags and field names, never a preference
  value, title, requirement or atom text. `method` is `rules`, or `rules_model` when a
  model-proposed match that passed its provenance check was used (NS-138); such a match keeps
  its short verbatim atom quote and a prompt/model stamp in `evidence`, never in an event.
- Fresh-job alerts (NS-163) have no table: each is one `domain_event` (`job.fresh_alert`,
  `job.fresh_alert_held`) keyed `<type>:<jobId>`, written only through `alert-write.ts`, so a job
  is alerted and held at most once. They carry the job id, score, age, tier and a held flag,
  never a title, company or URL. `readAlertCandidates` (NS-199) reads only jobs that could still
  alert, fresh after the caller's `freshSince` (`coalesce(posted_at, first_seen_at)`, the age
  rule) or held and not yet sent; the window's length stays in `packages/sources`.
  Paul's own cover letter (NS-390 slice 2a) has no table either: its PDF is a `stored_file` row,
  and the current one is the newest `profile.cover_letter_set` or `profile.cover_letter_removed`
  event (by `user`, the SHA-256 and size only, a fresh key per save), written only through
  `cover-letter-write.ts` (`setCoverLetter`, `removeCoverLetter`) and read by `readCoverLetter`.
  Removing it never deletes the file: a package already filed with it still reads the same bytes.
  Since slice 2b-1 `requestPackageApproval` takes a package's `coverLetter` only when its SHA-256 is
  `readPackageInputs`' `coverLetterSha256` (the Gate derives it; never the producer's word), and the
  Queue reads a package's letter only through `package-cover-letter-read.ts` (read-only), which
  since the general filler slice reads `generic_application_package` rows too;
  `requestGenericPackageApproval` holds a generic package's letter to the same rule.
  Paul's "Use my plain email on applications" (NS-479) has no table either: the newest
  `profile.plain_email_set` event by `user` on `candidate:<id>` (payload `{ on }` only), written
  only through `plain-email-write.ts` (`setPlainEmail`, the same choice stores nothing) and read by
  `readPlainEmail` (off with none). While on, `withTag` sends the stored address untagged; a site
  account's tenant tag is unchanged.
  Letters Northstar drafted (NS-390 slice 3, migration 0146) are `cover_letter`, one per candidate
  and application, append-only (a trigger), written only through `cover-letter-draft-write.ts`
  (`saveDraftedCoverLetter`, under the application's row lock; a second save stores nothing). The
  PDF is a `stored_file` row (a composite foreign key) and the text is drafted from Paul's
  stories: `cover_letter.drafted` carries the application and row ids only. `readPackageInputs`
  takes it only when Paul has no current letter of his own, and only while its file is stored.
  Files Paul adds for one application's other upload fields (NS-374, #794 item 11) have no table
  either: each PDF is a `stored_file` row, and each field's file is the newest
  `package.file_added` event by `user` on `application:<id>` (the field name, SHA-256 and size
  only, never the file's name or the form's label). They are written only through
  `setApplicationFile` (`application-file-write.ts`), for an open application and an upload field
  of its job's newest form (`extraFileFields`), under the application's row lock. They are read by
  `readApplicationFiles`. `requestPackageApproval` takes a package's `extraFiles` only when each one
  is that field's file there.
  Drafts read again (NS-374 item 32) have no table either: one event per job by `system`, keyed
  `job:<id>:draft_extract` (`job.draft_completed` when it filled a field, else
  `job.draft_extract_tried` with an outcome code), written only through `recordDraftExtract`
  (`draft-extract-write.ts`) under the job's row lock. It fills only a title or company the draft
  lacks, never one Paul set; `readExtractableDrafts` lists drafts with a description and no such
  event. Field names and codes only, never a title, company or text.
  Paul's choices for a job's resume (NS-413 slice 2) have no table either: one
  `resume.choices_set` event by `user` on `job:<id>` per save, the newest current, written only
  through `setResumeChoices` (`resume-choices-write.ts`, under the job's row lock; the same choices
  store nothing) and read by `readResumeChoices`. Its payload is atom ids, lowercase skill-name
  SHA-256s and counts only, never a line or skill name.
  Jobs Paul added himself (NS-338) have no table either: one `job.added_by_you` event per job
  (by `user`, keyed `job.added_by_you:<jobId>`, payload the job id only; its reason is the feed
  line), written only through `job-added-write.ts` (`recordJobAddedByUser`, the candidate's own
  job only) and read by `readJobsAddedByUser` (newest first, at most 50, ids and times).
  The by-hand fill (NS-402, ADR-0048) has no table either: one `by_hand.prefilled` event per grant
  on `application:<id>` (by `user`, the application id, an answer count, a contact flag and, since
  NS-523 for an armed fill, each served file's role, SHA-256 and size (`FillFileMetas`; never a name
  or byte; `handoff.prefilled` the same), keyed
  `application:<id>:by_hand_prefilled:<grant key>`; never `application.*`, which progress and
  the feed read as a status move), written only through `recordByHandPrefill`
  (`by-hand-fill-write.ts`). `readByHandTarget` and `readNewestBankAnswers` there are read-only.
  Paul's alert settings (NS-199 slice 2) are `alert_setting`, append-only (a trigger), written
  only through `alert-setting-write.ts`; the newest row is current, a null field means the
  `ALERT_*` default, and the same values store nothing. Its CHECKs are NULL-safe (a CHECK that
  evaluates to NULL passes). `alerts.settings_changed` carries field names only, never a time zone
  (it says where Paul lives).
  Paul's feature settings (NS-319, ADR-0035, migrations 0121–0122) are `feature_setting`,
  append-only (a trigger), one
  row per change of one key (a CHECK lists `FEATURE_KEYS` from `packages/domain`, held equal by a
  test; a new key needs a migration), written only through `feature-setting-write.ts`
  (`setFeatureSetting`, `readFeatureSettings`): the newest row per key is current, a null value
  means the environment's starting setting, and the same value stores nothing. Non-secret values
  only (`on`, `off`, a whole number, `0.NN`); `features.setting_changed` carries the key and value.
  The mail poll's cursor (NS-247 slice 2) is `mail_poll_cursor`, append-only, written only through
  `mail-poll-write.ts`: the newest row is current, `since` never moves backwards, and it holds no
  message id, address or subject.
  A company's own mail domains (NS-252) are `company_domain`, append-only (a trigger), written
  only through `company-domain-write.ts`: per company and domain the newest row (`add` or
  `remove`) is current, the source is `paul` (a CHECK), and its composite foreign key keeps the
  company the candidate's own. Never store a domain learned from mail, a job page or ATS metadata
  without Paul's acceptance, and never put a domain in an event or span.
  Suggestions for him to accept (NS-404, migration 0154) are `company_domain_suggestion`: a
  `suggested` row (a domain Gmail vouched for on mail a tag linked) or a `dismissed` row (Paul's
  No), one of each per company and domain ever, append-only (a trigger), written only through
  `company-domain-suggest.ts`. His Yes is never a row here: `answerDomainSuggestion` takes only an
  open suggestion and adds it through `setCompanyDomain` as `paul`. Never let it add a domain that
  isn't one, and never file one without the step's authenticated-sender evidence. Every suggestion,
  mail or site, must be named for the company (`isNamedFor`) and pass `isSharedDomain`; a site one
  comes only from a `jsonld` source. Their events carry ids only.
- The Approval Gate's records (NS-119, ADR-0017) are `approval_request`, `approval_policy_set`,
  `approval_decision`, `approval_undo` and (NS-140) `approval_withdrawal`: append-only
  (triggers), written only through `approval-write.ts` (`requestOfDecision`, NS-211, is its read-only
  decision-to-request lookup for gateways). A withdrawn request is closed: every
  "open", "pending" or "live" check must also exclude it, in SQL (migration 0037) and in code. A
  withdrawal is by `user` (`paul`), `gateway` (`content_changed`) or, since NS-239, `system`
  (`posting_closed`, an `application_package` request only; migrations 0080–0081). Reject reasons and draft text never go into events or spans. Every Gate
  time comes from `northstar_gate_now()`, and Gate functions take no time from their caller; never
  override it outside the PGlite test setup (`src/test/global-setup.ts`). Gate transactions stay
  READ COMMITTED. A rule's `maxPerDay` (NS-326) is counted in the filing transaction under the
  candidate's row lock (today's policy decisions with no undo, by `northstar_gate_now()`), so two
  filings at once can't both pass the limit; `previewPolicy` is the rule check's read-only replay.
  Since NS-352 (ADR-0043) a rule may also approve a prep plan or a follow-up nudge, only when the
  filing write path found it eligible from storage in its own transaction
  (`requestApprovalIfEligible`, exported from `approval-write.ts` only; never from a producer's
  word). Migration 0132's decision trigger refuses a policy decision on any other kind (since
  NS-365, migration 0138, answers are allowed), and its deferred `approval_policy_nudge_check`
  refuses one on an email reply that isn't exactly a nudge to one of the company's own domains;
  keep that pattern equal to `isNudgeBody` (a test reads it from the migration). The deferred
  `approval_policy_answer_check` (0138) refuses one on an answer unless it is a Gate-filed draft
  (`actor = 'system'`) whose stored grounding passes `answer_grounding_ok`, the one SQL grounding
  rule; the Gate's code calls the same function before it files, so keep any change to the rule in
  that function, never in a second copy.
  Since NS-407 (ADR-0050, migration 0155) the built-in "Your profile only" rule approves a
  package whose facts the Gate derived as `profileOnly`, with no policy set (the decision CHECK
  allows a null set for that rule name only), while `agent:profile-send` isn't paused. The deferred
  `approval_policy_profile_check` refuses any other such decision at commit. Keep the rule name and
  the switch name in that SQL equal to `PROFILE_RULE_NAME` and `PROFILE_SEND_SWITCH`
  (`profile-rule-sql.test.ts`). `profileOnly` comes only from the Gate's own derivation
  (`derivePackage`, `fromPaulsDetails`), never from a producer.
  Since NS-552 (ADR-0093, migration 0195) it also needs the package's `site` fact (set only by
  `derivePackage` and the generic facts, from `profileSiteOf` over the stored package) in
  `PROFILE_RULE_SITES`, and that site's switch `agent:profile-send.<site>` on: those switches are in
  `OFF_UNTIL_TURNED_ON`, so no row means off. The Gate, the trigger and the Apply Gateway each
  check it; `profile-rule-sql.test.ts` holds 0195's list and prefix equal to the constants. A
  profile-only package waiting for that reads `site_not_admitted` in `auto-submit-blocker-read.ts`.
  Since NS-564 (ADR-0095) it also stops at each site's own daily limit (`PROFILE_SITE_DAILY_LIMIT`:
  Greenhouse 5, Lever 5, Ashby 2, each at most the 25): `policyApprovalsToday` with a site counts
  today's "Your profile only" decisions whose request's facts name that site, not undone, under the
  same candidate lock (`site_daily_limit`). No migration: the trigger doesn't count, as for the 25.
  Raising a limit needs the site's verified-submit rate and, above 5, the approaching-limit alert.
  Since NS-572 (ADR-0093 item 5) a site trips itself off: `recordNeedsHuman` runs
  `checkProfileSiteBreaker` (`profile-site-breaker.ts`) after its own transaction commits, never
  inside it, so a failing check can't block an ending (its answer and a throw's class go on the
  span). For a "Your profile only" decision it reads the site's newest rule-approved attempts and,
  after `PROFILE_SITE_TRIP_AFTER` unverified sends in a row (1 for the Ashby canary since NS-587;
  steady state may set it back to 2: the constant and the tests that expect one) (`shouldTripSite`, `packages/domain`:
  a press or `outcome_unknown` ending `needs_human`; `submitted`, or a handoff closed
  `mail_confirmed` or `submitted`, resets; a stop before any press is skipped), turns
  `agent:profile-send.<site>` off as `system`. Nothing turns a site back on but Paul, and only
  attempts started after his newest "on" for the site count, so turning it back on starts the run
  over.
  Since NS-408 (ADR-0053, migration 0158) the CHECK also allows a null set for the built-in
  fixed-text kind rules (`BUILT_IN_KIND_RULES`: prep plans, follow-ups, recruiter replies), and
  the deferred `approval_policy_builtin_check` refuses at commit any policy decision of those kinds,
  Paul's own rule's included, on another request kind or while the kind's `agent:auto-*` switch is
  paused. `approval_policy_nudge_check` now takes a policy-approved email reply only in the fixed
  shape of its rule's kind (`approval_policy_rule_kind`: a saved rule's kind from its stored set, a
  built-in one's from its name): a nudge, or a recruiter reply whose sentence is the one for the
  message's current letter (newest `recruiter_regrade`, else `weighted_grade`, else `grade`). Keep
  the names, switches and both bodies equal to the domain's (`builtin-kind-rules.test.ts` reads
  them from the migration), and the code's eligibility (`isEligibleRecruiterReply`,
  `reply-write.ts`) reading the same letter: both, and `readApprovedReplies`, go through the SQL
  functions `recruiter_current_letter` and `recruiter_reply_fits`, so a reply a recruiter rule
  approved is never put in Gmail drafts once Paul's regrade no longer fits it. A built-in prep plan
  decision also needs its `prep_plan_request` row. Tests of Paul's own flow for those kinds pause
  the built-in rules first (`pauseBuiltInKindRules`, `src/test/pglite.ts`).
- The answer bank (GH-59) is `bank_answer`, `bank_answer_citation` and `bank_answer_use`:
  append-only (a trigger refuses UPDATE, DELETE and TRUNCATE), written only through
  `answer-write.ts`. An answer is stored only with a live Gate approval (kind `answer`, subject
  `answer:<id>`, `answerContentSha256`): Paul's, or since NS-365 a rule's, and then only the stored
  draft exactly as filed, never edited. A package that sends a rule-banked answer is found by
  `ruleBankedAnswerPackages` (read-only) and is approved only alone, its answers shown (ADR-0046). The answer text is Paul's words: never copy it
  into events, spans, logs or fixtures.
  Answer drafts (NS-281 slice 3a, migrations 0114–0115) are `answer_draft`, one per Gate `answer`
  request and per bank answer id, append-only (a trigger), written only through
  `answer-draft-write.ts` (`fileAnswerDraft`: the request, through `requestApprovalIfEligible`
  since NS-365, and the insert in one transaction; a draft's `grounding` (migration 0137) is what
  the Gate re-checks against stored evidence before a rule may approve it).
  Its foreign key names the request's id, candidate, kind and content hash
  (`answerContentSha256`), and the application is the candidate's own. The texts are drafted from
  Paul's stories and atoms: never in an event, span or error. Bank one only through
  `bankApprovedAnswer`, which calls `saveApprovedAnswer` (the approval verified again).
  Since NS-341 a row may also hold an answer Paul typed himself (`fileTypedAnswer`): no cites,
  a fresh bank id, and its request filed as `user` by `requestTypedAnswer`, the only path besides
  `editRequest` that files a request as `user` (answers only, never facts; `requestApproval` still
  refuses that actor). `readAnswerDraft` reports it as `writtenByPaul`.
  Paul's edit of a waiting answer (NS-203 slice 6) is `editAnswerDraft`: under the application's
  row lock it withdraws the pending request by `user` and files his text through `fileTypedAnswer`
  (a fresh answer id, so a new subject and no `approval_edit` row), all or nothing. It approves
  nothing, unlike `reviewApplicationAnswer` (#710), which saves and approves together.
  Since NS-374 item 10 (migration 0149) a row may be kind `this_application` (`DRAFT_KINDS`): an
  answer to one application's form question no catalog question matches. Its canonical id is the
  field's own (`FIELD_ANSWER_ID`, `field-` and 16 hex) and it stores the employer's `question`
  (≤ 1,000 characters, no control characters); a CHECK ties the three together. It is never
  rule-approved, never banked (`readApprovedAnswerDrafts` leaves it out; `bankApprovedAnswer`
  refuses it) and read for a package only through `readFieldAnswers`, the application's own
  approved ones. `requestPackageApproval` checks each field its producer names as one (`ownAnswers`) against
  `readFieldAnswers` too, as the generic Gate does: never take an own answer on the producer's word. The question is the employer's text: never in an event, span or log.
- Resilience state (NS-126, ADR-0007) is `dependency_breaker` (one row per dependency, written
  only through `breaker-write.ts`) and `kill_switch` (append-only, written only through
  `kill-switch-write.ts`; the newest row per subsystem is its state, no row means on). Breaker
  events are written only on a change of state and carry the dependency, counts and an error name,
  never a message or URL.
  Worker heartbeats (NS-225 slice 3, migration 0099) are `worker_heartbeat`: one row per candidate
  and queue (a CHECK lists the queues), overwritten every beat, state not history like
  `dependency_breaker` (no trigger), written only through `worker-health-write.ts`
  (`recordWorkerHeartbeat`; `readWorkerHeartbeats`), `last_seen_at` and its age on the database's
  clock (`started_at` is the worker's own clock, read by nothing yet). Queue names
  and times only; no event (a beat every 30 s would flood the feed). Since NS-360 slice 2
  (migration 0134) also `readiness`: a code from `WORKER_READINESS` (`packages/domain`), allowed
  on the `apply-browser` row only by a CHECK, never a path; null when nothing is wrong.
  Since NS-367 (migration 0140) the CHECK also allows `start_failed` and `setting_unreadable`.
  Each background loop's last pass (NS-351 slice 3, migration 0139) is `worker_loop_pass`: one row
  per candidate and loop, overwritten every pass, state like `worker_heartbeat` (no trigger),
  written only through `loop-pass-write.ts` (`recordLoopPass`; `readLoopPasses`, its age in whole
  minutes on the database's clock). CHECKs list `WORKER_LOOPS` (held equal by a test; a new loop
  needs a migration) and the outcomes `ran`, `off`, `failed`. Codes and a time only; no event.
- Dead letters (NS-175, RES-007) are `dead_letter` and `dead_letter_resolution`, append-only
  (triggers), written only through `dead-letter-write.ts`. They hold a kind, a subject id, a
  reason code and an attempt count: never a payload, error message, URL or text (CHECKs enforce
  the shapes). A producer passes its own idempotency key; one resolution per letter. The kind is a
  constant from `DEAD_LETTER_KINDS` (NS-236), never built from data; a new producer adds its kind
  there, with its words in `apps/web/src/dead-letters.ts`.
- The stored read-only Google grant (NS-320, ADR-0040, migrations 0123–0124) is `google_grant`
  (one sealed refresh token per candidate; not append-only, so Disconnect deletes it, but a
  trigger whose function is deliberately not `*_reject_change` refuses every UPDATE and TRUNCATE:
  insert and delete are its only writes) and
  append-only `google_grant_event`, written only through `google-grant-write.ts`. Never put its
  bytes in an event, span, log or error: events carry the grant's row id only. A broken grant is
  never read again (`readSealedGoogleGrant` leaves it out unless Disconnect asks), and only
  packages/gateways' `src/google/` opens one (the boundary test).
  The stored Google write grant (NS-415, ADR-0052, migration 0157) is its twin, never mixed with
  it: `google_write_grant` (insert and delete only, a trigger) and append-only
  `google_write_grant_event`, written only through `google-write-grant-write.ts`, its events the row
  id only, a broken one never read again, opened only by packages/gateways' `src/google/writes.ts`.
  The same migration adds `google_writes`, `gmail_drafts` and `calendar_writes` to the kill
  switches' pattern and CHECK (the last two were named in code but refused, so neither writer's
  switch could be asked).
- Profile settings (NS-141, ANS-001) are `profile_setting`, append-only (a trigger), written only
  through `settings-write.ts`; the newest row per field and qualifier (case-insensitive) is the
  value. Its field list and keyed fields duplicate `FACTUAL_FIELDS` in `packages/profile` (a test
  there checks they agree). Values and qualifiers are Paul's data: `profile.setting_set` carries
  the field and a qualified flag, `answer.factual_used` the canonical id, kind, field and
  confidence, never a value, qualifier or question text.
  Since NS-397 (migration 0144) the field CHECK also lists the seven eligibility fields; a new
  factual field needs a migration widening `profile_setting_field_valid` the same way.
- Paul's contact details (NS-227 slice 3) are `profile_contact`, append-only (a trigger), written
  only through `contact-write.ts`; the newest row is current and the same details store nothing.
  `setContact` checks them with `ContactDetails` (`packages/domain`) and the CHECKs' bounds before
  insert, refusing by field name. Names, email and phone are Paul's data: `profile.contact_set`
  carries the row id and a phone flag only.
  His postal address (NS-391, migration 0145) is `profile_address`, append-only (a trigger),
  written only through `address-write.ts` (`setAddress`, `readAddress`): the newest row is current,
  the same address stores nothing, `PostalAddress` (`packages/domain`) and the CHECKs refuse by
  field name. It is Paul's data: `profile.address_set` carries the row id only, never a place.
- Tailored resumes (NS-146) are `tailored_resume`, one row per version per job, append-only (a
  trigger), written only through `tailor-write.ts`; `readTailorInput` reads the current resume
  import (`kind = 'resume'`), a ready job and (NS-567) `skillEvidence`. The stored resume, validation and score hold Paul's
  lines and the job's requirements: `resume.tailored` carries ids, counts and flags only.
  Since NS-403 a reader that sends a job's resume asks `readUsableTailoredResume`
  (`tailor-usable.ts`): the current import's newest version whose stored `validation.ok` is true,
  unless a later `resume.tailor_refused` event (`recordTailorRefused`, keyed per newest version and
  page) stands, then nothing. Never read "the newest version" for sending. Its `evenIfRefused`
  option (NS-413 slice 2) is only for Paul's own choices page, never for sending.
- Resume audits (NS-190) are `resume_audit`, `resume_audit_suggestion`, `resume_audit_decision`
  (one per suggestion of a run; accepted with a line or rejected) and `atom_line_edit` (Paul's
  line for an atom, from an accepted decision; the newest is the atom's current line),
  append-only (triggers), written only through `audit-write.ts`. `experience_atom.source_quote`
  never changes: `readResumeMaster` (the tailor's and the audit's reader) puts the newest edit in
  its place. Callers run `applySuggestion` (`packages/profile`, CPG-004: no other role's
  employer, title or years) before `decideSuggestion`, which checks only one non-empty line (a
  CHECK refuses control characters). Lines, messages and targets stay in the tables:
  `resume.audited` and `resume.suggestion_decided` carry ids, counts, the kind and the decision
  only.
- Posting liveness (NS-173) is `posting_check`, append-only (a trigger), written only through
  `liveness-write.ts`: one row per attempt (`open`, `closed` or `unavailable`). A job is closed
  only when its two newest answers (unavailable skipped) are `closed`; `readScorableJobs` leaves
  closed jobs out. `job.closed` / `job.reopened` carry the job id and ATS, never a URL or title.
- Job forms (NS-227) are `job_form`, append-only (a trigger), written only through
  `job-form-write.ts`: a new row whenever a job's form differs from its newest one (compared by
  the questions' canonical SHA-256 under a lock on the job row), the newest current. Labels and
  choices are the employer's text, bounded before insert (200 fields, 1,000 characters per text,
  500 choices); `job.form_read` carries the job id, ATS and a count only.
  Since NS-374 item 10 the general filler also keeps its read page there (ats `generic`, with each
  field's `genericKind` and `maxLength`, present only on such rows so an ATS's form hashes as
  before). A reader of a job's form checks its ats: only a Greenhouse form builds a deterministic
  package or offers extra uploads (`extraFileFields`' callers).
- A package's inputs (NS-227 slice 5) are read only through `readPackageInputs`
  (`package-read.ts`, read-only, the candidate's own application). `formSeenBefore` counts only an
  Apply Gateway submission (`apply_submission` finished `submitted`) of another job whose form, as
  read before that submission started, had the same ATS and SHA-256; Paul's own submissions have
  no ledger row and never count. `recordPackageNeedsHuman` (`package-write.ts`) writes
  `package.needs_human` (never an `application.*` type: the feed reads those as status moves) with
  the application id, snake_case reason codes and counts only, keyed by the caller's SHA-256 basis
  so the same inputs record it once, and once more after each newer `application.*` event, keyed
  `…:<basis>:after:<that event's id>` (NS-492: the progress reader drops a stop a move follows). `readPackageRounds` (slice 6) counts the application's
  package rounds from its own `application:<id>:package:<packageId>:package_ready` move keys
  (read-only) and gives the newest round's package id.
  An application package goes to the Gate through `requestPackageApproval`
  (`package-approval.ts`, NS-213), which derives its facts from storage (`readPackageInputs`) and
  verifies each bank claim against the newest banked text (a `{company}` slot only with an
  `isSafeCompany` name); the package must name the job's own posting, contact and newest tailored
  PDF. New package producers use it. Since NS-249 `requestApproval` refuses any caller's facts;
  only `requestPackageApproval` passes the facts it derived, through `requestApprovalWithFacts`
  (exported from `approval-write.ts`, never from the index). Tests that need an auto-approvable
  package use `src/test/package-fixture.ts`. Since NS-249 slice 3 the Gate also derives which
  question a verified answer belongs to and its exact/high split from the stored form label
  (`labelReuse` and `weakerReuse` in `packages/domain`): a claim counts no more than that
  reading; exact wording needs an `isSafeCompany` name, and a label with invisible, modifier or
  Greek/Cyrillic characters is `new`. Since NS-277 high confidence also needs every word of the
  label to be known (`isKnownWording`: the canonical wordings, a safe company name, `KNOWN_FILLER`).
  Since NS-278 a company name counts for reuse only through `isReuseCompany` (at most 3 words and 40
  characters) and only as the whole name where the label writes it, at most as many times as a
  wording has `{company}` (none for a question without the slot). Its contact email may be Paul's stored address or that address tagged with the
  application's own `mail_tag` (`readApplicationTag`, NS-248), never another application's tag.
- Stored packages (NS-192) are `application_package`, one per `application_package` Gate
  request, append-only (a trigger), written only through `storePackage`, by `requestPackageApproval`
  or (NS-203 slice 4) `editPackage`, in the same transaction as the request (a replay stores
  nothing). Its foreign key names the request's id,
  candidate, kind and content hash, as `reply_draft`'s does. The package holds Paul's contact
  details and answers: read it only through `readHandoffPackage`, which re-verifies the approval
  and the hash (since NS-411 `readHandoffFill` too, which also reads a generic row behind an open
  handoff the same way and gives only its labelled first-page text, list and radio values), or (NS-242) `readDecisionPackage`, the submission activity's reader, which checks
  the hash and application it is given and leaves the approval to the Apply Gateway (since NS-316
  slice 8c it reads a `generic_application_package` row the same way, by `genericPackageSha256`), or (NS-203
  slice 5) `readPackageAnswers`, the Queue's reader, which gives each filled field's form label,
  value and whether it is editable, never the contact, files or apply URL, or (NS-318)
  `readPackageResume` (`package-resume-read.ts`), the Queue's resume reader, which takes only the
  package's resume SHA-256 and gives that stored PDF, the job's tailored version naming it and the
  import's line count (since NS-413 also the import's lines by atom id as of the version's time, its roles and the stored
  check's `ok`; `readJobResume` gives the same for a job's usable version); never copy it into an
  event, span, log or error.
  An Oracle site's package (NS-391 slice 4) is a generic one with an `oracle` part: the Gate makes
  its tenant (`oracleTenantOf` of the apply URL) and its e-signature (Paul's stored name) itself,
  keeps its settings to `oracleSettingAllowed`, refuses an Oracle apply URL without the part, and
  since slice 4c `missingPackages` treats it like any other generic package. `readGenericPackageView` gives its signature (slice 4b-1) and `readGenericTickContext`
  says it is Oracle's, so nothing but `oracleSettingAllowed` settings is offered for a tick.
  Its address parts (slice 4b-2, `{ source: "address" }` keys) are resolved from
  `readPackageInputs`' `address` (`readAddress`) exactly, and only on a package with the `oracle`
  part: never let another package carry one, and the view names a part, never its value.
  General form filler packages (NS-316 slice 5, ADR-0034, migrations 0125–0126) are `generic_application_package`, one
  per `application_package` Gate request whose package is generic, append-only (a trigger), with
  the same foreign key to the request's id, candidate, kind and hash and a CHECK that its `ats` is
  `generic`, written only through `requestGenericPackageApproval` in the request's transaction. It
  is a table of its own so the readers above, but for `readDecisionPackage` (slice 8c), never
  parse a generic package: they see a generic request as having no stored package. It holds Paul's contact and answers like
  `application_package`; never copy it into an event, span, log or error. Readers that ask for
  an application's newest round look in both tables: `readPipelineWork` and
  `readMissedRounds` count a generic newest round (NS-316 slice 8c), `readPackageSignals` relays
  its decisions, `requeueTurnedDown` / `canPrepareAgain` read across both, and (#794) `readQueueNames`
  names a generic request from its row's application id (never the package body). Posting
  closure (`withdrawClosedApplications`) also closes a generic row's request. `missingPackages`
  lists the package requests with neither an `application_package` nor (since NS-336) a
  `generic_application_package` row, so the Queue never approves one Paul can't see. A generic
  package is read for the Queue only through `readGenericPackageView` (`generic-package-read.ts`),
  which gives the apply URL's host only (ADR-0034 item 5) and the account's mode only, names a
  contact detail or the resume instead of giving its value, and never gives the full apply URL,
  locators or the account's email; `genericPackageSites` gives each one's host (null when it can't
  be shown, never a throw) and account mode for the card, since NS-322 `missingPackages` treats
  one with an account step like any other stored generic package (the card words the step), and `readPackageResume` finds its
  resume. Since NS-162 slice 3a Paul's tick of later-page values is the one other write:
  `tickGenericLaterValues` (`generic-package-tick.ts`) stores the edited package behind the
  request `editRequest` files, in the same transaction; `readGenericTickContext` is its
  server-side reader (since slice 3c also the bank and the company, for banked answers to tick).
- Stored files (NS-227, slice 2) are `stored_file`, append-only (a trigger), one row per candidate
  and SHA-256, written only through `file-write.ts` (`storeFileIn`, inside the caller's
  transaction; `saveTailoredResume` and, since NS-390 slice 2a, `setCoverLetter`). CHECKs make the hash the bytes' own
  (`sha256(bytes)`), the type `application/pdf` and the size 1 byte to 5 MiB. A new
  `tailored_resume` version names its PDF in `pdf_sha256` (a foreign key; null on older versions).
  The bytes are Paul's resume: events carry the hash and size only. `readStoredFile` serves the
  Apply Gateway's `readFile` and (NS-318) the Queue's `readPackageResume`.
- Job embeddings (NS-129 slice 2, ADR-0033, migration 0111) are `job_embedding` (a new row whenever
  a job's text SHA-256 differs from its newest, under the job's row lock, so the newest per job and
  model is current even after a text goes back to an earlier one; CHECKs pin the model to
  `text-embedding-3-small` and 512 dimensions and refuse a zero vector) and `job_duplicate_suggestion` (one per candidate,
  pair and model, `job_a < job_b`, similarity 0–1), append-only (triggers), written only through
  `job-embedding-write.ts`. Composite foreign keys keep both jobs the candidate's own. A vector is
  of employer text only, and its text is never stored (the SHA-256 is). A suggestion never merges,
  edits or deletes a job. `job.duplicate_suggested` carries ids and the similarity; its feed line
  is a fixed-word `reason`. Storing a vector writes no event.
  Paul's "Not the same job" (NS-284 item 3) is `job_duplicate_dismissal`, one per suggestion,
  append-only (a trigger), written only through `dismissDuplicateSuggestion`; an insert trigger
  (not a foreign key, which would change the suggestion table's TRUNCATE refusal) keeps the
  suggestion the row's candidate's own. `listDuplicateSuggestions` leaves dismissed pairs out, and
  `job.duplicate_dismissed` carries ids only.
- LLM spend (NS-176, ADR-0021) is `llm_spend`, append-only (a trigger), written only through
  `spend-write.ts`: a route name and micro-dollars per reply, never a prompt, input or output.
  `readLlmSpend` sums by the UTC day and month, leaving out `STRANGER_ROUTES` (NS-540: the
  public preview), so strangers never push Paul's sums to a pause; never add one of his routes.
  So Health's total leaves the preview out while its per-route list still shows it.
- One agent at a time changes this package's schema or migrations (ADR-0016): parallel agents
  renumbering migrations caused replacement PRs. Before adding a migration, merge the latest
  `main` and generate it then.
- The feed and health views (NS-125) are read-only: `readFeed` (`feed-read.ts`) and
  `readSystemHealth` (`health-read.ts`). Since NS-360 `readSystemHealth` also reads the stored
  Google grant's status (`readGoogleGrantStatus`, never its bytes). Feed text comes only from `feedLine` in
  `packages/domain`, which shows shape-checked payload fields and, for types without a template,
  the event's `reason`. So keep `reason` a plain sentence with no names, ids, URLs or secrets, and
  give a new event type a template in `feed.ts`, or (like the fresh-job alerts, NS-163) a
  `reason` built only from numbers and fixed words.
  Since NS-432 `readFeed`, `readFeedAfter` and `readApplicationTimeline` leave out
  `FEED_HIDDEN_TYPES` (`feedShown`): a handoff's opening repeats its submission's stop line.
  Names (NS-189) are read at display time only: `readFeedNames` maps `job:<id>` and
  `application:<id>` aggregates (since NS-318 slice 2a also `apply_submission:<id>` and
  `approval:<id>`, through the submission's or the package's or answer draft's application) to the
  candidate's own job title and company, with the job's id for grouping (the API hashes it). `readQueueNames`
  (`queue-names-read.ts`, NS-296 slice 2b) does the same for waiting Queue requests, reaching each
  one's application through its own stored row (package, answer draft, reply draft and mail link,
  prep plan and interview), read-only and candidate-scoped. Never copy them
  into an event, a `reason` or a span (its span carries a count only).
  The run inspector (NS-154) is `readRun` (`run-read.ts`), read-only: one candidate's events
  with the same `traceId`, lines from `feedLine`, and `payload.call` copied field by field
  (`pickCall`), never spread. Write an LLM call into an event only as the gateway's `CallRecord`.
- The submission ledger (NS-120) is `apply_submission` and `submission_proof`, written only
  through `apply-write.ts`. A trigger lets a submission row finish only once, and proof is
  append-only. `listStaleClaims` reads the claims in progress past `CLAIM_STALE_AFTER_MS` by the
  database clock, and `listHalfClosedClaims` (NS-177) the `outcome_unknown` rows whose
  application is still `awaiting_approval` or `submitting`. `listHalfFinishedClaims` (NS-376)
  reads the ended rows (submitted, or needs_human but for `outcome_unknown` and `status_conflict`)
  whose application is still `submitting` by that claim's own move (its newest status move carries
  the gateway's key), with `submittedVia` from the decision, at most 50. A composite foreign key keeps a
  row's application within its candidate; `claimSubmission` takes its cap and gap only as `ApplyLimits`
  (`apply-config.ts`). Its events carry ids, the ATS and reason codes, never field values, URLs
  or HTML.
  Since NS-549 (ADR-0088) `apply_submission.submitted` also carries `proof: "dom"`, and a mail
  clearing's `handoff.resolved` `proof: "mail"`: the signal that proved the send, a code only.
  Since NS-389 (migration 0143) `apply_submission_press` is one row per submission that pressed
  submit or may have, append-only (a trigger), the claim the candidate's own (a composite foreign
  key), written only through `recordSubmitPressed` while the claim is `in_progress`. The
  migration backfilled one for every earlier submission (doubt counts). The cap and gap count a
  row only when it is in progress, pressed, submitted or `outcome_unknown` (`countsForPacing`);
  `AtsBusy`, requisition dedupe and the idempotency key still see every row. Never count a stop
  that has no press row, and never let a press be cleared.
  Since NS-316 slice 6 (migration 0127) `ats` may also be `generic` (`SUBMISSION_ATS`): a generic
  claim's requisition is `generic:<jobId>:<host><path>`, the job read from the candidate's own
  application inside the claim, so one job's form goes once and jobs sharing an apply page stay
  apart. Pacing stays per `ats`, so one generic submission at a time across all hosts.
  Its proof is read for the page only through `readSentApplication` (`sent-read.ts`, NS-327,
  read-only, the candidate's own application and its `submitted` row), whose one caller, the API's
  `GET /applications/sent`, words it field by field.
  What the browser saw when a submission stopped (NS-358, migration 0136) is
  `submission_diagnostic`, one per submission, append-only (a trigger), written only through
  `recordDiagnostic` (`apply-write.ts`) for a `needs_human` row whose reason is the trace's own,
  under the submission's row lock. CHECKs hold the steps to `DIAGNOSTIC_STEPS` and
  `DIAGNOSTIC_OUTCOMES` codes and the screenshot to a hash of its own bytes within 5 MiB. The
  screenshot can show Paul's typed details: read it only through `readDiagnostic` (the
  candidate's own application) and never put a byte of it, or the trace, in an event, span or log.
  `@northstar/db/testing` exports the PGlite test helpers to other packages' tests.
- The credential vault (NS-122, ADR-0010) is `vault_secret` and `vault_access`, append-only
  (triggers), written only through `vault-write.ts`. It holds sealed bytes only: never put a
  plaintext, key or sealed byte in an event, span, log or error. `openSealedSecret` checks the
  `vault` kill switch and that the decision is a live approval, and records the access, in the
  same transaction before handing a row out. Only `vaultAccess` is exported; sealed rows never
  leave `vault-write.ts`.
  Since NS-182 (ADR-0024) Paul's reveal is `revealSealedSecret` only: one transaction that
  files a `vault_reveal` (by `system`), approves it for Paul (effective at once, migration 0057)
  and records one access by `user` for `reveal_to_user`. Never request, list or decide a
  `vault_reveal` anywhere else; `openSealedSecret` refuses that actor, purpose and kind, and the
  database pairs `user` with `reveal_to_user` only and lets a reveal decision open once. Since
  NS-246 (migration 0095) the database also ties a reveal decision to `reveal_to_user` and
  `reveal_to_user` to a reveal decision, and refuses any withdrawal of a reveal.
  Since NS-322 slice 3c an account step opens only through `openAccountSecret`: it takes the run's
  claim id, never a decision id, and opens only while that claim is live (in progress, unfinished,
  younger than `CLAIM_STALE_AFTER_MS` by the Gate's clock, held `FOR SHARE`), its decision is a live
  approval, and the decision's `generic_application_package` row is for the claim's application and
  names the tenant; it records the access under that decision for `sign_in` only. Never let an
  account step open under a caller's decision id. `beginAccountCreation` refuses a start past
  `MAX_NEW_TENANTS_PER_DAY` a UTC day, counted under a per-candidate advisory lock taken after the
  tenant's row lock (keep that order).
  Since slice 3d-1 an account step also seals only through `storeAccountSecret`, bound the same way
  (never `storeSealedSecret` under no claim), and reads through `readAccountTenant`,
  `countAccountsStartedToday` and `hasTenantSecret` (read-only; a yes or no, never a row or byte).
  Since #794 the API's `GET /accounts` also reads `hasTenantSecret`, for that yes or no only.
  `claimLive` (tenant-write.ts) and `liveClaim` (vault-write.ts) are one rule written twice:
  change them together.
- The positioning thesis (NS-127, stored since NS-155) is `positioning_thesis` and
  `positioning_thesis_atom`, append-only (a trigger), each version citing at least one atom (a
  deferred trigger), written only through `thesis-write.ts`, which also requires the atoms to be
  from the current resume import (in code, not in the database). The text
  is Paul's words: its `thesis.approved` event carries the version and atom count only, never the
  text. Callers run `checkThesis` (`packages/profile`) before saving.
  Since NS-324 slice 2c the app's `POST /profile/thesis` runs `thesisProblems` before
  `saveApprovedThesis`, as `profile thesis set` does.
- Independent work (NS-196, DX-010) is `independent_work_set` (a version per stored file, with
  its SHA-256), `independent_work_entry` and `independent_work_line`, append-only (triggers),
  written only through `independent-work-write.ts`; the newest version is current and the same
  content stores nothing. Titles, lines and links are Paul's words: `independent_work.set`
  carries the version and counts only.
  Since NS-231 slice 5 (migration 0092) CHECKs added `NOT VALID` refuse the invisible characters
  `parseIndependentWork` refuses, listed by code point (Postgres regexes have no `\p{Cf}`); a test
  in `packages/profile` (`independent-work-db.test.ts`) checks they cover every one the parser's
  `INVISIBLE_IN_WORK` matches, so a change to that pattern needs a new migration.
  Since NS-324 slice 2a the app's `POST /profile/work` stores only what `parseIndependentWork`
  reads back from the list written in the file's format, through `setIndependentWork`.
- Growth (NS-210, GRW-001…004) is `growth_track_set` and `growth_track` (a version per tracks
  file), `growth_touch`, `growth_settings` (newest wins) and `growth_plan` (one per Monday-start
  week), append-only (triggers), written only through `growth-write.ts`. Track keys, names and
  next actions are Paul's words: `growth.tracks_set`, `growth.touched` and `growth.planned` carry
  versions, counts, row ids and the week only.
  Since NS-214 also `growth_check_in` (one per candidate and client idempotency key; minutes and
  an optional percent, never free text) and `growth_review` (one per Monday-start week, track keys
  and minutes), append-only, through `growth-write.ts` (`recordCheckIn`, `readCheckIns`,
  `saveWeekReview`, `readWeekReview`, `readWeekPlan`). A track's last touch is its newest touch or
  check-in. `growth.checked_in` carries the row id and minutes, `growth.reviewed` the id, week and
  two counts.
  Since NS-232 also each track's `goal` and `done_when` (nullable; 1–300 characters, no control
  characters) and append-only `growth_milestone` (per track row: position 0–19, title, optional
  `done_on`; the same-candidate foreign key), stored with the version in one transaction. The
  version's hash covers them only when given, so an older file isn't stored again. They are
  Paul's words: no event, span or error carries them.
  `readGrowthKeysEverUsed` (NS-324, read-only) lists every key any version, touch or check-in
  used, so the app never gives a new track a key whose time it would inherit.
- Reply drafts (NS-237) are `reply_draft`, one per Gate request (`email_reply`), append-only (a
  trigger), written only through `reply-write.ts` (`fileReplyDraft`: `requestApproval` and the
  insert in one transaction; `readReplyDraft`). Its foreign key names the request's id, candidate,
  kind and content hash (`approval_request_id_kind_content_unique`). It holds the recipient address, subject, thread headers
  and body Paul approves (CHECKs refuse control characters in headers), plus cites and follow-ups.
  The body and recipient never go into an event or span: `approval.requested` is the feed line.
  Paul's edits (NS-203) go only through `editReplyDraft`, which stores the new draft behind the
  request `editRequest` files. `approval_edit` (append-only, one row per old and per new request,
  both the candidate's) links an edited request to the one it replaced; a trigger checks Paul
  withdrew the old one and that both share kind and subject. Write it only through `editRequest`.
  Since NS-203 slice 4 (migration 0106) an `application_package` is editable too, only through
  `editPackage` (`package-edit.ts`): its facts are derived again by `derivePackage` with no bank
  claims, and the edited package is stored behind the new request with `storePackage`.
  `editRequest` refuses a package without those facts and a reply with any.
  The Gmail draft writer's ledger (NS-237 slice 6) is `reply_draft_claim` (one row per attempt,
  candidate and decision) and `reply_draft_record` (one per decision), append-only (triggers),
  written only through `reply-ledger-write.ts` (`claimDraft` under a per-decision advisory lock;
  `recordDraft`, which refuses a different second id). Since NS-428 (migration 0163) both claim
  ledgers take a `round` (Paul's Try again count) and allow `claimBudget` claims, attempts 1–10,000.
  Ids and times only; `reply.draft_created`
  carries the decision and draft message ids, and its feed line is a fixed-word `reason`.
  `readApprovedReplies` (`reply-approved-read.ts`, NS-281 slice 1) is `funnel drafts`' read-only
  list of what to write, by `readApprovedPrepPlans`' rule: `email_reply` requests with a stored
  `reply_draft` whose newest live decision is an approval past its undo window by the Gate's clock,
  not undone, the request not withdrawn, and no `reply_draft_record` for that decision. Ids only,
  at most 50.
  `readNudgeCandidates` (`nudge-read.ts`, NS-237 slice 3) is the follow-up nudge check's
  read-only reader: applications in a nudge stage, their last move, newest linked message the
  company's own domain vouched for (`verified_by = 'company'`, NS-345) and whether a `reply_draft` is filed for it; ids and times only.
  Since NS-428 it also gives `heldBy`: newer linked mail from any sender sorted as anything but
  `NUDGE_AFTER_KINDS` (or unsorted and received within `PENDING_HOLD_DAYS`), or an open status
  proposal other than a confirmation (`readApplicationsWithOpenProposals`, no limit), holds it.
- Mail tags and links (NS-158) are `mail_tag` (one tag per application or tenant, never reused)
  and `mail_link` (one decision per Gmail message: linked by a step, or queued with a reason),
  append-only, written only through `mail-link-write.ts`. They hold Gmail ids, tags, steps and
  reasons: never an address, subject, sender or body. A link never changes an application's
  status; `sender_verified` is what a later automatic change must require (INB-011).
  Paul's choice on a queued message (NS-262) is `mail_link_decision` (`linked` with one of his
  applications, or `dismissed`), one per message, append-only, written only through
  `decideQueuedThread`. Reads that ask where a message belongs take
  `coalesce(mail_link.application_id, mail_link_decision.application_id)`, and the queue leaves out
  decided messages. A decided link is never sender-verified, and `readLinkedThreads` (matchMail's
  thread step) never counts it.
  Recruiter grades (NS-238) are `recruiter_grade`, append-only (a trigger), one per candidate and
  Gmail message (`recordRecruiterGrade` checks the message's `mail_link` first), written only through
  `recruiter-grade-write.ts` (`recordRecruiterGrade`, `readRecruiterGrades`). A CHECK keeps the
  reasons to the fixed list `RECRUITER_GRADE_REASONS` (`packages/domain`), never email text; `recruiter.graded`
  carries the message id, grade, confidence and reasons, and its feed line is its fixed-word
  `reason`. Since NS-238 item 3 slice 3 (migration 0107) a grade may also carry its weighted part
  (`weighted_grade`, `weighted_points`, `weights_position`: all or none, within 2 points of
  `points`, a CHECK): `grade` and `points` stay the grader's own, which learning reads; readers
  that show a letter take Paul's regrade, else `weighted_grade`, else `grade`.
  Mail classifications (NS-261) are `mail_classification`, append-only (a trigger), one per
  candidate and Gmail message (`recordMailClassification` checks the message's `mail_link` first,
  not a foreign key, as for `recruiter_grade`), written only through
  `mail-classification-write.ts`. CHECKs keep the kind, stage signal and review reason to their
  fixed lists and the shape consistent; never store the classification's company, role or
  requisition, a subject or an address. Outcome `skipped` (NS-271) is verification mail left alone:
  no kind, stage, reason or prompt version, decided by `rules`. A reader that wants kinds reads
  `classified` rows only; never store anything about the code or link (VER-005).
  `readInboxCreditReport` (`origin-write.ts`, NS-248 item 2, INB-010) is their read-only credit
  report: per origin bucket (the same `originBucket` as `readCreditReport`), applications that
  reached replied, screen and interview, from `classified` rows whose message belongs to the
  application by `coalesce(mail_link.application_id, mail_link_decision.application_id)`. Counts
  only.
  `readUnclassifiedMail` and `countUngradedRecruiterMail` (`mail-loop-read.ts`, NS-238 item 1) are
  `funnel inbox`'s read-only readers: recorded messages with no classification and no dismissal,
  newest first, classified recruiter mail with no grade (counted, and since slice 2 listed newest
  first by `readUngradedRecruiterMail`), and which given messages are recorded
  (`readRecordedMessageIds`); ids and counts only. `readReplyCandidates` (NS-238 item 2's caller)
  lists graded recruiter mail since a date with no `reply_draft` ever filed (`NOT EXISTS`: an
  edit leaves several), not dismissed and not F by Paul's newest regrade, else the stored grade;
  ids and the letter only.
  Emails that move a status (NS-321) have no table: `mail-status-write.ts` reads sorted emails
  that belong to an application (`readMailStatusCandidates`, oldest first, not dismissed, none of
  their keys stored, only those whose kind can still move the application's status:
  `MAIL_MOVABLE_FROM`; since NS-428 received in the window or sorted in it within
  `LATE_SORT_EXTRA_DAYS` more), stores a proposal as one `mail.status_proposed` event
  (`recordMailStatusProposal`) and moves through `transitionApplication` (`moveByMail`, reason
  code `mail_verified` by `system` or `mail_confirmed` by `user`). One email, three keys:
  `mail:<gmail id>:status` (the move, by itself or confirmed), `:status_proposed` and
  `:status_dismissed` (spelled once, `KEY_SUFFIX`, for the code and the reader's SQL); never reuse
  the move's key for another event. Ids, the kind and statuses
  only. Paul's decision (slice 2) goes only through `decideMailStatusProposal`, which locks the
  application's row and checks the move and dismissal keys under it before it writes either;
  `readOpenStatusProposals` lists proposals whose move the state machine still allows from the
  status now (`MAIL_MOVABLE_FROM`, in SQL before the limit), with the status each was filed at, so
  an email's news is never dropped while it could still apply; a confirm moves only from the status
  Paul saw (`seenStatus`), else `NoLongerApplies`. Since NS-335 (migration 0131) `mail_link`
  also stores `verified_by` (`company` or `ats`; null for none and for every link stored before
  it; a CHECK allows a code only on a verified sender), written by `recordMailLink` and read by
  `readMailStatusCandidates`: only `company` lets an email move a status by itself. It never goes
  in an event.
  `readDeadLetterKeys` (NS-238 item 1) gives one kind's letters with their resolution, for a
  producer that passes over what it gave up on until Paul retries it.
  `readLinkCandidates` (NS-223) is their read-only candidates reader: applications not in a
  terminal status, with their creation time and the job's and sources' ATS names, never a name or
  address.
  Paul's regrades (NS-238 item 3) are `recruiter_regrade`, append-only, one row per change of his
  letter (the newest per message is current), written only through `regradeRecruiterMessage`,
  which checks the message's `recruiter_grade` first. Letters and ids only.
  What grading learned from them (NS-238 item 3 slice 2) is `recruiter_weight`, append-only, one
  version per change (the highest `position` is current), written only through
  `refreshRecruiterWeights` inside the regrade's transaction. Reason codes and whole numbers only
  (CHECKs: the adjustable reasons, −2…2 and never 0, one adjustment per entry).
- Detected interviews (NS-240 slice 2, CAL-002) are `interview_detection` (one row per candidate,
  calendar event id, application and version, 1–10 by a CHECK; the highest version is current;
  writers lock the candidate row first; at most 50 new rows a day per candidate;
  a composite foreign key keeps the application the candidate's own) and `interview_decision` (one
  `confirmed` or `dismissed` per detection, checked in the transaction, not a foreign key),
  append-only (triggers), written only through `interview-write.ts`. Times, the format and a count
  only: never a title, description, address or name in a row, event or span. A decision never
  moves an application's status.
  Proposed prep (NS-241 slice 1, CAL-003) is `interview_prep_proposal` (one per detection, only
  for a current one Paul confirmed, checked under the same candidate lock) and
  `interview_prep_block` (its blocks, `prep` or `warm_up`, times only; a composite foreign key keeps
  the proposal the candidate's own), append-only (triggers), written only through
  `interview-prep-write.ts`. Code plans the times from the stored interview; the caller passes busy
  time, working hours, time zone and the clock. Never a time zone in a row, event or span:
  `interview.prep_proposed` carries ids and counts only.
  Since NS-412 (migration 0156) a prep block also stores its reason code and a proposal why prep or
  the warm-up couldn't be placed (CHECKs list the planner's codes from `packages/domain`; a new
  code needs a migration). `readPrepPlanView` reads them beside the stored plan: never add them to
  what `prepPlanContentSha256` covers, or every filed plan's hash changes.
  Prep plans (NS-241 slice 4, ADR-0031, migration 0104) are `prep_plan_request` (one per
  `prep_plan` Gate request and per proposal, filed only by `requestPrepPlanApproval` in the same
  transaction as the request; its foreign key names the request's id, candidate, kind and hash),
  and the Calendar writer's ledger: `prep_write_claim` (one row per attempt, under a per-candidate
  advisory lock, so one prep write runs at a time per candidate), `prep_write_record` (one per
  decision; a different second record is refused) and `northstar_calendar` (one calendar id per
  candidate). All append-only, written only through `prep-plan-write.ts` and
  `prep-ledger-write.ts`. Ids, versions, counts and times only; `calendar.prep_written` and
  `calendar.created` have fixed-word `reason`s and never hold the calendar id.
  `readApprovedPrepPlans` (`prep-plan-read.ts`, NS-241 slice 5) is `funnel prep`'s read-only list
  of what to write. It lists `prep_plan` requests whose newest live decision is an approval past its
  undo window by the Gate's clock, not undone, the request not withdrawn, and no
  `prep_write_record` for that decision. Ids only, at most 50. `readPrepPlanView` (slice 6), the
  Queue's read-only view of one plan, gives the filed-for interview's times, the blocks' kinds and
  times and a `rescheduled` flag: never the event id, calendar id or hash.
- Career DNA reports (NS-130 slice 4, DNA-008) are `career_dna_report`, one row per version per
  candidate (the highest is current), append-only (a trigger), written only through
  `career-dna-write.ts` (`saveCareerDnaReport` locks the candidate row and stores a version only
  when the snapshot's SHA-256 differs from the newest). A row is a snapshot of scores and cited atom
  and story ids, checked by `CareerDnaSnapshot`: never atom or story text or the report's
  sentences. `career_dna.saved` carries the row id, version and a dimension count only.
- The Career DNA share card (NS-525, ADR-0081, migration 0189) is `career_dna_publish_request`
  (append-only, one per `career_dna_publish` request: the allow-listed view Paul approves),
  `career_dna_link` (the frozen view and only its token's SHA-256; a guard trigger allows one
  revoke and nothing else, and an insert check needs Paul's own live approval of exactly that view,
  locking the request and decision first) and `career_dna_link_views` (a count only, from 0 up).
  Written only through `career-dna-publish-write.ts` (a boundary test): `requestCardPublish` files
  through `requestCardApproval` (as `user`, one request per click key), `publishCard` rebuilds the
  view from storage and calls `verifyApproval` before minting a token (returned once, never stored
  or logged, never in an event, span or error), at most `MAX_PUBLISHES_PER_DAY` by the Gate's clock,
  and `revokeCardLink` is never refused. Turning `share_card` off revokes in `setFeatureSetting`'s
  own transaction. `requestApproval` refuses the kind, `decideApprovals` refuses it in a batch
  (`NotAlone`), and the approval pushes leave it out. Events carry ids, the report version, the
  choices and a reason only.
  `readCardStatus` (the share panel: the live link's time, views and whether it is out of date;
  an approval ready to publish; a waiting request) and `readCardRequestView` (To approve's preview
  of one of the candidate's own requests, parsed strictly) are read-only.
- Company snapshots (NS-283 slice 2, CAL-005, migrations 0116–0117) are `company_snapshot`, one
  row per version per company (the highest is current), append-only (a trigger), written only
  through `company-snapshot-write.ts`. `saveCompanySnapshot` locks the company row, reads the
  company's jobs itself (`readSnapshotJobs`) and runs `checkSnapshot` against them, so every stored
  line quotes a stored job or the site page the caller read; a site page must be https on one of
  the company's `company_domain`s or its `www.` name. Only the page's URL and the SHA-256 of its
  text are stored, never the text, and only when a line quotes the page; the hash is of the read
  that stored the version (a later read with unchanged quotes stores nothing). Cites are `job` or
  `site` only. `company.snapshot_saved`
  carries ids, the version and counts: never a quote, title, company name, domain or URL.
- Verification windows (NS-151) are `verification_window`, `verification_window_restart` (one
  per window), `verification_window_close` (one per window) and `verification_used_message` (one
  per candidate and Gmail id), append-only (triggers), written only through
  `verification-write.ts`. Every race is a unique constraint, and restart and close lock the
  window row first; a close refuses when the window was restarted after the caller read it
  (`seenResent`). They hold names, domains, hosts, times and Gmail ids: never a code, link,
  subject, body or sender address. Their events carry the window id, tenant, ATS, purpose and
  outcome only.
- Web push (NS-193, ADR-0032, migration 0108) is `push_subscription` (a browser's endpoint and
  keys; live while it has no removal), `push_subscription_removal` (one per subscription, `user`
  or `gone`), `push_notification` (one claim per candidate and item key, before any push) and
  `push_notification_result` (one outcome per claim), append-only (triggers), written only
  through `push-write.ts` and (slice 3) `push-notify-write.ts`: `claimHandoffNotification` takes a
  handoff's one claim under its row lock (the lock `resolveHandoff` takes) and refuses a resolved
  one, `recordPushResult` records the outcome once with a fixed-word `reason`, and
  `readStalePushClaims` reads claims past their lease by the Gate's clock. Never claim twice or
  re-send a stale claim: at most once. Since NS-199 item 1 (migration 0109) a claim may also be a
  fresh-job alert's (`job_fresh_alert:<job id>:notify`, `claimFreshJobNotification`, only when the
  candidate's `job.fresh_alert` for that job exists), and `readFreshAlertsToNotify` reads only
  `job.fresh_alert` events from the last hour by the Gate's clock, never a held one. Since NS-204
  slice 2 (migration 0110) a claim may also be a waiting request's
  (`approval_request:<request id>:notify`, `push-approval-write.ts`): `readApprovalsToNotify` uses
  `listPendingApprovals`' rule (no live decision, not withdrawn, never a reveal) and also leaves
  out the request an `approval_edit` names, any Paul filed himself (actor `user`: a typed or edited
  answer, NS-203 slice 6) and any filed over `APPROVAL_PUSH_WINDOW_HOURS` (24)
  ago by `northstar_gate_now()`, `claimApprovalNotification` re-checks it under the
  request's row lock (`claimApprovalNotifications` takes an overflow push's set all or nothing,
  locking the rows in id order), and `recordApprovalPushResult` checks each claim's key and records one push for every claim it covered
  (an overflow push covers many) with one event. Since NS-374 item 23 (migration 0147) a claim may
  also be an application Northstar sent (`application_submitted:<application id>:notify`) or a
  company's reply (`mail_reply:<mail_classification id>:notify`), read and claimed only through
  `push-event-write.ts`: the `application.submitted` event with `submittedVia` `auto` or
  `approved`, or a `classified` answer kind on the candidate's own application (the link step's or
  Paul's link, never a dismissal), each within 24 hours by `northstar_gate_now()` (a reply both
  received and sorted in it), the claim checking the same rule again. Since #794 (migration 0153)
  also a company confirming an application (`application_confirmed:<application id>:notify`,
  `readConfirmedToNotify` and `claimConfirmedNotification` there): the inbox run's
  `application.confirmed` by `system` with reason code `mail_verified`, or its
  `mail.status_proposed` toward `confirmed` that Paul hasn't decided (no dismissal, no later move),
  within 24 hours, once per application; never Paul's own `mail_confirmed`, and the attention push
  leaves such a proposal out so one email gives one push. Since its last part
  (migration 0152) a claim may also be an event that needs Paul
  (`attention_event:<domain_event id>:notify`), read and claimed only through
  `push-attention-write.ts`: a dead letter other than `push.notify`, `mail.status_proposed`,
  `package.needs_human` other than `apply_by_hand`, or `google.grant_broken`, within 24 hours by
  `northstar_gate_now()`. One push's events are claimed together under a per-candidate advisory
  lock, never within `ATTENTION_PUSH_GAP_MINUTES` of the newest such claim (by `now()`, which
  stamps claims), and `recordAttentionPushResult` records one event on `candidate:<id>`. The endpoint must pass `endpointAllowed` (`packages/domain`) before it
  is stored. Never put an endpoint, key or a push's words in an event or span: events carry row
  ids only.
- Human handoffs (NS-121) are `apply_handoff` (one per submission a challenge or another stop for Paul stopped, with its
  https apply URL) and `apply_handoff_done` (one outcome per handoff, `submitted` or `gave_up`),
  append-only (triggers), written only through `handoff-write.ts`: `openHandoff` inside
  `recordNeedsHuman`'s transaction, `resolveHandoff` for Paul. Their events carry ids, the ATS,
  the reason and the outcome, never the URL. Since NS-192 slice 3 `recordHandoffPrefill` writes
  `handoff.prefilled` (by `user`; the application id, ATS and the package's field count, never a
  value; keyed per grant, so a replay stores nothing; its feed line is a fixed-word `reason`) for
  the candidate's own handoff and that handoff's own application.
  Since NS-322 slice 3d-2c (migration 0141) a handoff has a `stage` (`form`, or `account` for an
  account step's stop before the form opened) and an outcome may be `account_ready`, written only
  by `finishAccountHandoff` (`account-handoff-write.ts`), one of the two callers of the
  `needs_human` → `queued` move (the other is NS-420's `retryHandoff`, below):
  `transitionApplication` refuses it but by `user` with reason code
  `account_ready` and a key naming this application's `account` handoff closed as `account_ready`.
  Never send a `form` handoff back but through `retryHandoff`'s checks: its form may have gone
  out (RES-006). Such a finished account
  stop sent nothing, so it releases its claim key and requisition (`keyChain`: the next claim takes
  `<key>#<n>`), and the trigger `apply_submission_one_per_application` (in place of the old unique
  key) lets the next round's row in; any other earlier row still holds. Never widen that release.
  One claim per approval decision (`apply_submission_decision_unique`): a spent decision replays.
  Since NS-420 (migration 0160) a `form` handoff may also close as `retry` or `retry_not_sent`,
  written only by `retryHandoff` (`handoff-retry-write.ts`), the other caller of the `needs_human`
  → `queued` move (by `user`, reason code `handoff_retry`, a key naming that closed handoff). A
  trigger (`apply_handoff_done_retry_guard`) refuses `retry` once the submission has a press row
  and either outcome at the `account` stage: after a press only Paul's own "It didn't go through"
  (`retry_not_sent`) sends it back. Both release the claim as `account_ready` does (in `keyChain`
  and the one-per-application trigger; change them together). After either outcome the Gate never
  rule-approves a round of that application (`applicationSentBackByPaul`, `sent_back_by_you`, and
  the same rule in 0160's `approval_policy_profile_check`): Paul may have submitted on the site
  himself from the card, so a plain `retry` is no proof nothing went out. Never drop that check.
  Since NS-427 (migration 0162) a `form` handoff may also close as `mail_confirmed`, written only
  by `clearHandoffByMail` (`handoff-mail-write.ts`), by `system`, when a confirmation the rules
  sorted from the company's own domain shows a pressed may-have-gone stop went out. A trigger
  (`apply_handoff_done_mail_guard`) refuses it on anything but a pressed form stop of
  `MAY_HAVE_GONE_REASONS`, and `transitionApplication` takes `needs_human` → `submitted` by
  `system` only with reason code `mail_confirmed_handoff` and a key naming an email linked to the
  application by its tag or thread, after the stop, whose newest submission's handoff closed so
  (`NotMailConfirmed`). Migration 0179 adds a second proof path. A positive, append-only
  `mail_receipt_check` on the exact authenticated application tag allows shared ATS senders
  and post-press CAPTCHA/MFA stops. Use the latest press as the time boundary. The handoff and
  both moves commit together. No email text is stored and the submission stays held.
  Since NS-361 a handoff also opens for `unmapped_required` (`HANDOFF_REASONS`), and that stop's
  `apply_submission.needs_human` event keeps `missingFields` (the form's field names only, at most
  20, `keptMissingFields`), read back with the job's stored form labels by
  `readHandoffMissingFields`; never a value.
  Since NS-383 every stop after the browser was reached opens one too (`HANDOFF_REASONS`: also
  `form_changed`, `no_confirmation`, `driver_error`, `outcome_unknown`; never `status_conflict`).
  A caller with no apply URL gets the one in the package its submission's decision approved
  (`storedApplyUrl`, the candidate's own rows only).
  Since NS-383 slice 2 `readHandoffsToNotify` lists every `HANDOFF_REASONS` handoff for a push, but
  one that isn't a challenge only within `ENDING_PUSH_WINDOW_HOURS` of opening by
  `northstar_gate_now()`, so no backlog of old cards is pushed. Keep `HANDOFF_REASONS` equal to
  `PUSH_HANDOFF_REASONS` (a test).
- The tenant registry (NS-124) is `employer_tenant` (one per candidate and tenant key, never
  changed) and `tenant_account_status` (append-only; the newest row is the account's status, none
  means `none`), written only through `tenant-write.ts`. Start an account only with
  `beginAccountCreation`, which takes the tenant's row lock so one caller wins (ACC-006). Only
  `markAccountPaulOwned` writes reason `paul_owned` (NS-322; its one caller is the API's
  `POST /accounts/mine`, held by `paul-owned-boundary.test.ts`), and a tenant that ever carried it
  never returns to `none`; never write that reason or a move to `none` another way (since
  migration 0128 a `BEFORE INSERT` trigger refuses both, and keeps `claim_id` to `none` →
  `creating`). Consent
  is `consent_policy` and `consent_record` (append-only, marketing refused by a CHECK), written
  only through `consent-write.ts`. Their events carry tenant keys, statuses, reason codes, the
  policy, the notice kind and its SHA-256: never the account email, a URL or a notice's text.
- Passkeys (NS-178, ADR-0022) are `passkey_credential` and `passkey_use`, append-only (triggers),
  written only through `passkey-write.ts`. A sign-in adds a use with its sign count, which must
  increase (0 may repeat, for platform passkeys); a unique index stops two uses claiming one
  non-zero count. Credential ids and public keys never go into events, spans or logs:
  `passkey.registered` carries the row id only.
- The voice profile (NS-185, ANS-007/008) is `voice_profile` (one row per version),
  `voice_review` (Paul's keep/drop per version; the newest counts) and `voice_edit` (an approved
  answer's deleted phrases only, one row per approval `subject`), append-only (triggers), written only through `voice-write.ts`.
  Never store a sample, draft or approved text. Phrases are from Paul's writing: `voice.measured`
  and `voice.reviewed` carry versions and counts only.
  Since NS-324 slice 3 the app measures and reviews through the same `saveVoiceProfile` and
  `reviewVoiceProfile`; `readNewestVoice` also gives the newest version's measurements and its
  newest review's kept phrases.
- The pipeline reads (NS-168, `pipeline-read.ts`) are read-only: `listApplications` and
  `readApplicationTimeline`. A timeline is the application's own events plus events whose payload
  names it (`applicationId`); its lines come only from `feedLine`. So an event about an
  application should carry `applicationId` in its payload.
  Since NS-207 `listApplications` takes an optional filter (company part, fit band, the job's
  ATS or `other`, creation days), applied as SQL parameters, and gives each row its job's newest
  fit score and band.
  `readInboxThreads` (NS-165, `inbox-read.ts`) groups `mail_link` rows by application and
  thread (counts, newest time, newest step, and `vouchedBy`: `company` if any message's sender passed on the company's own
  domain, else `ats`, else null, NS-345) with origins from
  `readOrigins`; read-only, Gmail ids and flags only.
  `readQueueCandidates` and `countQueuedToday` (`queue-read.ts`, NS-280 slice 1) are the queueing
  rule's read-only readers: ready jobs whose newest score is `queue`, with no application, an
  open posting and (NS-354) no application before closed at the same company
  (`readJobsAtAppliedCompanies`, same `company_id`, ids only), only the freshest such job per
  company a pass (`readQueuePass` also counts those held back), no job a stored duplicate suggestion Paul didn't
  dismiss pairs with a job whose application isn't closed (NS-409, `readDuplicatesOfApplied`,
  `duplicate-hold-read.ts`, read-only, ids only; only the freshest of a pair a pass, `duplicate`
  counts both), only jobs whose sources
  `preparableKind` (`packages/domain`, NS-380) can build a package from (`cantPrepare` counts the
  rest, read before the company rule so they never hold a preparable job back), not older than the
  caller's `maxAgeDays` by `coalesce(posted_at, first_seen_at)` and `northstar_gate_now()` (`tooOld`
  counts them, #794 item 31; since NS-374 finding 6 `readCantPrepare` names the jobs `cantPrepare`
  would count, by the same rule and source order, for Jobs to say why), and today's `application.created` events started by Northstar at
  `queued` by `system` (a count, by the Gate's clock; Paul's own picks, NS-293, don't count).
  Paul's "Prepare an application" is `queueJobForUser` (`queue-write.ts`): `createApplication`
  with actor `user` under the rule's `queueKey`, so one job never gets two applications
  (`application_one_per_job`).
  Paul's "Prepare it again" (NS-293 slice 2) is `requeueTurnedDown` (`requeue-write.ts`): a move
  `awaiting_approval` → `queued` by `user` (`reasonCode: "prepare_again"`, keyed
  `application:<id>:requeue:<request id>`) only while the newest stored package's request has a
  rejection past its undo window by `northstar_gate_now()` and no withdrawal. The Gate's
  `requestApprovalWithFacts` takes the package's application, and `applicationDeclinedBefore`
  keeps any round of an application Paul rejected, undid or withdrew before waiting for him.
  So does `applicationOfferedByHand` (`by-hand-offered-read.ts`, #794) for an application whose
  `package.needs_human` events ever carried `apply_by_hand` or a no-fix question code
  (`BY_HAND_OFFER_CODES`): Paul may have applied on the site himself, so a rule never sends it
  (`offered_by_hand`). Never drop that check: it is what stops a second submission.
  So does `resumeIsReworded` (`reworded-resume-read.ts`, #794) for a package whose resume PDF is a
  tailored version of the application's own job carrying `rewordedFrom` (NS-187): Paul approves
  every reworded resume himself (`reworded_resume`), even one reworded before he saved the rule.
  `readSetupFacts` (`setup-read.ts`, NS-297) is the first-run checklist's read-only reader:
  booleans from the existing readers (resume, contact, a postal address, `REQUIRED_FACTUAL_FIELDS`,
  preferences with a title, a company source (discovery on, or a watch), a push subscription, a fresh `pipeline` heartbeat, whether a Google grant
  is stored and whether it broke). Only booleans leave it. Since NS-377 also
  whether the board poll, the job pipeline and sending are on (the stored value, else the caller's
  `SetupEnvText`), whether the browser pool beats ready, and whether `auto_apply` is on.
  `readPipelineState` (`pipeline-state-read.ts`, NS-280 slice 2) is the job pipeline's read-only
  reader: an application's status, job and the newest round's stored package hash (the round's
  package id from `readPackageRounds`, the newest `application_package` row for it, else, since
  NS-316 slice 8b, the `generic_application_package` row, with `packageKind` saying which), never the
  package. `readPipelineWork` (same file, slice 3) is the starter's: `queued` and `package_ready`
  applications, freshest first, with their round count, and open rounds (an `awaiting_approval`
  application's newest stored package whose request has no withdrawal and either no live decision
  or a live approval that took effect within `OPEN_ROUND_APPROVED_HOURS`, by the Gate's clock: an
  older approval's round may have a run that already ended, which must never be started again),
  ids and hashes only, at most 50 of each.
  The starter's record of started rounds (NS-286, migrations 0129–0130) is `submission_run_start`,
  one row per candidate, application and package SHA-256, append-only (a trigger), the application
  the candidate's own (a composite foreign key), written only through
  `submission-run-start-write.ts` (`recordRoundStart`; a repeat stores nothing). Ids, a hash and a
  time only, no event. `readMissedRounds` (read-only) gives the approved rounds that left that
  window with no record: the open rounds' rule with a live approval that took effect over
  `OPEN_ROUND_APPROVED_HOURS` and under `MISSED_ROUND_DAYS` (7) ago, at most 50; each is one
  `pipeline.round` dead letter, never a fresh start.
  Paul's Try again on a submission letter (NS-385) has no table: `readRedriveRounds`
  (`submission-redrive.ts`, read-only) gives retried `apply.submission` letters of a run that ended
  without sending (`gave_up_*`, `activity_failed`, `not_started_sending_off`) whose application is
  still `awaiting_approval`, with its newest stored package and a live approval past its undo window,
  only for Paul's own press (`actor = 'user'`) within `REDRIVE_WITHIN_HOURS` and after
  `REDRIVE_FROM`, on the application's newest submission letter, written after that approval took
  effect (an older letter's Try again must never send a later round Paul may apply for himself);
  `recordRedrive` writes one `apply.submission_redriven` event keyed per letter (ids only), so a
  letter is never read again. Never drop one of those conditions.
  `countApprovedWaiting` and `readWaitingToSend` (`waiting-to-send-read.ts`, NS-384 slice 2,
  read-only) count applications still at `awaiting_approval` whose newest stored package has a live
  approval past its undo window by `northstar_gate_now()`, shown only while `auto_apply` is
  paused, sending is off or the browser pool isn't ready (`readSetupFacts`' own facts). A count and
  a fixed code only.
  `readApplicationProgress` (`progress-read.ts`, NS-318 slice 2b) is live progress's read-only
  reader: per candidate's own application, whether its job has a tailored resume stored since the
  application began and the
  `package.needs_human` reason codes and counts when that event is newer than its last
  `application.*` move. Codes and counts only.
  `readStepStartedAt` (same file, NS-337 slice 2) gives when each of the candidate's own
  applications began its current step: its newest status move (an `application.*` event with a
  `to`), else its creation. Times only.
  `readJobDetail` (`job-detail-read.ts`, NS-405 slice 1) is one job's page reader, read-only: the
  candidate's own job, its newest fit score (as `listJobs` orders it), `isJobPostingClosed` and its
  one application's id and status. Posting text comes back as stored; the API cleans it.
  `listApplications` and `readApplicationTimeline` give each application's `jobId` for its link.
  Paul's queue actions (NS-405 slice 2) have no table: `removeFromQueue`
  (`queue-actions-write.ts`) moves an application not yet sent (`IN_QUEUE`) to `withdrawn` by
  `user` with reason code `removed_by_you` (one key per application), then closes its open package
  requests and `this_application` answers through `withdrawApproval` by `user`. `setKept` writes
  `queue.kept` / `queue.unkept` by `user` under the application's row lock, the newest current
  (`readKept`, `isKept`); `readPipelineWork` orders starred first. Ids only in their payloads.
  The Gate's filings refuse a withdrawn application under its row lock (`refuseRequeuedRound` for
  package rounds, `fileDraft` for answers), so nothing files for a job Paul removed after he did.
  A removal frees its company (NS-417): the same-company hold counts open applications only, and
  `withdrawn` isn't one, so another job there can be queued; keep it that way.
  Its undo (NS-417, #993) is `putBackInQueue`, the one `withdrawn` → `queued` move: by `user`,
  reason code `put_back`, a key `application:<id>:put_back:<n>`, and only while the newest status
  move is Paul's own `removed_by_you` (checked in the move's transaction). Never let another
  withdrawal (a closed posting, a company's answer) come back this way. Removal keys go by round
  (`removeKey(id, n)`, round 0 the original key), so a removal after a put-back is a new move.
  Before it moves, `putBackInQueue` closes again every request the removal should have closed and
  refuses while one stays open: a stopped removal must never put a live package back in a run's way.
  `readApplicationHistories` (NS-208) gives each application's creation time, source, fit band
  (since NS-425 the one when Paul applied: the newest score at or before its first `submitted`
  move, else the first after it; not sent yet, the newest), posting time and status moves (`application.*` events with a `to`), never names or text.
  Since NS-414 also each one's newest `submittedVia` and the resume its newest stored package
  (either table) sends: `edited`, `reworded` or `tailored`, codes only, never the package.
  Since NS-425 `edited` needs an edit in the chain that changed more than a generic package's
  `laterPageValues`: Paul's tick (`tickGenericLaterValues`) is no edit.

- Run telemetry (NS-546, ADR-0087) has no table: `readRunTelemetryRows` (`run-telemetry-read.ts`,
  read-only, the candidate's own rows) gives the window's finished `apply_submission` attempts but
  status conflicts (ATS, status, reason code, a press flag, the handoff's outcome code, the start
  time) and each application that reached `submitted` in it (an `application.submitted` move, or
  an `application.created` at `submitted` for Paul's "I applied outside Northstar", as
  `submissionTimes` reads it; `submittedVia`, its newest attempt's ATS), capped at `MAX_TELEMETRY_ROWS`. Codes, booleans and times only; the rates
  are `runTelemetry`'s (`packages/funnel`), derived on read. Never store them: a snapshot table
  needs a new ADR.
- Time to apply (NS-568, SRC-014) has no table: `readTimeToApplyRows` (`time-to-apply-read.ts`,
  read-only, the candidate's own applications created since a time) gives each one's job
  `posted_at` and `first_seen_at`, its `package_ready` and `submitted` moves, the `decided_at` and
  approver (`paul` or `rule`) of its package approvals not undone (either package table), and
  whether its newest package waits for a decision (at `awaiting_approval`, no live decision, no
  withdrawal: the Queue's pending rule, so a rejected round never reads as waiting). Times, flags and the approver only, never an id, title or URL;
  `timeToApplySummary` (`packages/domain`) derives the stages on read. Never store the chain
  without a new decision.
- The failure-evidence export (NS-550, ADR-0089, retention option A) has no table:
  `readFailureEvidenceRows` (`failure-evidence.ts`, read-only, the candidate's own `needs_human`
  attempts in the window, newest first, at most `MAX_EVIDENCE_ROWS`, with a count of every stop)
  selects only the ATS, reason, the diagnostic's step codes and `screenshot_sha256`, a press flag,
  the handoff's outcome (`open` while it has none) and times. It never selects `screenshot_png`,
  `requisition_key`, `idempotency_key` or the application and decision ids: never add one, even to
  drop it later. `recordEvidenceExport` writes one `evidence.exported` by `user` on the candidate
  per export (a fresh key; the days, item count, capped flag and bundle SHA-256 only). The bundle
  is `failureEvidence`'s (`packages/funnel`), built on read; never store one without amending
  ADR-0089.

- Migration 0170 stores job_channel observations through recordJobChannel. A single URL
  can have both channels. Feed expiry filters scoring only without recording ATS closure.

- Migration 0172 adds owner-scoped LinkedIn alert receipts and leads. Use
  linkedin-alerts.ts for atomic receipts and feed attribution. Store no mail bodies or URLs
  from email. Select the four card fields explicitly in the mail writer.
  Migration 0177 stores validated employer URLs. Migration 0178 tracks misses and
  saves made before import by owner and posting ID. Since NS-476 nothing looks LinkedIn
  up in the background (ADR-0077), and NS-481 removed its queue reader. With trusted
  posting identity and scoped details from a save on an open tab, use
  saveLinkedInJob to add the employer source and fill missing fields under the
  owner lock (ADR-0069). Never turn a URL alone into a job match.
- Migration 0180 adds a role name to saved resume sources and permits self-reported
  certifications. Use changeResumeTrack under the candidate lock with the expected
  active source. Never reactivate an unnamed or removed file.

- The people Paul knows (NS-531, ADR-0082) are `network_import` (one current list per candidate
  and kind, `linkedin` or `contacts`, with the file's SHA-256: the same file stores nothing) and
  `network_contact` (a same-candidate composite foreign key to its list, `ON DELETE CASCADE`),
  written only through `network-write.ts`. They are other people's data, so they are not history:
  insert and delete are the only writes (`network_refuse_update` refuses UPDATE and TRUNCATE and
  is deliberately not `*_reject_change`, so the app role keeps DELETE), and `forgetNetwork`
  deletes one person, one list or everyone for real. A row keeps a name, company, title,
  LinkedIn's connected date and a work email's domain only; never an address, URL or phone.
  `network.imported` and `network.forgotten` carry the kind, scope and counts, never a name,
  company, title or domain, and nothing about these people goes in a span or log.
  Since NS-588 `readPeopleAtJob` and `readPeopleAtCompanies` order the strongest people to ask
  first (`byUsefulness`): hiring influence by title (`contactRoleSql`, built from the domain's
  `CONTACT_ROLE_TIERS`, each tier one bound whole-word regex; a parity test holds it, for plain
  ASCII titles, to
  `contactRoleWeight`), then `connected_on` newest first (undated last), then name. Ordering only:
  the matches, limit and total are unchanged, and no model or lookup outside the database ranks.
- Outreach (NS-538, ADR-0085, migration 0193) is `outreach_target` (a person Paul picked to write
  to about one of his applications: name, role, how he knows them, a plain lower-case email address
  (`normalizeAddress`) with its status, `verified` or `pattern_guess`, and its source, a CHECK tying
  the two; optionally the `network_contact` it came from, `ON DELETE SET NULL` so a newer list import
  only unlinks it) and `outreach_draft` (one per `outreach` Gate request, its foreign key naming the
  request's id, candidate, kind and hash as `reply_draft`'s does, and its target's,
  `ON DELETE CASCADE`), written only through `outreach-write.ts`. Not history: insert and delete
  are their writes, and a target's only updates are the one-way opt-out and that unlink
  (`outreach_target_guard`; `outreach_draft_refuse_update`; neither `*_reject_change`, so the app
  role keeps DELETE). `addOutreachTarget` checks every field by name first, refuses an address any
  of the candidate's targets opted out (an opt-out holds everywhere), a `pattern` address that isn't
  `guessAddress` at one of the company's saved domains (`NotAGuess`), and a third active target at
  one company (`MAX_TARGETS_PER_COMPANY`), under the candidate's lock; `fileOutreachDraft` refuses
  an opted-out target, an address that isn't the target's own and a note past
  `MAX_OUTREACH_PER_DAY` (the day's `outreach` Gate requests, which Forget never deletes), then files
  through `requestApproval` (no rule ever approves `outreach`) and stores the draft in the same
  transaction (the same note again replays, never counted twice; the insert's own error never carries
  the note). Opting out marks every target with that address and withdraws their open notes;
  forgetting withdraws the target's; `readOutreachDraft` never returns a note to an opted-out address. Forget (`forgetOutreachTarget`, and
  `forgetNetwork` for targets made from a forgotten person) deletes the target and its notes.
  Addresses, names and bodies never go in an event, span or log: `outreach.*` events carry ids,
  roles, statuses and counts only.
  `readApprovedOutreach` (`outreach-approved-read.ts`, slice 3) is the drafts pass's read-only list:
  `readApprovedReplies`' rule, only Paul's own decisions, never a note to an opted-out address, ids
  only, at most 50. `outreachRequestIds` (`outreach-approved-read.ts`, slice 4b) tells To approve
  which requests are notes, so it approves one only once the note was shown. `readOutreachDraftInput`
  (`outreach-draft-read.ts`, slice 4b-3, read-only) gives what a note is drafted from: the
  candidate's own target, whether it opted out, whether its application ended, and its job's title,
  company and posting text (untrusted). What came of writing to someone (slice 4c-1, OUT-007) has
  no table: `recordOutreachOutcome` (`outreach-outcome-write.ts`) writes one `outreach.outcome`
  event by `user` on `application:<id>` per person and outcome (`replied`, `referral`, `intro`;
  keyed `outreach.outcome:<target>:<outcome>`, under the candidate's lock, the candidate's own
  target only), its payload the application and target ids, the outcome and the role, its reason
  fixed words; `readOutreachOutcomes` lists them for the page. Forget leaves these events: they
  name no one. `readOutreachCompanies` (`outreach-companies-read.ts`, slice 4c-2, read-only) gives
  each application Paul reached out about (its company, job title and start), for search
  diagnostics' `outreach` channel: one with a person whose note has a Gmail draft record, or with a
  recorded `outreach.outcome`. Forget removes it. The names stay in the API; never in an event,
  span or log. The one follow-up to a person (slice 4c-3, OUT-006, migration 0194) is an
  `outreach_draft` filed under its own Gate subject (`outreachFollowUpSubject`,
  `outreach_follow_up:<target id>`), only through `fileOutreachFollowUp`: fixed words code writes
  (`followUpNote`), the target's own address and the first note's cites, and only while
  `followUpRefusal` (under the candidate's lock, by the Gate's clock) finds the first note in Paul's
  Gmail drafts at least `FOLLOW_UP_AFTER_DAYS` ago, no follow-up request ever, and no email from
  the company's own domain (`verified_by = 'company'`) linked to any of his applications there
  since the person was picked. It answers the note that went into Gmail drafts (a draft record),
  never one Paul turned down, and the same press again replays. `stopOutreachFollowUps` (under the
  candidate's lock, as filing) closes an open, unwritten one once such an email is linked, through
  `withdrawApproval` by `system` with `companyReplied` (reason `company_replied`, in the event's
  payload too, which 0194's guard allows only for a follow-up with that email), and
  `readApprovedOutreach` never lists such a follow-up, should the stop not have run. An opt-out
  and Forget close a person's follow-up as they close the first note. `readOutreachDraft` says
  `followUp` from the request's subject. Since slice 4c-3b every inbox pass runs the stop after
  linking mail (`stopFollowUpsStep` in `packages/funnel`'s `inbox-run.ts`: its own span, a count
  only; a failure is the report's `outreachStoppedBy`, never the pass's), and the API's
  `POST /outreach/follow-up` files one on Paul's press. Notes use the reply
  writer's ledger tables, keyed by the decision, through
  `outreach-ledger.ts`: `claimOutreachDraft` answers `unknown` (taking no claim) while any lapsed
  attempt is in doubt, that is neither marked `outreach.draft_not_written` (`markNothingWritten`,
  one event for the caller's own attempt, never the newest) nor older than Paul's Try again on the
  decision's `mail.outreach_draft` letter (its own kind, whose Try again says to look first); a new
  claim answers its attempt number; `recordDraft` with kind `outreach` records `outreach.draft_created`. Never let a lapsed
  attempt count as clean any other way: that could make a second draft to the person.
- Migration 0186 (NS-515) stores a job-data provider's postings: `job_source.provider` and
  `provider_posting_id` (both or neither, only with method `provider`; one source per candidate,
  provider and posting id) and append-only `provider_posting_removal` (one row per posting and
  reason). Write removals only through `provider-posting-write.ts`: `deleteByExternalProviderId`
  for a takedown notice, `pruneExpiredProviderPostings` for provider-only, unapplied jobs first read
  over `PROVIDER_RETENTION_DAYS` ago (re-checked under the job's row lock). A removed job whose
  every source is a provider's reads as closed in `readClosedJobIds` and `isJobPostingClosed`; one
  also found another way stays open. `checksOnly` (withdrawClosedApplications, `isPostingClosed`)
  leaves takedowns out: a takedown never withdraws an application or blocks the Apply Gateway.
  `personal_data` and `expired` erase the description, requirements and nice-to-haves only when the
  job's first source is the provider's (where its text came from). Never hard-delete a provider job
  or weaken a trigger to erase a copy. `job.provider_removed` carries ids, the reason and an erased
  flag only.
  Since NS-528 (migration 0188) URL uniqueness on `job_source` is per kind: one employer source
  (any method but `provider`) and one provider source per candidate and URL. An employer save whose
  only match is a provider's source joins the caller's `mergeInto`, else that provider job when the
  board names the same role (`sameRole`: title and company), else gets its own job; never let a URL
  alone pick the job. A joined job is found on its board: checked for liveness, never pruned, never
  closed by a takedown. A provider save that matches anything stores nothing. A reader that matches
  sources by URL must give one row per job (`employerSourceJobs` uses `DISTINCT ON`).
  Since NS-537 (Paul's choice on #1301) provider-supplied text never goes into an append-only
  table: a job whose first source is a provider's (`hasProviderText`, `providerTextSql` in
  `provider-text.ts`) is left out of `readSnapshotJobs` and `readAuditInput`, and `saveFitScore` and
  `saveTailoredResume` blank its requirement lines (`scrubFitEvidence`, `scrubTailoredResume`,
  `scrubTailorScore`) before storing, and `saveDraftedCoverLetter` keeps no model follow-ups for it
  (the tailor's rewording reuse takes the notes from the fresh page). A new append-only table that could copy posting text does the
  same, so a takedown only ever has to erase the `job` row.

- Profile scans (NS-530 slice 5, migrations 0191–0192) are `profile_scan` (one row per scanner
  run and source: `ok` or a refusal code from `PROFILE_SCAN_OUTCOMES`, and a finding count that is
  0 unless `ok`)
  and `profile_finding` (its fixed codes, cleaned subjects of at most 100 characters and, on a
  consistency or keyword finding, the profile), append-only (`approval_reject_change` triggers),
  the scan the finding's candidate's own (a composite foreign key), written only through
  `saveProfileScan` (`profile-scan-write.ts`), which checks each finding with the domain's
  `ProfileFinding` first. Never page text, a README, a headline or About text. `profile.scanned`
  and the `profile.scan` span carry the source, the outcome code and the count, never a subject
  (a subject may be an employer name from Paul's profiles). `readLatestProfileScans` gives each
  source's newest scan.
  Since NS-556 (GRD-004, migration 0198) the same transaction also stores the grade after the
  scan: `profile_grade_snapshot` (one per scan, its composite foreign key the scan's own
  candidate's), the score, the letter and each part's points from `gradeProfile` over
  `readLatestProfileScans`, under the candidate's row lock so each sees every scan before it.
  Append-only (`approval_reject_change` triggers); CHECKs hold each part to its weight and the
  score to their sum. Numbers and a letter only. `readGradeHistory` gives the newest
  `MAX_GRADE_HISTORY`, oldest first.

- The profile footprint checklist (NS-555, VIS-001/002, migration 0196) is `profile_footprint`:
  one row per change of one site's status (`missing`, `exists`, `optimized`) and link, the newest
  per candidate and site current, append-only (`approval_reject_change` triggers), written only
  through `footprint-write.ts` (`setFootprint`, `readFootprint`), which checks with the domain's
  `footprintLinkProblem` first; the same value stores nothing. CHECKs hold the site list equal to
  `FOOTPRINT_SITE_KEYS` (a test reads the migration; a new site needs a migration) and a link
  exactly when not `missing` (https, at most 500 characters). The link is the candidate's own
  profile address: `profile.footprint_set` and its span carry the site and status only, and
  nothing ever fetches a stored link.

- "Search yourself" (NS-561, VIS-005) has no table: each "I looked" is one
  `profile.self_search_checked` event by `user` on `candidate:<id>` with an empty payload,
  written only through `self-search-write.ts` (`recordSelfSearch`, `readLastSelfSearch`, the
  newest of the candidate's own). Never the name searched for or anything the search showed.

## Handle calendar cancellations and distinguish Oracle sign-in from Submit (NS-429)

Offer manual completion for four additional site stops. Keep account attempts in pacing and record Oracle Submit at its own final press. Recognize a security code field. Show matching roles as proposals and accept at most one. Retire cancelled events and stale prep, including a missing calendar id.

## Hold forms with required Greenhouse disclosures before approval (NS-457)

Inspect the separate demographic, compliance and data consent groups on Greenhouse forms. Keep voluntary questions optional. Stop required external disclosures before package assembly and at approval, and offer a link to finish by hand.

## Suggest likely reposts from local job details (NS-458)

Compare recent roles with existing applications before scoring. Offer one clear match for user review. Never merge based on the local score. Preserve dismissals and application history across detectors.

NS-459: `readRoundPackage` (`round-package-read.ts`, read-only) gives the newest round's stored
package of either table, only when it parses and hashes to its row's pin. Its one caller is the
worker's fill-only command, which hands it to the browser only.

NS-581 (ADR-0095). Write growth_evidence_history only through changeLearning.
Serialize on the owning candidate, select the latest revision per source and external ID,
and bind each review to its row UUID. A changed import always starts pending.

NS-562 (ADR-0094): the site's answer has no table or column: `recordNeedsHuman` writes a listed
`SITE_ANSWERS` code (only one `readSiteAnswer` accepts) as `siteAnswer` in the existing
`apply_submission.needs_human` payload, and `readApplicationStops` reads it back by that event's own
idempotency key, a value off the list as `unreadable`. Codes only: never a URL, status or page text.

NS-602 (migration 0201): a push claim may also be a live check's
(`live_check:<apply_submission id>:notify`, `liveCheckNotifyKey`), taken only through
`claimLiveCheckNotification` (`push-event-write.ts`) while the candidate's own application has a
submission `in_progress`, once per submission. Its result is `recordPushResult` with
`liveCheckApplicationId`, on `application:<id>` with fixed words. Ids only; never the site or check.
`readHandoffsToNotify` also gives each handoff's `applicationId` for the push's path.
NS-602 slice 2: `listOpenHandoffs` also gives each handoff's `siteAnswer`, read from the stop's own
event by its idempotency key as `readApplicationStops` does. `readCheckStopRows`
(`check-time-read.ts`, read-only, the candidate's own check stops since a time) gives each one's
reason code, opening and closing times and outcome code only; `checkTimeSummary` derives the rest.
