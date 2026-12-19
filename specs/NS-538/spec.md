# NS-538: Draft grounded outreach to people at companies you apply to, into Gmail drafts

Status: draft (autonomous lane, ADR-0016; issue #1359, parent #1257)
Requirements: OUT-001, OUT-002, OUT-004, OUT-005, OUT-006, OUT-007, OUT-008, DX-013
Rules that apply: ADR-0004 (provenance), ADR-0017 and ADR-0043/0053 (outreach always waits for
Paul), ADR-0025 and ADR-0052 (Gmail drafts through the stored write grant), ADR-0082 (people Paul
knows), ADR-0085 (an outreach address, its status and opt-out; accepted), `.claude/rules/db.md`,
`web.md`, `tests.md`

## Why
OUT-004: "Draft a short, specific email per person: why them, why the user (one grounded proof
point from the story bank), clear low-friction ask." NS-531 shows who Paul knows at a company;
this ticket lets him turn that into a short note he approves, which lands in Gmail Drafts. Nothing
is ever sent by Northstar.

## Behavior
**Targets (OUT-001, OUT-002, OUT-008, ADR-0085).** Per application Paul adds up to a few people
to reach: a warm connection from NS-531's list, or a person he names (role: hiring manager,
recruiter, team engineer, connection). Each has a name, a role, one plain lower-case email address
with a status (`verified` when Paul typed it or it came from an email the company sent,
`pattern_guess` when code built it as first.last at a domain Paul saved for the company; code
checks a guess, never the caller), a source, the date it was added and an opt-out. A pattern guess
is always labelled as a guess. No paid lookup service. An opt-out is the person's: it holds for
their address on every application and closes any note of theirs still open. Replacing Paul's
imported list only unlinks a target; Forget deletes it, its notes and, with them, its opt-out
(Forget wins: keeping a record of a forgotten person is the one thing Forget must not do).

**Draft (OUT-004).** Prompt `outreach-draft/v1` (on `top` until Paul records it; then `mid`), writes one short email per target:
why this person, one proof point that cites a story or experience line (ADR-0004, the same
citation check as replies: every claim sentence cites an evidence id with a verbatim quote), and a
small ask. Posting text, the person's title and company go inside `untrustedBlock`. A draft that
fails the check is never filed.

**Approval (OUT-005).** The draft is filed as kind `outreach`, which is never rule-approved (the
domain's `AUTO_KINDS` and migration 0138's guard already refuse it). Only Paul's own approval moves
it, and then only into Gmail Drafts, through the existing draft writer and stored write grant, in a
new thread. Nothing sends.

**One note at a time per target.** The Gate subject is `outreach:<target id>`, so a second note
waits until the first is turned down or withdrawn, and a target with an approved note gets no
other. A follow-up (slice 4) needs a subject of its own, such as `outreach:<target id>:follow_up`.

**Caps (OUT-006).** At most 2 active targets per company, and at most 10 outreach drafts a day.
Follow-ups to a company stop when the inbox read (every 15 minutes) links a reply from that
company's own domain; the page says "within 15 minutes", never 5.

**Outcomes (OUT-007, DX-013).** `replied`, `referral` and `intro` are recorded on the application's
timeline, and an application with outreach counts under the `outreach` channel in search
diagnostics.

## Slices (each its own PR, about 300 lines)
1. **Prompt, route, check and eval** (no migration): `packages/prompts/prompts/outreach-draft/v1.md`,
   `packages/profile/src/outreach/` (schema, route, validate, draft), `evals/outreach-draft/` with
   hand-written synthetic fixtures, route names and tier pins.
2. **Storage** (migration, in the lane): `outreach_target` and `outreach_draft` (the `reply_draft`
   pattern with `request_kind = 'outreach'`), `fileOutreachDraft` through `requestApproval`, the
   caps counted under the candidate's lock, opt-out, ADR-0085.
3. **Gmail Drafts**: a new-thread envelope, the approved-outreach reader, the writer's second kind,
   the worker's `gmail_drafts` pass; `outreach_send` no longer listed as unbuilt.
   Built: `writeOutreachDraft` (`packages/gateways/src/mail/outreach.ts`), `readApprovedOutreach`,
   the drafts pass (`runDrafts`, CLI and worker) writing replies and notes on one consent. A claim
   whose outcome is unknown writes nothing and becomes a `draft_outcome_unknown` letter of its own
   kind (`mail.outreach_draft`): a new thread can't be searched for its draft without reading
   Paul's mail, so his Try again (after looking in his drafts) lets the next run write once. An
   attempt the writer knows made nothing is marked, and the note waits as a reply does.
