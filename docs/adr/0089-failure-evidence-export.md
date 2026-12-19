# ADR-0089 — Failure-evidence export for a handoff engineer: codes and hashes only

**Status:** Accepted (Paul, 2026-12-19: "Yes whatever you suggest would be best" to the NS-550 plan; settled as below) · **Date:** 2026-12-19

## Context
VECTRA's Phase 1 (`specs/vectra-architecture.md` §4 item 3, approved by Paul on 2026-12-19 and
tracked in #1388) asks for a PII-scrubbed export of failure evidence, so someone helping Paul
(OBV-010's handoff engineer) can see why submissions stop without seeing Paul's data.

The evidence already exists:
- **`submission_diagnostic`** (migration 0136, append-only, one row per stopped submission):
  - a reason code;
  - up to 8 `{step, outcome}` codes, which the database checks hold codes only;
  - a screenshot PNG with its sha256.
- **`apply_submission`**, **`apply_submission_press`** and the handoff tables around it.

Four facts shape the decision:
- **The screenshot is not scrubbed.** It is the last page's pixels, which can show Paul's name,
  answers and employer. Only Paul sees it, in his own session-only diagnostic view (NS-358).
- **Some ledger columns are not codes.** `requisition_key` and `idempotency_key` are derived from
  the posting, and `application_id`, `decision_id` and `submission_id` link to Paul's rows.
- **No personal text in evidence.** Labels, values, page text, employers, URLs, codes, email bodies
  and resume text may not enter events, spans, logs or exports (ADR-0010, NS-537,
  `.claude/rules/db.md`).
- **The precedent is derive on read** (ADR-0087): read-only, candidate-scoped, fixed codes with an
  `other` fallback.

## Decision
1. **What a bundle may hold.** One JSON object, `format: "northstar.failure-evidence/1"`, for one
   candidate.
   - **Totals:** counts by reason, ATS, `{step, outcome}`, pressed, screenshot present and handoff
     outcome.
   - **Items:** one per `needs_human` attempt in the window, each with:
     - `ref`: the sha256 of the submission id;
     - codes: ATS, reason, steps, handoff outcome;
     - `pressed`: a boolean;
     - `screenshotSha256`, or null;
     - start and finish times.
   - **`bundleSha256`:** the SHA-256 of the rest as canonical JSON (keys sorted at every level,
     `canonicalJson`). To check a copy, drop that field, hash the rest the same way, and compare
     with the `evidence.exported` event. The order of keys in a file never matters.

   A code outside the domain lists reads `other`.
2. **What a bundle never holds:**
   - screenshot bytes;
   - a label, value, page text, employer or job name;
   - a URL, host or link;
   - an email body, verification code or resume text;
   - `requisition_key`, `idempotency_key`;
   - any raw id.

   The reader never *selects* those columns. Dropping them only after reading is not allowed.
3. **Built on read; Northstar stores no bundle** (under retention option A, item 6). The window
   defaults to 30 days, held to 7–365, with at most 500 items and `capped` when more exist.
4. **Who exports.** Only Paul's signed-in session (`auth: "session"`), for his own candidate,
   through `POST /evidence/export` and a Status button. Paul hands the file over himself.
   Northstar never sends it anywhere.
5. **In the feed.** Each export writes one `evidence.exported` event (actor `user`, payload
   `{ days, items, capped, bundleSha256 }`) and the span `db.funnel.failure_evidence_rows`.
   Both hold counts and a hash only. A failed read exports nothing and writes no event.
6. **Retention: Paul's decision (settled below).**
   - **A.** Nothing stored beyond the event.
   - **B.** Also an append-only `evidence_export` ledger row (needs a migration).
   - **C.** Stored bundles kept N days, then deleted (a table that isn't append-only, plus pruning).
   - **Also open:** whether the reach-back cap should be shorter.

   **Settled: option A.** Northstar stores no bundle, only the `evidence.exported` event. The file
   Paul downloads is his to keep or delete, and the export reaches back at most 365 days.

## Alternatives considered
- **Export the screenshot, redacted.** Rejected for now. Redacting Paul's pixels reliably needs
  heuristics or a model reading his page; that is its own ticket if ever.
- **Raw submission ids instead of hashes.** Rejected. A raw id points into Paul's database, while
  a hash still lets Paul find the row and tells the engineer nothing.
- **A CLI command (`funnel evidence`).** Workable, but funnel commands are Paul-only terminal
  runs. A session endpoint and a Status button match NS-546 and need no terminal.
- **Prune old screenshots as "retention".** Not offered. `submission_diagnostic` is append-only
  and trigger-guarded, and a trigger is never weakened. Expiring screenshots would be its own
  ticket and ADR.

## Consequences
- An engineer can see which steps fail, on which ATS, with which reasons and how often, and Paul
  can match any item to his own row by its hash.
- The screenshot stays only in Paul's database. Debugging that needs the picture still needs
  Paul.
- No schema change under options A and the defaults; options B and C add one.
- Full timestamps reveal when Paul applied. Dates only is the alternative (NS-550's decision 3).

## Settled on acceptance
Paul said "Yes whatever you suggest would be best" on 2026-12-19, so the agent's recommendations stand:
1. **Retention:** option A. Nothing is stored beyond the event: no migration, and no kept copy that
   could leak.
2. **Who exports:** Paul's signed-in session only.
3. **Timestamps:** full start and finish times, so an engineer can line runs up with logs.
