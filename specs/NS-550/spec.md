# NS-550: Export failure evidence for a handoff engineer, codes and hashes only

Status: approved (Paul, 2026-12-19: "Yes whatever you suggest would be best"; decisions settled as recommended, see "Decisions for Paul")
Requirements: OBV-010, OBV-001, OBS-001, RES-* (fail small), NFR-SEC-004
Rules that apply: ADR-0010, ADR-0012, ADR-0059, ADR-0087; `.claude/rules/db.md`,
`.claude/rules/api.md`, `.claude/rules/tests.md`; NS-537 (no Paul text in evidence)
Parent: #1388 (VECTRA, `specs/vectra-architecture.md` §4 Phase 1 item 3, on branch
`vectra-step1-audit`), issue #1398

## Why

When a submission stops at `needs_human`, Northstar already writes one append-only
`submission_diagnostic` row (migration 0136, NS-389):
- the ending's reason code;
- the steps it reached, as `{step, outcome}` codes (at most 8);
- a screenshot of the last page and its sha256.

Today only Paul's handoff card reads the step codes. If someone helps Paul debug why forms fail (a
"handoff engineer", OBV-010), there is no way to give them the evidence without handing over his
database, which holds his screenshots, answers and employers.

This ticket adds an export: one JSON bundle of the failure evidence that an engineer can read
without seeing anything of Paul's.

## What already exists (read on main, 2026-12-19)

- **`submission_diagnostic`** (`packages/db/src/apply-schema.ts`):
  - `reason` is a `NEEDS_HUMAN_REASONS` code.
  - `steps` is checked by the database to hold codes only (`DIAGNOSTIC_STEPS`: open, fill, submit,
    close; `DIAGNOSTIC_OUTCOMES`).
  - `screenshot_png` holds **unscrubbed page pixels**, which can show Paul's name, answers or
    employer.
  - `screenshot_sha256` is checked to be the PNG's own hash.
  - The table is append-only, with an update/delete/truncate trigger, and has one row per
    submission.
- **`apply_submission`**:
  - Safe to export: `ats` (a code), `status`, `reason`, `started_at`, `finished_at`.
  - Not safe: `requisition_key` and `idempotency_key` are derived from the posting, and
    `application_id` and `decision_id` link to Paul's rows.
- **`apply_submission_press`**: submit was pressed, or may have been.
- **`apply_handoff` / `apply_handoff_done`**: whether Paul finished the handoff, and its outcome
  code (`HANDOFF_OUTCOMES`).
- **NS-546 / ADR-0087** (`run-telemetry-read.ts`, `run-telemetry.ts`, `apps/api/src/telemetry.ts`):
  the same ledger read for rates. This ticket follows its shape:
  - a read-only db reader inside a span;
  - pure shaping code in `packages/funnel`;
  - a session-only API endpoint;
  - codes that fall back to `other`.
- `screenshot_png` is shown only to Paul himself, through `readDiagnostic` and the API's session-only
  diagnostic view (`apps/api/src/diagnostic.ts`, NS-358). Nothing else reads it.

## Behavior

### What a bundle holds (and never holds)

One JSON object, `format: "northstar.failure-evidence/1"`, for the session's candidate only:

- **`generatedAt`**, **`window`** `{ days, since }` and **`capped`** (true when more rows existed
  than the limit).
- **`totals`** (counts only):
  - the items;
  - by reason code;
  - by ATS code;
  - by `{step, outcome}`;
  - pressed or may-have-pressed;
  - with a screenshot;
  - by handoff outcome, including `open`.
- **`items`**, newest first, one per `needs_human` attempt in the window:
  - `ref`: the sha256 hex of the submission id. Paul can find the row from it; the engineer can't
    reverse it.
  - `ats`: an `SUBMISSION_ATS` code, else `other`.
  - `reason`: a `NEEDS_HUMAN_REASONS` code, else `other`.
  - `steps`: `{step, outcome}` codes, each parsed against the domain lists, else `other`.
  - `screenshotSha256`, or null. **Only the hash, never the image.**
  - `pressed`: boolean.
  - `handoffOutcome`: a `HANDOFF_OUTCOMES` code, `open`, or null when there is no handoff.
  - `startedAt` and `finishedAt`.
