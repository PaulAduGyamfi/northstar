# NS-162 (#113), item 2 slice 2: the producer lists Paul's plain settings for later pages

Status: approved (autonomous lane, ADR-0016; Paul's issue #113; the orchestrator: "keep item 2:
later pages, including the producer filling laterPageValues", 2026-12-10, with Paul's blanket OK)
Requirements: APPLY-003, APPLY-008, APPLY-012
Rules that apply: ADR-0034 items 4 and 6, ADR-0002, `.claude/rules/gateways.md`

## Why
Slice 1 (PR #874) lets a run fill and press a later page, but only from the package's approved
`laterPageValues`, and the producer still files that list empty. So every later page still stops
for Paul. ADR-0034 item 6 says the list is explicit and hashed, shown in To approve as "May also
be used on later pages", and that APPLY-012 keys (EEO fields, sponsorship, salary) and `answer:*`
keys are in it only when Paul ticks each one. Ticking needs its own slice (a package edit in To
approve). This slice fills the list with what needs no tick.

## Behavior
- **Which keys need Paul's tick** (`laterValueNeedsTick`, `packages/domain`): a banked answer
  (`answer:*`), and any `setting` key but a plain one with no qualifier. The plain fields
  (`LATER_PAGE_PLAIN_FIELDS`) are `current_location`, `willing_to_relocate`, `work_arrangement`,
  `earliest_start_date`, `notice_period`, `referral_source`, `linkedin_url` and `portfolio_url`.
  So these need a tick:
  - the APPLY-012 fields `work_authorization`, `needs_sponsorship` and `salary_expectation`;
  - the keyed fields `years_of_experience` and `previously_employed`, whose qualifier would be
    guessed;
  - NS-397's eligibility questions (age, government work and the like), Paul's own like APPLY-012.

  Contact and file keys need none (item 6 names only APPLY-012 and answer keys).
- **The producer lists only plain settings** (`laterPageValuesFor`, `packages/pipeline`,
  `later-page.ts`):
  - each plain field Paul has stored that page 1 didn't use, `maxUses` 1, in a fixed order;
  - its value rendered exactly as code's own reading renders it (`answerFactual` on the field's
    canonical question), so a later page's mapper produces that same text;
  - a rendering the Gate wouldn't accept is left out;
  - no contact or file key: page 1 always holds them (`isApplicationShaped`), and a later page
    asking only for a name or email is as likely a newsletter box.

  `prepareGenericPackage` adds the list to the built package, re-parsed and re-hashed, so both of
  its builds hash alike. `packages/pipeline/src/generic.ts` is untouched (agent 7's `form-map`
  item).
- **The Gate holds the tick rule** (`requestGenericPackageApproval`): a listed key that
  `laterValueNeedsTick` names is `InvalidRequest` (`package.laterPageValues.<i>`), like a value
  `resolves` refuses. Until ticking exists, nothing sensitive can be listed, whoever builds the
  package.
- **The gateway counts page 1 too.** A run's uses start from page 1's map, so a key page 1 used
  can't fill a later page past its `maxUses` (item 6: "at most one per application").
- To approve already shows the list ("May also be used on later pages"): no web change.

## Acceptance criteria
- [x] `laterValueNeedsTick` needs no tick only for plain unkeyed settings, contact and file keys.
- [x] The producer lists each stored plain setting page 1 didn't use, rendered as code reads it, `maxUses` 1; nothing else.
- [x] A filed generic package carries that list, and the Gate accepts it.
- [x] The Gate refuses a list holding an APPLY-012 setting, a keyed setting or an answer key.
- [x] A key page 1 used can't fill a later page past its `maxUses`.
- [x] `turbo run lint typecheck test` passes for domain, db, pipeline, gateways and worker.

## Out of scope
- Paul ticking APPLY-012 and `answer:*` keys in To approve (slice 3).
- Confirmation recognition (#76; waits for a real submission to record).
- The `form-map` route (item 3, agent 7).
