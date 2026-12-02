# ADR-0035 — "Form seen before" means every required question was sent before

**Status:** Proposed · **Date:** 2026-12-02 · **Amends:** how APPLY-003's "no autonomous submit on
unseen form shapes" is checked (`formSeenBefore`, NS-227 slice 5)

## Context
Paul chose auto-approve policies for hands-free submitting (APPLY-004, ADR-0002, #572). Every
policy requires `formSeenBefore`, and that requirement isn't configurable: it is APPLY-003's
floor.

Today `readPackageInputs.seenBefore` (`packages/db/src/package-read.ts`) is true only when:
- another job's application went out through the Apply Gateway (its `apply_submission` row
  finished `submitted`);
- that job's stored form has the **same SHA-256** on the same ATS.

That hash covers the whole question list (`job-form-write.ts`): every field name, label, kind,
choice and group. Field names hold Greenhouse's question ids, which the recordings suggest are
numbered per posting. So two postings almost never share a hash, even at one company, and no
policy ever approves anything (`specs/NS-316/auto-policy.md`, gap 2).

What APPLY-003 protects against is a **question Northstar never answered and Paul never saw
sent**: an odd label, a choice list it hasn't met, a new kind of field. A form is made of
questions, so the floor can be checked per question without loosening its intent.

## Decision
1. **A question's shape** is a value computed by code in `packages/domain`
   (`questionShape(question)`). It is the SHA-256 of these parts:
   - the ATS;
   - the field's kind;
   - its required flag;
   - its label, after `normalize` (`text-normalize.ts`);
   - its sorted, normalized choices.

   The field name and question id are left out, so the same question on two postings has one
   shape.
2. **A shape is seen** when an application the Apply Gateway sent had that shape among its
   form's required questions, and the shape's field was filled in that package. Concretely:
   - the application's `apply_submission` row finished `submitted`;
   - the form is the job's newest form read before the submission started, the same rule as
     today.

   Paul's own submissions (by hand, or "I submitted it" on a handoff) never count, also as today.
3. **`formSeenBefore` is true** only when every required, answerable question of the package's
   form has a seen shape. The standard contact, resume and cover-letter fields and hidden fields
   are left out, as `formQuestions` already does. A form with no such question is seen when any
   application to the same ATS went out.
4. **A label `isDisguisedLabel` or `isNegatedQuestion` flags never has a seen shape**, even when
   the same text went out before. A disguised or negated question always waits for Paul.
5. **The Gate computes it, never the producer.** `requestPackageApproval` reads the stored forms
   of submitted applications itself (`packages/db`, read-only, the candidate's own rows), as it
   reads every other fact. The producer's `formSeenBefore` stops being an input to the Gate.
6. **No new table.** Shapes are computed from stored `job_form` rows. An index or a stored shape
   column can come later if the query grows slow; that would be a migration with its own ticket.
7. **Observability.** On the `approval.request` span: how many required questions there were and
   how many were seen (counts only, never a label).

## Alternatives considered
- **Keep the whole-form hash:** it is the strictest reading, but it means auto-approval never
  happens, so Paul's chosen autonomy is unreachable.
- **Hash the form without field names:** closer to today, but one extra optional question on a
  posting still makes the whole form unseen, and that question is no risk if it is left blank.
- **Count Paul's own approvals as "seen":** it would reach autonomy sooner, but "seen" would then
  mean Paul read it, not that a submission with it went through. APPLY-003 talks about submitting.
  Rejected; a later ADR can revisit it.
- **Let the model judge whether two questions are "the same":** rejected. Code decides policy
  facts (ADR-0002).

## Consequences
- + The first application that asks a given question waits for Paul, as before. Later postings
  that ask only questions already sent can go by policy.
- + Different postings at one company, and common Greenhouse questions across companies, become
  "seen" after one approved submission each.
- − Two questions with the same normalized label and choices but different meaning, say from
  different companies, count as one shape. The label and choices are what Paul approved, so the
  risk is limited to context the label doesn't carry.
- − The Gate reads more stored forms per request.
- This doesn't change the other conditions: fit, a known adapter, answer reuse and free-text
  length still apply. Factual answers are ADR-0036.
- Open question: whether an optional question with a value filled in should also need a seen
  shape. This ADR says no, because optional answers still face the answer-reuse condition.
