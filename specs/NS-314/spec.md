# NS-314: Settings → Answers as one form with one Save

Status: in progress
Issue: #550 (Parent: #493)
Requirements: ANS-001 (factual answers), UX-020 (plain words), docs/requirements/12-ui-ux.md (no clutter)
Rules that apply: `.claude/rules/web.md`, AGENTS.md

## Why
The beta walkthrough found "Answers for application forms" was one long page of 13 questions,
each with its own form and Save button. A first-time user fills in several, presses Save once,
and loses the rest.

## Behavior
This is apps/web only. The API's `POST /settings/answers` and its checks are unchanged.

1. **One form** holds every question, under the same two headings, with one Save at the end. The
   page reads the same; only the per-question Save buttons go.
2. **What Save sends** (`changedAnswers`, plain code in `src/answers.ts`):
   - a single question whose typed value is not empty and differs from the saved one;
   - a question asked per country, skill or company (keyed) whose row has both boxes filled.

   A keyed row with only one box filled is a problem shown next to it ("Fill in both the country
   and the answer"), and is not sent. Nothing changed means nothing is sent, and the page says
   "Nothing to save: no answer changed."
3. **Sending:** one request per answer, one after another, through the API's own checks. One
   refusal doesn't stop the rest.
4. **After Save** (`saveSummary`):
   - One line at the end, for example "Saved 3 answers." or "Saved 2 answers. 1 wasn't saved: see
     the note by its question."
   - Each refused answer shows its fix by its question (the existing `answerSaveWords`), and its
     typed value stays.
   - Saved keyed rows clear, and the page refreshes the saved values.
   - Couldn't reach Northstar: the summary says nothing more was saved, and the typed values stay.
5. The Save button is disabled while saving.

## Acceptance criteria
- [ ] Tests for `changedAnswers` (unchanged, changed, blank, a half-filled keyed row, a full
      keyed row) and `saveSummary` (all saved, some refused, none changed).
- [ ] One Save button on the page (a render test), and the plain-words and phone scans pass.

## Out of scope
The API, other Settings pages, Today and the Queue (#498).
