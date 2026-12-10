# NS-374 (#794): a way out for a choice question with no answer, and which setting to add

Parent: #794 (the robustness pass of 2026-12-10). Follows `question-exit.md` (#921), which left
this gap open.

## Problem

A required choice field (a list or radio group) that isn't a factual question Northstar knows
stops the package as `not_matched` (or `no_bank_answer` when its label matched a written
question). Nothing in Northstar can fill it: typed answers and drafts are for free-text boxes only
(`draftableQuestions`), and the bank's text never equals a choice. Still, both codes also stop
free-text questions that Paul *can* fix, so the page can't offer the job site for them (#921 kept
it off to avoid sending the application twice). The application waits for good.

A required factual question with no answer stored (`no_setting`, `no_qualifier`,
`form_mismatch`) links to "Answers for application forms", but the page doesn't say which answer
to add, so Paul has to guess among 20.

## Change

1. **Its own code.** `assemblePackage` (`packages/pipeline`) gives a required choice field it
   couldn't answer, for a reason other than a factual setting (`not_matched`, `no_bank_answer`),
   the code `no_choice_answer`. Free-text questions keep their codes, so typed answers, drafts and
   the model's confirm step see what they saw before (they already skip choice fields).
2. **The exit.** `no_choice_answer` joins `NO_FIX_QUESTION_REASONS` (`packages/domain`) and the
   web's `NO_FIX_CODES`, so the application page offers "Or apply on the job site yourself" and
   "I applied" for it, as for #921's four codes. The API passes the code on (`NEEDS_CODES`) and the
   page counts it among the questions.
3. **Which setting.** A read-only `missingSettingsForApplication` (`packages/pipeline`, beside
   `draftableForApplication`) assembles the stored form again and lists, for each required
   question stopped on a factual setting, the setting's catalog key and why (`no_setting`,
   `no_qualifier`, `form_mismatch`), each key once. Never a label, value or qualifier. The API's
   `GET /applications/questions` answers it as `settings`; the application page names each one
   in the Settings page's own words (`MAIN_QUESTIONS`, `OTHER_QUESTIONS`) and links to that
   question on "Answers for application forms" (`#answer-<field>-question`). An unknown key is
   left out.

No migration: codes travel in the event's JSON payload, checked only by shape.

## Tests

- assemble: a required choice field nothing answers is `no_choice_answer`; a free-text one stays
  `not_matched`; an optional one stays blank; a factual choice with no setting stays `no_setting`.
- domain: `mayApplyByHand` takes `no_choice_answer`; the parity test holds the web list equal.
- db: `markAppliedByHand` moves an application stopped on `no_choice_answer`.
- pipeline: `missingSettingsForApplication` lists the missing setting's key once, nothing for a
  question it answered, `[]` for an application not queued.
- api: `GET /applications/questions` passes `settings` on, and a port failure stays a 503.
- web: the stop shows the exit; the missing settings read in words with their links; an unknown key
  is left out.

## Left open

A question Paul answers on the job site isn't learned; the next form asks again.