- **`bundleSha256`**: the sha256 of the canonical JSON (keys sorted at every level, the domain's
  `canonicalJson`) of everything above, so a copy can be
  checked against the `evidence.exported` event.

**Never in a bundle:**
- the screenshot bytes;
- a field label or value, page text, employer or job name;
- a URL, host or link;
- an email body, verification code or resume text;
- `requisition_key`, `idempotency_key`, or any raw id (application, decision, submission,
  candidate).

The reader never **selects** those columns. Leaving them out at the end is not enough
(NS-537).

### Bounds

- **Window:** 30 days by default. The endpoint takes 7 to 365 whole days and refuses anything else
  with a 400; `evidenceWindow` also holds a value to those bounds, as ADR-0087's window does.
- **Size:** at most 500 items, the newest. Beyond that, `capped: true`. The totals count the items,
  and `stoppedInWindow` counts every stop in the window (a count query).

### Who exports, and how

- `POST /evidence/export` uses `auth: "session"`: only Paul's signed-in session, for his own
  candidate. The extension's token never opens it.
  - It returns the bundle as JSON.
  - It's a POST, not a GET, because exporting writes one event.
- Slice 2 adds a **Download failure evidence** button on Status, in its own folded card "Help
  with applications that stopped" (see the slice 2 plan for why not "Needs your attention"). It
  saves the JSON as `northstar-failure-evidence-<date>.json`.
- Paul hands the file to the engineer himself. Northstar never sends it anywhere.

### Feed and tracing

- **Event:** each export writes one domain event `evidence.exported`:
  - actor `user`, aggregate `candidate:<id>`;
  - payload `{ days, items, capped, bundleSha256 }`, numbers and a hash only.
- **Span:** `db.funnel.failure_evidence_rows`, with counts only.
- If the read fails, nothing is exported and no event is written. The endpoint answers with the
  standard error, and no partial bundle is returned.

## Plan (two slices, each its own PR, each green)

**Slice 1: reader, shaper, endpoint (~250 lines with tests).**
1. **`packages/db/src/failure-evidence.ts`:** `readFailureEvidenceRows(db, candidateId, since,
   limit?)`, and `recordEvidenceExport` beside it.
   - Selects only the allowed columns from `apply_submission` ⟕ `submission_diagnostic`
     (`screenshot_sha256`, **not** `screenshot_png`) ⟕ `apply_submission_press` ⟕ the handoff
     tables, inside `inSpan`.
   - **Tests on PGlite:**
     - another candidate's rows never appear;
     - `screenshot_png`, `requisition_key` and `idempotency_key` are never in the result (each
       seeded with a marker string and asserted absent from the JSON);
     - the window and the cap hold.
2. **`packages/funnel/src/failure-evidence.ts`:** `failureEvidence(rows, now, days)`, pure code.
   - It parses codes against the domain lists (else `other`), hashes refs, builds totals and
     computes `bundleSha256`.
   - **Tests:**
     - unknown codes become `other`;
     - the same rows give the same `bundleSha256`;
     - no raw uuid appears anywhere in the bundle;
     - the totals match the items when not capped.
3. **`apps/api/src/evidence.ts`:** the session endpoint plus the `evidence.exported` event,
   wired in `bin.ts`.
   - **Tests:** no session gives 401; it returns only the session candidate's bundle; exactly one
     event per export; a failed read writes no event.

**Slice 2: Status button and docs (~120 lines).**
- **Status:** its own folded card, "Help with applications that stopped", with the button
  (`app/health/failure-evidence.tsx`, words and checks in `src/failure-evidence.ts`). It isn't
  inside "Needs your attention" as first planned, because that card hides when nothing is stuck.
  The button posts once, checks the answer is the evidence file, saves the API's text exactly
  (so its hash still checks out) from a revoked `blob:` URL, and says how many stops it covers.
- **Runbook:** a section in `docs/runbooks/beta.md` ("Get help with applications that stopped")
  on what the file holds and what it never holds.
- **Rules:** the db line landed in slice 1 (`.claude/rules/db.md`); slice 2 adds the page's line
  to `.claude/rules/web.md`. `.claude/rules/api.md` covers only the public route, so it is left
  as is.

**Not in this plan:**
- No schema change and no migration.
- No new dependency (`node:crypto` for sha256).
- Nothing in `packages/gateways`.
- No prompt or model.

