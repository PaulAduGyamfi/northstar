# NS-603: Bounded reactive fill improvements on the extension path (generic combobox filler + `@<index>` place filling)

Status: draft — **STOPS for Paul's plan approval, and additionally needs Paul to accept ADR
amendments (see Open questions). Nothing is built until he approves.**

Requirements: APPLY-003 (generic forms: check field mappings against the actual labels and
approved values; a known adapter and a previously seen form), APPLY-006 (human handoff; one-time
prefill grant), APPLY-004 (approval policies), APPLY-012 (sensitive fields answered only from
explicit settings).

Rules that apply: ADR-0003 (automation boundaries: no CAPTCHA/stealth/fingerprint; the extension
fills, never submits, never touches a challenge), ADR-0002 (Approval Gate / gateways),
ADR-0078 (headless-send freeze — **the boundary this ticket must stay behind**), ADR-0048
(by-hand fill: fills by exact label, "never clicks, never submits"), ADR-0051 (labelled general
filler handoff fill), ADR-0080 (one-click extension fill), ADR-0083 (armed attach),
**ADR-0084 (label fill: ticks/picks/dates — which this ticket would amend)**,
`.claude/rules/extension.md`, `.claude/rules/gateways.md`, `.claude/rules/ticket-rules.md`.
Source: VECTRA audit Phase 2 item 7 (`specs/vectra-architecture.md`, branch
`origin/vectra-step1-audit`), tracker #1388 / NS-545.

## Why

Paul's VECTRA brief asked for a "micro-skill" fill engine. The audit mapped that down to one
small, compliant piece of new work: the extension's "Fill this form" (`fillByLabel`,
`apps/extension/src/by-hand.ts`) already handles text boxes, lists, legend radios, checkboxes,
**text-box** typeahead dropdowns and job dates (NS-512, ADR-0084), but two shapes still fall to
Paul every time: (1) a combobox that is a button or div rather than a text input — today it is
listed in `needsClick` and never pressed (ADR-0084 line 38); and (2) a field the page gives no
reliable label, which the headless generic reader already locates by its place in the form
(`@<index>`, `generic-collect.ts`) but the extension cannot fill at all because it fills only by
label. This ticket closes those two gaps **on the extension's user-present path only**, each
driven by a committed synthetic recorded shape, so Paul presses "Fill this form" and a few more
answers land — he still reviews and submits himself.

## Freeze (read this first)

This ticket is **extension / user-present path only** and **behind a recording** in the exact
sense the audit and the repo use:

- **Extension path only.** All new behaviour lives on the "Fill this form" path
  (`apps/extension/src/by-hand.ts`, `fillByLabel`, run by Paul's own click in the open tab). It
  touches **no headless/general-filler send path** (`packages/gateways/src/apply/browser/*`,
  `generic.ts`, `oracle*`, `ashby*`, `lever*`). ADR-0078 freezes headless sending to
  Greenhouse/Ashby/Lever/SmartRecruiters and the directive freezes headless DOM micro-fixes;
  nothing here lifts that freeze.
- **Behind a recording.** "A recording" here is a committed **synthetic** (`example.com`,
  invented people/companies) form shape, set with `setContent` and replayed in real Chromium
  behind a closed loopback proxy — exactly the `apps/extension/src/by-hand-fill.test.ts` harness
  and the gateways' `apply/test/recorded.ts` pattern. A new behaviour is enabled only for shapes a
  committed recording shows, and every behaviour is proven by a replay test that asserts the
  fill's effect and that **no button, link or submit was pressed** except the one the recorded
  shape sanctions. No live site, no captured HAR, no real cookies/tokens.
- **No evasion (ADR-0003).** The fill never solves, types into or presses a CAPTCHA, MFA,
  one-time-code or human-check control (the existing `CHALLENGE` word list, unchanged). It never
  submits the form and never presses a navigation/submit control.
- **Approval unchanged (ADR-0002).** The extension proposes/fills; it never submits under Paul's
  name and holds no outbound credential. Values still arrive only through the existing
  one-time-grant / armed-fill read (ADR-0048/0051/0080); this ticket adds no new read scope, host
  or permission, and never widens what the pasted-code read would serve.
- **Multi-tenant clean.** No single-user literal. Everything served is scoped by the application's
  `candidate_id` through the existing read paths; nothing new is keyed to one person.

## Behavior

After this ticket, `fillByLabel` does two more things on a tab that passes `byHandTarget` /
`labelFillTarget` (host + path re-checked in the page, unchanged):

### 1. Generic combobox filler (button/div combobox)

For a combobox that is **not** a text input — a `<button>`/`<div>` with
`role="combobox"` or `aria-haspopup="listbox"` and a sent answer for its label — the fill:

1. confirms the combobox is visible, seen (not tiny/transparent), enabled, not a challenge, and
   not already holding a value / already chosen;
2. reads the options of the listbox the combobox itself names (`aria-controls`/`aria-owns`,
   never a listbox found anywhere else) **before** acting, and finds **exactly one** `role="option"`
   whose normalized text **equals** the answer (same `norm` as today: NFKC, straight quotes, one
   space, trailing required-mark/colon dropped);
3. opens the list only if required to reveal that option — **see Open question 1 for whether
   opening is allowed at all and, if so, that it may only be the combobox's own toggle, never a
   submit/nav control** — and re-reads that exactly one option still matches **after** opening
   ("checked before and after the press");
4. presses that one option with mouse down / up / click only, never Enter, never the highlighted
   row, never a row that is / holds / sits inside a link, button, label, summary or form control
   (the existing `PRESSABLE` guard);
5. reads the pick back: it counts as filled only when the page marked the row selected
   (`aria-selected="true"`) or closed the list with the combobox now showing the answer;
6. on no single match, a pick that didn't hold, or the page moving during the wait: changes
   nothing it can't confirm and lists the combobox in `needsClick` for Paul (today's fallback).

