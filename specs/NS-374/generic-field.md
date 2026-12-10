# NS-374 item 10, general filler: this application's own answers on generic forms

Parent: #794 item 10 (ANS-004, ANS-006, APPLY-001). Follows slice 2 (#917), which drafts and uses
answers to a form's unmatched question on Greenhouse forms only. No migration.

## Problem
The general form filler (`generic.ts`, `prepare-generic.ts`), Ashby pages included, maps a field
only to a contact detail, a setting, a banked answer or a file. A required free-text question no
catalog question matches stops the package as `unmapped_required` for good. Nothing drafts it,
Paul can't type an answer on `/pipeline/<id>/answers` (that page lists only Greenhouse forms'
questions), and an approved `this_application` answer would never be used.

## Decisions (orchestrator, under Paul's standing approval)
- **A new value key, `{ source: "this_application" }`.** The field is the key's own locator, so it
  holds nothing else. The Gate resolves it again from storage (`readFieldAnswers`, through
  `readPackageInputs`), so a producer can't put text there that Paul didn't approve.
- **The read page is stored as a `job_form` row with ats `generic`.** That table holds the
  employer's form text already, is bounded and append-only, and needs no migration. The questions
  keep the generic kind and the length limit as two optional fields, so a Greenhouse form hashes
  as before. With the page stored, the existing draft step and the typed-answer page find a
  generic job's questions through `draftableForApplication`, as for Greenhouse.
- **Only Greenhouse forms offer extra file uploads** (`extraFileFields`' callers check the ats).
  Generic packages don't carry extra files.
- **A negated or disguised label is never drafted or filled** on a generic form: the general
  filler and its Gate already refuse such labels any value (`label_refused`).

## What it does
1. **Store the page** (`prepareGenericPackage`): after a read that answers a form, the page's
   fields are saved with `saveJobForm` (ats `generic`). The same page stores nothing.
2. **Use** (`codePicks`, `checkFieldMap`): a free-text field code finds no other key for takes
   `this_application` when the application's approved answer for that locator was for exactly
   this question (`askedAs`, now in `packages/domain`). It is filled through `adaptAnswer` (its
   `{company}` slot; never cut).
3. **Gate** (`requestGenericPackageApproval`): `this_application` resolves only on the first page,
   on a text or textarea field whose label is still the stored question, to the stored answer with
   only `{company}` filled. Never on a later page. Every value already counts `new`.
4. **Draft** (`draftableForApplication`): for a generic job, the stored page is mapped again. A
   required free-text field with no value is offered: a narrative question with no banked answer,
   in the canonical wording (banked later), else the employer's words for this application only.
   Bankable questions come first.
5. **Type** (`/pipeline/<id>/answers`): the same list, with no change to the API.

## Tests
- A stored generic page round-trips, and a Greenhouse form hashes as before.
- An approved answer for the field fills it; a reworded question, another field or another
  application's answer fills nothing; the value counts `new`.
- The Gate refuses `this_application` with another text, on a choice field, on a reworded label
  and on a later page.
- `draftableForApplication` lists a generic job's unmatched and unbanked narrative questions; a
  negated, optional, choice or disguised one is never listed.
- Extra file fields are never offered from a generic page.
