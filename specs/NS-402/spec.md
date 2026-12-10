# NS-402: The extension fills by-hand sites from a one-time code (ADR-0048)

Status: plan sent to the orchestrator (autonomous lane, ADR-0016)
Requirements: APPLY-006 (human handoff), ANS-001 (factual answers), ANS-003 (answer reuse)
Rules that apply: ADR-0048 (Accepted), ADR-0029, ADR-0030, ADR-0019 (extension token), ADR-0003,
NFR-SEC-004, `.claude/rules/api.md`, `.claude/rules/extension.md`, `.claude/rules/web.md`,
`.claude/rules/db.md`
Issue: #853 (agent-filed, `Parent: #819`), slice 3 of NS-393

## Why

Some job sites need Paul to apply himself: Google careers (his Google sign-in) and
`apply.deloitte.com` (it refuses automated browsers). NS-393 slice 1 makes such an application stop
with `apply_by_hand` once its resume is ready. Paul then signs in and fills the form himself. He
wants that to take about a minute. The extension's "Fill this form" could type most of it, but
today's code only reads an open handoff's approved package. A by-hand job has neither. ADR-0048
adds a second grant for these jobs.

## Behavior

- **Getting a code.** The application page shows "Fill the form with the extension" beside
  "Apply on the job site" while the stop is `apply_by_hand`. It calls
  `POST /applications/by-hand-grant` (session only, `{ applicationId }`). The API answers a grant
  only when both hold:
  - the application's newest step is the `apply_by_hand` stop (`readApplicationProgress`);
  - its job has a by-hand posting (`byHandUrlOf`).

  Otherwise it gives a fixed code: `not_found` or `not_by_hand`. The grant is 32 random bytes,
  kept in memory as its SHA-256 only and bound to that application. It is single use, lasts 2
  minutes, and at most 20 wait at once (`createByHandGrants`, built like `createPrefillGrants`). The
  page shows `<applicationId>.<grant>` with Copy and a countdown, in component state only.
- **Reading values.** `POST /applications/by-hand-values` (`auth: "extension"`, 512-byte body)
  first uses up the grant. A missing, expired, used or other application's grant is
  `403 grant_invalid`, and a handoff grant is never accepted (separate stores). Next it checks the
  target again. Then it writes one `by_hand.prefilled` event: on `application:<id>`, by `user`,
  carrying the answer count and whether contact details went out, keyed per grant
  (`recordByHandPrefill`). If that write fails, nothing is served (`503 prefill_unrecorded`). Only
  after that does it answer:
  - `site` (`google` or `deloitte`);
  - Paul's stored contact (first name, last name, email, phone or null);
  - `answers`: `{ label, value }` pairs, each label one wording of a canonical question:
    - **Factual:** each factual question's text and examples. Slots are filled with each stored
      qualifier (`{country}`, `{skill}`, `{city}`), or `{company}` with this application's company
      when `isSafeCompany` accepts it. Each is answered by `answerFactual` over his settings, so
      the value is in the question's own form.
    - **Banked:** the newest banked answer per canonical question (`readNewestBankAnswers`, split
      out of `readPackageInputs`), through `adaptAnswer` with this company. An unsafe company
      leaves that answer out.

    A label that would get two different values is dropped. At most 400 pairs. Never a draft, file,
    password, resume or another application's value.
- **Filling.** The popup reads the active tab:
  - On a by-hand site (`byHandSite`, mirrored in `apps/extension/src/by-hand.ts` and held equal by
    a parity test), the code goes to the new route. Any other tab uses today's handoff route,
    unchanged. The two host lists don't overlap.
  - It fills only when the tab's site equals the answer's `site`, in the tab's main frame.
    `fillByLabel` runs in the page and checks again that the page is still https on that host.
  - It reads each visible, enabled control's label (its `<label>`s, `aria-labelledby`, then
    `aria-label`; never a placeholder or nearby text). Labels are normalized: NFKC, lowercase,
    spaces collapsed, curly quotes made straight, and a trailing `*`, `:`, `?`, `.` or
    "(required)" dropped.
  - A control is filled only when its label equals a sent label, or one of the extension's fixed
    contact labels (`First name`, `Last name`, `Email`, `Phone`, …).
  - Text inputs and textareas take the value. A select takes it only when one option's text or
    value equals it. A radio group is matched by its fieldset's legend and takes only the one radio
    whose label equals the value.
  - Never a password, file, hidden, button, submit or checkbox control. Never a control whose label
    matches two different values. It never clicks a button and never submits.
  - Paul sees counts only: "Filled N fields. Check the form, then submit it yourself."

## Acceptance criteria
- [ ] A by-hand grant is issued only for an application whose newest stop is `apply_by_hand` and
      whose job has a by-hand posting; refusals are fixed codes (api test).
- [ ] The values route serves nothing without a live grant for that application, refuses a
      handoff grant, and the handoff route refuses a by-hand grant (api tests, both directions).
- [ ] A grant works once and expires after 2 minutes; only hashes are kept (api test).
- [ ] Nothing is served when `by_hand.prefilled` can't be written (api test); the event is
      written once per grant and doesn't clear the `apply_by_hand` stop (db test).
- [ ] The values hold only contact, factual answers and banked answers; an unsafe company drops a
      `{company}` answer; conflicting labels are dropped (api unit tests).
- [ ] The extension fills only exact label matches on visible, enabled fields of the allowed kinds,
      never a password, file, hidden field or button, and nothing after the page moved (extension
      tests on plain objects).
- [ ] The popup sends a by-hand site's code to the new route, another site's to the handoff route,
      and refuses a site that isn't the answer's (extension tests).
- [ ] The extension's `byHandSite` copy agrees with `packages/domain`'s on a fixed URL list
      (parity test in `packages/domain`).
- [ ] `/verify` green in every touched package.

## Failure modes
- API down or slow: the popup says Northstar isn't running (30 s limit, as today).
- Event write fails: `503 prefill_unrecorded`, nothing served; the grant is used, Paul asks again.
- A setting or banked answer can't be rendered for a wording: that wording is left out.
- A site that words a question differently: that field stays blank for Paul (ADR-0048).
- API restart: grants are forgotten; Paul presses the button again.

## Observability
- Event `by_hand.prefilled` on `application:<id>` (feed: "You filled a job site's form from
  Northstar"), ids and counts only.
- `api.request` span attribute `northstar.by_hand.outcome` (fixed codes); the write's class on
  `northstar.by_hand.record_error`. Never a grant, label or value.

## Out of scope
- Files (resume upload), cover letters, sign-in, CAPTCHA, account steps, any click.
- Near or model-picked label matches (ADR-0048: exact only).
- "I applied" (slice 2, agent 3).

## Decisions made without Paul
- **Event name.** ADR-0048 names the event `application.by_hand_prefilled`. But
  `readApplicationProgress`, `readStepStartedAt` and `feedLine`'s `application.*` template read
  every `application.%` event as a status move. That name would clear the `apply_by_hand` stop
  after the first fill and be worded as a move. It is `by_hand.prefilled` instead. Its payload and
  key are what the ADR asks.
- **One code shape, routed by the tab.** Both kinds keep ADR-0030's `<id>.<grant>`. The popup
  picks the route from the active tab's host, since by-hand and ATS hosts never overlap.
- **Diff size** passes ~300 lines (API, db read and event, extension, web button, tests).