Retention options B and C below would each add a migration and move this ticket into the db
lane.

## Decisions for Paul

**Settled 2026-12-19, as recommended:** retention option A; session-only export; full timestamps;
ADR-0089 accepted.

1. **Retention policy for evidence bundles: Paul's call; this plan does not pick one.** Under this
   plan Northstar stores no bundle (it is built on read), so "retention" is about the files Paul
   downloads, and about the evidence the export can reach:
   - **A. Nothing stored.** The bundle is ephemeral. Each export records only the
     `evidence.exported` event (append-only, kept like every event). The file Paul hands over is
     his to keep or delete. The export reaches back at most the window cap (365 days).
   - **B. A ledger of exports.** As A, plus an append-only `evidence_export` row per export (the
     window, item count and `bundleSha256`; never contents). This needs a migration and the db
     lane.
   - **C. Stored bundles with a time limit.** Northstar keeps each bundle for N days so it can be
     downloaded again, then deletes it. This needs a table that is **not** append-only, plus a
     pruning loop. It is the only option that deletes, and the heaviest.
   - **Also open:** whether the 365-day reach-back cap (or a shorter one) should itself be the
     retention limit for what the export may include.
   - The source screenshots in `submission_diagnostic` are kept forever today (append-only,
     trigger-guarded). Pruning them would mean weakening a trigger, which is never done, so it
     isn't offered here. If Paul wants screenshots to expire, that is its own ticket and ADR.
2. **Who may export:** proposed as Paul's signed-in session only. Should anyone else (a second
   account, a token) ever be able to? Proposed: no.
3. **Timestamps:** proposed as full `startedAt`/`finishedAt` times, which an engineer needs to
   line runs up with logs. The alternative is dates only, which reveal less about when Paul
   applied.
4. **The draft ADR** (`docs/adr/0089-failure-evidence-export.md`, **Proposed**; 0089 agreed
   with the orchestrator, since NS-549 takes 0088). It records:
   - what a bundle may contain;
   - that the screenshot is excluded;
   - session-only export;
   - the event;
   - Paul's retention choice.

   Paul accepts or amends it (ADR-0016 item 6).

## Acceptance criteria

- [ ] A bundle holds only the fields listed above. A test seeds marker strings in
      `screenshot_png`, `requisition_key`, `idempotency_key` and the raw ids, and asserts none
      appears in the bundle's JSON.
- [ ] Only the session's candidate's rows appear, and another candidate's never do.
- [ ] Unknown codes read `other`. The same rows give the same `bundleSha256`.
- [ ] Each export writes exactly one `evidence.exported` event with numbers and a hash only. A
      failed read writes none.
- [ ] No session gives 401. The extension's token is refused.
- [ ] The window is held to 7–365 days, and items are capped at 500 with `capped: true`.
- [ ] Lint, typecheck and tests pass in `packages/db`, `packages/funnel` and `apps/api` (and
      `apps/web` for slice 2).

## Failure modes

- **The read fails or times out:** no bundle and no event. The standard error, and Status is
  unaffected.
- **A row with a code outside the lists** (an old or corrupt row): it reads `other`, and is never
  passed through as text.
- **A huge history:** the 500-item cap and `capped: true`. The totals describe the items kept;
  `stoppedInWindow` (a count query) says how many stops there were in all.
- **Two exports at once:** two events, and two bundles that differ only in `generatedAt` (and so
  `bundleSha256`) if nothing changed in between.
  Exporting is safe to repeat.

## Observability

- **Event:** `evidence.exported`, in the feed.
- **Span:** `db.funnel.failure_evidence_rows`.
- Both carry counts and a hash only.

## Out of scope

- **Pruning or rewriting `submission_diagnostic` or its screenshots** (append-only).
- **Sending the bundle anywhere** (an email, an upload, an issue).
- **Screenshot redaction.** Blurring a screenshot to make it shareable is model or heuristic work
  on Paul's pixels, a separate ticket if ever.
- **`docs/operations.md`** (OBV-010's full handoff guide): its own ticket.
- **Anything in VECTRA §5** (stealth, proxies, CAPTCHA, auto codes).

## Open questions

The four Paul decisions above. Nothing is built until Paul approves this plan.