All comboboxes share the existing 5-second total deadline. A combobox whose listbox the recorded
shape does not expose, or that would need any press other than its own toggle, stays in
`needsClick` (unchanged).

### 2. `@<index>` place-field filling

The server answer may carry an entry located by **place** rather than label, written in the same
`@<index>` convention the headless generic reader uses (`generic-collect.ts`: a form element's
zero-based index in the form's own ordered element list; a name/id starting with `@` is never a
place). When an entry's locator is a place:

1. the extension enumerates the page's fillable controls in a **documented, stable order that
   matches the order a recording encodes** (see Open question 3 — this parity is the risk);
2. it fills the control at that index **only** when that control is a plain visible/seen/enabled
   text box, textarea or single select (never a checkbox, radio, file, password, hidden control,
   button, combobox-needing-press, or challenge), the control is still empty, and the entry's
   value is exactly the approved one;
3. it never fills a place that is out of range, ambiguous, or whose control kind doesn't match
   what the recording expects; a mismatch fills nothing and is counted as skipped.

Place entries are used **only** for shapes a committed recording pins; the extension never
invents a place and never computes where to fill — it takes the place from the server answer, as
it already takes host/path from `fillAt` (extension.md: "Never compute where to fill in the
extension; take it from the answer").

## Acceptance criteria

Each is a replay test in `apps/extension/src/by-hand-fill.test.ts` (real Chromium, synthetic
shape, dead proxy, press log) or a parity/unit test, unless noted.

- [ ] For a recorded button/div combobox with a sent answer, the fill picks the one
  exact-text `role=option` and reads it back as taken; `result.filled` increments; `presses`
  contains no submit and no nav/link press.
- [ ] For a recorded button/div combobox where no option equals the answer (or two do), the fill
  presses no option, changes nothing, and lists the combobox in `needsClick`.
- [ ] The combobox filler never presses Enter, never the highlighted row, and never an option
  inside a link/button/label/control (extend the existing "inside a link / submit" recordings).
- [ ] The combobox filler re-reads the matching option after the list is shown and aborts the
  pick if it is no longer the single exact match (before/after check).
- [ ] A challenge-worded combobox (robot/CAPTCHA/verification/OTP/MFA) is never opened, pressed or
  filled, whatever was sent.
- [ ] For a recorded shape with a place-addressed entry, the fill sets the text box / textarea /
  select at that place to the approved value and increments `result.filled`; a place pointing at a
  checkbox/radio/file/password/hidden/button/combobox/challenge fills nothing (skipped).
- [ ] A place out of range, or whose control is non-empty, fills nothing.
- [ ] The extension's control-enumeration order used for place resolution is covered by a test
  that pins it against the order a recording encodes (parity).
- [ ] If the server answer carries a `place` entry kind, `looksLikeValues` / `looksLikeLabelFill`
  (and the API input schema) accept it and reject malformed places; a parity test
  (`one-click-parity.test.ts` / `by-hand-parity.test.ts`) fails if the extension and domain copies
  diverge.
- [ ] `plain-words.test.ts` still passes (no banned words / status codes in any new popup string).
- [ ] `pnpm --filter northstar-extension test` (and `--force` for the cross-copy parity tests)
  passes; `/verify` summary pasted.

## Failure modes

- **Page moves mid-fill** (the combobox wait, or between enumerate and fill): the existing
  `moved()` check returns `{ ...result, moved: true }` and the popup shows the "moved partway"
  message; nothing further is touched.
- **List never appears / option never resolves within 2s (5s total):** the combobox is left in
  `needsClick`; Paul sees "Needs your click"; nothing is pressed.
- **Place parity drifts** (server's recorded index ≠ extension's enumeration): the control-kind
  guard and "still empty / exact value" checks mean a drifted place fills the wrong-kind control
  → skipped, not mis-filled; the parity test is the guard that catches drift at build time. (This
  is the ticket's main risk — see Open questions.)
- **Everything the fill can't confirm** stays Paul's: `needsClick` / skipped counts, never a
  silent wrong fill. The extension never submits, so a mis-fill is always visible to Paul before
  he submits by hand (NS-436/NS-446 spirit: no inferring, no blind action).

## Observability

The extension has no server spans on this path; Paul sees **counts only** in the popup
(`byHandFilledMessage`: filled / skipped / `needsClick`), unchanged in shape. No field value,
label, place index, host or job-site text is ever logged, stored, or put in a message
(extension.md; NS-537). The one-time grant / arm read and its `*.prefilled` event on the API side
are unchanged — this ticket adds no event and no new field to any event.

## Out of scope

- **Any headless / general-filler send path** — `packages/gateways/src/apply/browser/*`,
  `generic.ts`, Ashby/Lever/Oracle/Workday fill or submit. ADR-0078 freeze is untouched; no new
  headless DOM micro-fix.
- Lifting the ADR-0078 freeze for any site (needs a recorded confirmation page + receipt check +
  an ADR-0078 amendment — Paul's decision, not here).
- Any submit, button-press for navigation, account step, sign-in, or challenge handling.
- Self-healing / learned / model-driven locators, Set-of-Mark vision, a combobox opened by
  anything but its own toggle, matching an option by containment, or guessing an unmarked field
  (gateways.md; VECTRA §5 out-of-scope).
- New dependency, DB schema change, new table, new read scope, host or Chrome permission.
- Changing what the server decides a value should be (grounding/eligibility stays
  `packages/domain`/`profile`); this ticket only fills values already approved and served.

## Open questions

These are **decisions for Paul and need ADR work an agent will not accept**. The ticket cannot be
built until Paul resolves 1 and (for slice 2) 2–3.

1. **Pressing a button/div combobox contradicts accepted ADR-0084.** ADR-0084 line 38 says
   "Button dropdowns: a dropdown that isn't a text box is **never pressed**," and line 50 "It
   never submits and **never presses a button or link**." Slice 1 proposes pressing the
   combobox's **own toggle** (not a submit/nav/link) to reveal its listbox, then picking one
   exact-text option. **This needs a new ADR amending ADR-0084** (and transitively ADR-0048 /
   ADR-0051). Agents never accept such an ADR — Paul must. Sub-question: may the filler press the
   combobox's own toggle button to open the list, or only act when the recorded shape already
   exposes the listbox without a press? The former is what makes the feature useful; the latter
   keeps "never presses a button" literally intact but fills almost nothing new.
2. **Filling by place (not label) contradicts ADR-0048/0051's "by exact label" rule.** Slice 2
   lets the extension fill a field located by `@<index>` rather than by its visible label. ADR-0048
   fills only by exact label; extension.md says fill "only by exact label" and "never compute
   where to fill." **This needs an ADR amendment** deciding that a place, pinned by a recording and
   served by the server, is an allowed locator on the extension path. Paul's decision.
3. **Server surface + parity for place entries.** To carry a place, the server answer
   (`ByHandValues` / `LabelFill`, `apps/api/src/by-hand.ts`, the `packages/domain` copies) and a
   **producer** that emits a place only from a recorded shape must change — a multi-package change
   (api + domain + web/pipeline producer + parity tests), likely **> ~300 lines**, i.e. a
   stop-and-ask / "decide and record" point. Where should the place producer live, and is a place
   entry served on the by-hand path, the labelled-handoff path, or both? Needs Paul.
4. **Changing an existing assertion.** Slice 1 changes `by-hand-fill.test.ts`'s current assertion
   that a button dropdown "leaves … for Paul's click, and presses nothing" (line 102). Changing an
   existing assertion is itself a stop-and-ask trigger (AGENTS.md); it is listed here so Paul sees
   it is an intended product change, not a loosened test.
5. **Split into two tickets?** The audit itself says "each behind its own recording **and spec**."
   Given 1–4, consider splitting NS-603 into NS-603a (generic combobox filler, extension-only,
   contained) and NS-603b (place filling, multi-package). Paul's call.
