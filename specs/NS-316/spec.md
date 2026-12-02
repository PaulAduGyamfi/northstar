# NS-316: Apply on any career site

Status: in progress (slice 1: spec, ADR-0034 and the policy report)
Requirements: APPLY-001, APPLY-002, APPLY-003, APPLY-004, APPLY-006, APPLY-008, APPLY-012;
issue #560, parent #493
Rules that apply: ADR-0002 (Gate and gateways), ADR-0003 (no evasion, handoffs), ADR-0028 (the
form driver), ADR-0034 (Proposed: the general form filler), `.claude/rules/` for gateways

## Why
Paul: Northstar must actually apply, on any career site, hands-free for strong matches. Today,
in practice, nothing submits:
- The worker's job pipeline is off by default.
- Only Greenhouse questions are read.
- The browser driver refuses Greenhouse's current board. Its fields carry ids and no names, and
  its dropdowns are react-select comboboxes.
- Ashby's page has no form element.
- SmartRecruiters answers headless Chromium with a bot check.
- Lever's only submit is tied to an hCaptcha, which stays a handoff (ADR-0003).

## Behavior
### Slice 1: spec and ADR-0034 (Proposed)
ADR-0034 decides how a general form filler may work on any site:
- The model only picks which approved value goes in which field. It never writes a value.
- Code checks every pick.
- A required field Northstar has no approved value for stops for Paul.
- The approval pins what is typed.
- Challenges stay handoffs.

Nothing in the ADR is built until Paul accepts it.

### Slice 2: Greenhouse's current board, no ADR needed
The Playwright driver fills a field by its id when the field has no name. That is how Greenhouse's
current board writes its fields (`first_name`, `question_<id>`). The gateway's field names stay
the same, and each field is found by name or by id, never both, so the target can't be ambiguous.

It fills a react-select combobox:
1. It focuses the input and types the approved option's label.
2. It clicks the one option in that combobox's own list whose text is exactly that label.
3. It checks the combobox now shows that label.

No exact match, or more than one, is a `DriverError`, so the gateway hands off and nothing is
pressed.

The required stand-in input react-select puts after a required combobox is recognized as that
combobox's stand-in, not as an unknown unnamed field. Every other unnamed answerable field is
still refused (`unnamed_fields`). Every refusal from NS-255 stays: a hidden submit, a CAPTCHA
submit, several submits and no submit.

All of this runs behind the existing switches (`auto_apply`, `adapter:greenhouse`, the
`ats:greenhouse` breaker, `WORKER_APPLY_BROWSER`).

### Slice 3: report
How "submit by itself for strong matches" works with the stored approval policies
(`setApprovalPolicies`), and what's missing. Written to `specs/NS-316/auto-policy.md`.

### Later slices, only once ADR-0034 is accepted
- The general filler.
- Lever and Ashby questions read from the rendered page.
- Multi-page forms.

## Acceptance criteria
- [x] ADR-0034 is written with status Proposed, and linked from here and from the PR.
- [ ] The driver fills id-only fields of the recorded Greenhouse form by id. Tests run on the
  recorded structure (`test/recorded.ts`) through `collectPage` and the fake page.
- [ ] A combobox is filled only with an exactly matching option and checked afterwards. Tests cover
  no match, two matches, and a page that shows another value after the click.
- [ ] The recorded Greenhouse form no longer gets the problem `unnamed_fields` or `combobox`. A form
  with an unnamed field that isn't a combobox's stand-in still gets `unnamed_fields`. No NS-255
  refusal test is loosened.
- [x] The approval-policy report lists the gaps.

## Failure modes
Each of these is a `DriverError` (a `driver_error` handoff) or a refusal at `open`
(`form_changed`), and nothing is pressed:
- an option list that never opens;
- no exact option;
- two exact options;
- a combobox that shows another value after the click;
- an id that matches more than one element;
- a field found both by a name and by an id.

## Observability
No new event. On the `apply.submit` span, `northstar.apply.form_problem` keeps its codes. It gets
no new code (a new reason code needs a migration).

## Out of scope
- The general filler and multi-page forms (until ADR-0034 is accepted).
- Solving any CAPTCHA (never).
- Account creation.
- Changing the Gate's policy floor.

## Open questions
- Whether real Greenhouse boards show a visible reCAPTCHA (ADR-0028's open question). If they do,
  every Greenhouse submission becomes a `captcha` handoff.
- The react-select option markup (`role="option"` inside the list named by `aria-controls`) is
  react-select's documented accessibility markup. It isn't recorded from Greenhouse's live page:
  recording an open list needs a click on a real posting.