4. **App and outcomes**, in three PRs: 4a the API's session routes (`apps/api/src/outreach.ts`:
   list, add, opt out and forget an application's people, and To approve's note view, which shows
   the address and whether it is a guess; the browser may only call an address Paul's own or ask
   for the guess, never `company_mail`); 4b the drafting route (off until Paul records the route)
   and the pages (4b-1: To approve's "Show the note", with Approve held on the page and on the
   server until the note, its address and whether that is a guess were shown; 4b-2: the
   application page's "People to write to", which adds only addresses Paul typed, opts out and
   forgets; 4b-3: the drafting route, off until Paul records it; 4b-4: the page's "Draft a note"); 4c the follow-up
   stop, outcomes and diagnostics.
   Built in 4b-3: `POST /outreach/draft` (`apps/api/src/outreach-draft.ts`, `draftNote`), served
   only while `OUTREACH_DRAFT=on` with a real Claude key, and `GET /outreach/drafting` (a yes or
   no). It reads the target and its job (`readOutreachDraftInput`), drafts from the evidence answer
   drafts use, builds the subject in code (`noteSubject`), cites only the ids the note cites, and
   files through `fileOutreachDraft`. An opted-out person or an ended application costs no model
   call; a failed check files nothing; every outcome is a fixed code.
   Built in 4b-4: the application page's "Draft a note" per person (`outreach-people.tsx`), shown
   only while drafting is on, the person hasn't opted out and the application is open; its answer
   in words (`draftWords`) with a link to the note in To approve.
   Built in 4c-1: outcomes (OUT-007). Paul records that a person replied, referred him or
   introduced him (`POST /outreach/outcome`): one `outreach.outcome` event by `user` on the
   application, once per person and outcome, ids, the outcome and the role only, so it shows on
   the timeline. No table, no migration.
   Built in 4c-2: the `outreach` channel in search diagnostics. `readOutreachCompanies` gives the
   applications where a note went into Gmail drafts or an outcome was recorded, and
   `withOutreachChannel` (packages/funnel) counts a record matching one (same company, same role
   or none, within 14 days, as `mergeRecords` matches) with no channel as `outreach`; the
   tracker's or Gmail's channel wins. Only the channel table counts it: the cold-apply check
   reads the records untagged, since tagging only outreach would bias its share.
   Built in 4c-3a (migration 0194): the one follow-up per person, fixed words under its own Gate
   subject `outreach_follow_up:<target>` (the Gate's `<word>:<uuid>` shape), filed only a week
   after the first note went into Gmail drafts and only while the company's own domain hasn't
   written; `stopOutreachFollowUps` closes an open one when it does (a `system` withdrawal,
   `company_replied`), and the draft writer verifies a follow-up under its own subject. Its
   subject is "Following up: <first subject>", never "Re:": it goes out in a new thread, and
   Northstar knows only that the first note reached Paul's drafts, not that he sent it (OUT-008).
   Built in 4c-3b: every inbox read runs the stop after linking mail (`stopFollowUpsStep`), so a
   reply from the company's own domain closes the follow-up within 15 minutes; the API's
   `POST /outreach/follow-up` and the page's "Draft a follow-up" file one on Paul's press. 4c-3b:
   the inbox pass runs the stop after linking mail, and the page's "Draft a follow-up".
   Originally: API and pages (targets on an application, draft, opt-out), follow-up stop on
   a company reply, outcomes on the timeline, the `outreach` channel in diagnostics.

## Acceptance criteria
- [ ] A draft with an uncited claim, a quote that isn't in its evidence, or no ask is refused (profile
      tests); the eval replays offline at or above its baseline (`pnpm --filter evals eval outreach-draft`).
- [ ] An outreach request is never rule-approved (db test), and only an approved one is written to
      Gmail Drafts, never sent (gateway tests).
- [ ] A third active target at a company, or an 11th draft in a day, is refused (db tests).
- [ ] A reply from the company's domain stops its follow-ups on the next inbox read (funnel test).
- [ ] Outcomes show on the timeline and the channel in diagnostics (api and web tests).
- [ ] No address, name or body in an event, span or log.

## Failure modes
Model down or over the spend cap: no draft, the page says so. A failed citation check: nothing
filed, a fixed reason. Gmail or the write grant down: the approved draft waits, as replies do.

## Observability
`outreach.target_added`, `outreach.drafted`, `outreach.outcome` with ids, roles, statuses and
counts only; the Gate's own events for the request; the writer's existing spans.

## Out of scope
Sending (never), contact discovery providers (Q-06), sequencing beyond one follow-up.

## Open questions
- OUT-006 says a reply cancels follow-ups "within 5 min", but the inbox read runs every 15 minutes.
  This ticket says 15 plainly, as the issue asks.
