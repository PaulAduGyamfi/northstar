# NS-316: Apply on any career site

Status: in progress (slice 1 in #563; slice 2 in #579 and #584; slice 3 in #597; slice 4: the generic package's shape)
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

These rules hold for every combobox:
- The approved label must be one of the stored form's choices for that question. The producer
  checks this (`pickChoice`, `not_a_choice` in `packages/pipeline`). The Gate doesn't. The driver
  adds its own check: it clicks only an option the live page shows with exactly that text.
- The option list is the one element the combobox's `aria-controls` names. It may sit outside the
  form, but it must have `role="listbox"`.
- Exactly one `role="option"` in it must have text equal to the label. A "Create …" option or
  leftover typed text is no match.
- A combobox given several values (multi-select) is refused.
- After the click, the driver checks that the combobox shows the label. It checks again in the
  re-read just before submit (NS-256), since a script can reset it.

An id is used only when it is that control's alone in the form. Two controls with the same id, or
an id equal to another control's name, refuses the form (`ambiguous_ids`). A radio or checkbox is
never found by id. A field found by id is located inside its form with an escaped `[id="…"]`
selector, and must match exactly one element. Uploads find their field the same way.

react-select puts a required stand-in input after a required combobox. It is recognized as that
combobox's stand-in, not as an unknown unnamed field, only when it meets all of these:
- it has no name, id or type;
- it is marked `tabindex="-1"` or `aria-hidden="true"`, as react-select's `RequiredInput` is;
- it follows a required combobox, with only `type="button"` buttons between them (react-select's
  own clear and indicator buttons);
- it is the only stand-in for that combobox.

The first recording (2026-11-27) kept only tag, type, name, id, role and the required flag, so that
form, exactly as recorded, is still refused as `unnamed_fields`.

Paul approved one more recording on 2026-12-02: one public posting he chose, GETs to
job-boards.greenhouse.io only. It kept both marks, and showed react-select's `type="button"` between
each required dropdown and its stand-in. That recording (`greenhouseBoard2026`, synthetic ids, no
labels or company) opens as a form. The page's script hosts were refused, so no dropdown list was
opened. The option list's markup is still react-select's documented one, not a recorded one.

A `method="get"` form is never submitted natively, since that would put Paul's answers in the URL.
From the click on, the route handler aborts any main-frame navigation that carries a query string.
Greenhouse's own script sends the form instead.

Known risk: if Greenhouse's own confirmation URL carries a query string, that redirect is aborted
too. The run then finds no confirmation and becomes a handoff, which fails small. It needs one
check against a real confirmation URL.

A submit button with its own `formmethod`, `formaction`, `formtarget` or `formenctype` would change
how the form is sent, so the form is refused (`submit_overrides`).

The option the driver clicks must be a plain `div`, `li` or `span` with no `form` attribute, and
not inside a button, link, label, `summary` or form control. A click there could submit or leave
the page before the driver's own checks. Such an option is a `DriverError`, and nothing is clicked.

The list's id must belong to exactly one element in the whole page.

The recorded form may still be refused by an NS-255 submit rule. That is a handoff, not a reason to
loosen the rule. Every other unnamed answerable field is
still refused (`unnamed_fields`). Every refusal from NS-255 stays: a hidden submit, a CAPTCHA
submit, several submits and no submit.

All of this runs behind the existing switches (`auto_apply`, `adapter:greenhouse`, the
`ats:greenhouse` breaker, `WORKER_APPLY_BROWSER`).

### Slice 1 also: the report
How "submit by itself for strong matches" works with the stored approval policies
(`setApprovalPolicies`), and what's missing. Written to `specs/NS-316/auto-policy.md`.

### Slice 3: the Gate derives `adapter` from the package's ATS (ADR-0034 item 9)
ADR-0034 is accepted (#577). Before any generic package can exist, the Gate stops assuming every
package has a deterministic adapter:
- `adapterKindOf(ats)` (`packages/domain`, `apply-package.ts`) reads an ATS on
  `DETERMINISTIC_ADAPTER_ATS` as `known` and anything else as `generic`: an unknown ATS, the
  general filler's packages, and names like `__proto__` or `Greenhouse` that aren't on the list
  exactly.
- `DETERMINISTIC_ADAPTER_ATS` is its own literal, not `APPLY_ATS`, so widening the package schema
  for a new ATS never makes it `known` by accident. A test pins it to the four names, and a parity
  test in `packages/gateways` checks it equals the ATSs the gateway has an adapter for
  (`ADAPTER_ATS`).
- `derivePackage` (`packages/db`, `package-approval.ts`) sets `adapter: adapterKindOf(pkg.ats)` in
  place of the fixed `"known"`, and so does the producer's `assemblePackage` (`packages/pipeline`),
  whose facts the Gate never takes. `evaluatePolicies` already fails `generic` on `adapter`, so a
  generic package never goes by policy.

Today every stored package's ATS is on `APPLY_ATS`, so nothing changes at run time. ADR-0034 item
9's test, filing a generic package under a policy that would approve a known one, comes with the
slice that widens the package schema.

### Slice 4: the generic package's shape (ADR-0034 items 1, 2, 3, 5 and 6)
Plain data in `packages/domain` (`generic-package.ts`), with no caller yet:
- `GenericApplicationPackage`: `ats` is the literal `generic` (so a deterministic adapter's name
  can't ride along), an https apply URL, Paul's contact, the tailored resume, the first page's
  `fieldListSha256` and its map, and the later-page values he allows.
- A mapped field holds its locator, a value key (`contact.*`, `setting:<field>[:<qualifier>]`,
  `answer:<code>` or `file:resume`; never free text), the picked option's index for a choice, and
  the resolved value. Locators and later-page keys are each unique.
- `GenericFormPage` and `fieldListSha256`: per field in page order its locator, kind, required
  flag, label (at most 200 characters, null when hidden characters were found), options and max
  length, plus the form's action host and method.
- `genericPackageSha256` hashes the whole package with the same `canonicalJson` as
  `packageSha256` (moved to `canonical-json.ts`, unchanged).

It is a separate schema, not a wider `ApplicationPackage`, so the deterministic path (the Gate's
checks, the Apply Gateway, handoffs, push payloads, the extension) is untouched until each one
learns the generic kind in its own slice.

### Later slices
- Filing a generic package with the Gate: `adapter` `generic`, `formSeenBefore` always false, and
  item 9's test (a generic package filed under a policy that would approve a known one waits for
  Paul).
- The general filler.
- Lever and Ashby questions read from the rendered page.
- Multi-page forms.

## Acceptance criteria
- [x] ADR-0034 is written with status Proposed, and linked from here and from the PR (#563).
- [x] The driver fills id-only fields of the recorded Greenhouse form by id. Tests run on the
  recorded structure (`test/recorded.ts`) through `collectPage` and the fake page.
- [x] A combobox is filled only with an exactly matching option and checked afterwards. Tests cover
  no match, two matches, and a page that shows another value after the click.
- [x] The recorded Greenhouse structure, with react-select's stand-in attributes, opens as a form.
  The recording exactly as kept still refuses. A form with an unnamed field that isn't a stand-in
  still gets `unnamed_fields`, and an id-less combobox still gets `combobox`. No NS-255 refusal is
  loosened.
- [x] A `method="get"` form's native submit (a navigation with a query string) is aborted.
- [x] The approval-policy report lists the gaps.
- [x] Slice 3: `adapterKindOf` reads only `DETERMINISTIC_ADAPTER_ATS` as `known`, pinned to the
  four names (`apply-package.test.ts`) and to the gateway's adapters (`adapters.test.ts`), and the
  Gate's facts use it (the existing `package-approval.test.ts` keeps a Greenhouse package `known`).
- [ ] Slice 4: `parseGenericPackage` accepts a mapped package and refuses another ATS, a non-https
  URL, a free-text value key, a repeated locator or later-page key, and an unknown key, by field
  name only; `fieldListSha256` and `genericPackageSha256` change with every part they cover
  (`generic-package.test.ts`).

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
No new event. On the `apply.submit` span, `northstar.apply.form_problem` gains two span-only codes:
`ambiguous_ids` and `submit_overrides`. The handoff's reason code stays `form_changed`, so no
migration is needed.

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
