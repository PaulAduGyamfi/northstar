# NS-605: Offline replay corpus of synthetic ATS shapes + a "replay corpus coverage" metric

Status: approved (Paul, "start", 2026-12-24); implemented in PR #1543.
Requirements: VECTRA audit §4 Phase 4 item 10 (`specs/vectra-architecture.md` on
`origin/vectra-step1-audit`); AGENTS.md "Tests and evals" (recorded fixtures, synthetic only);
OBV-008 named only to scope it OUT (that is item 11, not this ticket).
Rules that apply: ADR-0003 (no evasion), ADR-0078 (headless-send freeze), ADR-0028 (browser
driver tests run on the fake page / stand-in DOM, never a live site), ADR-0034 (general filler),
ADR-0016 item 6 (an agent may not accept/amend a locked ADR). Ticket history: NS-142 (recordings),
NS-255/#353 (`formProblem` refusals), NS-316 (id-only fields, react-select), NS-373 (`ashby2026`),
NS-436/NS-459 (never infer submission). `.claude/rules/gateways.md`, `.claude/rules/tests.md`.

Parent: #1388 (NS-545, VECTRA tracker). This is VECTRA Phase 4, item 10.

## Why

VECTRA plane 7 wants confidence that the deterministic apply readers keep behaving the same across
the range of ATS page shapes we have seen, without ever touching a live site. Northstar already
has that raw material: `packages/gateways/src/apply/test/recorded.ts` holds structure-only,
synthetic (`example.com`) recordings of real application pages, replayed offline through the
in-page reader with no browser and no network. What is missing is (a) a single declared *corpus*
of those shapes and (b) a **"replay corpus coverage" metric** that proves every synthetic shape we
keep is actually replayed and asserted, and that the reader's known outcome branches each have at
least one synthetic fixture exercising them. This is test infrastructure and a test-time metric
only. It adds no submit behaviour and does not touch the live path, consistent with the ADR-0078
freeze and ADR-0003.

## Behavior

After this ticket:

1. `recorded.ts` is extended with a **corpus registry**: a typed, in-repo list that names every
   synthetic recorded shape it already exports (`greenhouse`, `greenhouseBoard2026`, `lever`,
   `smartrecruiters`, `ashby`, `ashby2026`), each with a stable id, its ATS code, and the
   deterministic **replay verdict** the existing readers produce for it.

2. A plain-code **replay** runs each corpus shape through the existing offline readers only —
   `recordedPage(shape)` builds the stand-in DOM and `collectPage` / `pickForm` / `formProblem` /
   `challengeOf` classify it — producing one `ReplayVerdict` per shape. No Playwright, no network,
   no files: exactly the mechanism `recorded.test.ts` and `refuse.test.ts` already use.

3. A **"replay corpus coverage" metric** is computed over synthetic fixtures only and surfaced as a
   test assertion (and an optional printed summary line in that test). Two numbers:
   - **Corpus coverage** — the fraction of declared corpus shapes that are replayed and whose
     verdict matches the registry. Enforced at 100%: a shape added to `RECORDED` but not to the
     corpus (or replayed without an assertion) fails the test, and vice versa.
   - **Branch coverage** — of the enumerated universe of reader verdict classes (form openable;
     no-form handoff; captcha handoff; and each `formProblem` refusal reason: `unnamed_fields`,
     `combobox`, `ambiguous_ids`, `submit_overrides`, `no_submit`, `several_submits`,
     `hidden_submit`, `captcha_submit`), which classes have at least one synthetic fixture
     exercising them. `get_method` is deliberately NOT a class: `formProblem` never returns it — a
     `method="get"` form is a submit-time fact the driver aborts, not an open-time verdict. login,
     mfa and account challenges are account-page states, not ATS application-page outcomes, so the
     universe names only the captcha handoff and surfaces any other challenge as "unexpected".
     Reported, and asserted against an explicit expected set of covered classes written as an
     independent literal (never a loosenable percentage, and never the universe list itself), with
     any uncovered class, or any verdict observed outside the universe, listed by name.

4. Nothing about the live submit path, the adapters, the gateways' runtime, the DB, spans, events
   or the funnel changes. The metric exists only when the test suite runs.

## Acceptance criteria

- [ ] `pnpm --filter @northstar/gateways test` passes, including a new coverage test that fails if
      a `RECORDED` shape is not in the corpus, or a corpus shape is not replayed, or a shape's
      replayed verdict differs from the registry.
- [ ] The replay uses only `recordedPage` + `collectPage`/`pickForm`/`formProblem`/`challengeOf`;
      no new import of `playwright-core`, no `fetch`, no file read in the new code (grep in review).
- [ ] Corpus coverage computes to exactly 1.0 over the declared corpus; the test asserts the exact
      count (e.g. `{ exercised: N, total: N }`), not a truthy/≥ check.
- [ ] Branch coverage asserts the exact set of covered verdict classes and names any class with no
      synthetic fixture; the assertion is an explicit set, never a `>=` threshold that could be
      loosened.
- [ ] No new dependency; no migration; no change under `apps/`, `packages/db`, `packages/funnel`,
      `.claude/` or `.github/`; diff stays under ~300 lines (flagged if it grows).
- [ ] `/verify` summary lines pasted in the PR; reviewer (and `security-reviewer`, since the diff is
      apply-path-adjacent and this is an `agent-filed` chain) run in a fresh context.

## Failure modes

This slice has no runtime dependency: it is pure code over committed synthetic data, run only by
the test suite. There is no network, model, Gmail, Calendar, ATS or DB in the path, so there is no
"slow / down / garbage" external case. The only failure surface is the test itself:

- A recorded shape is added or edited so its reader verdict changes → the coverage test fails with
  the shape id and the old vs new verdict. That is the intended signal: a shape change is caught,
  not silently absorbed.
- A corpus entry references a shape that no longer exists → the registry/`RECORDED` consistency
  assertion fails by name. The user (Paul) sees a failed `gateways` test, never a product effect.

## Observability

None in production. The metric is a test-time value, printed at most as a summary line in the new
test's output. It deliberately emits **no** domain event, OTel span, log line, DB row or funnel
metric, because it describes synthetic fixtures, not any real application (AGENTS.md: "nothing
personal in events/spans"; and this would be meaningless as a live SLI). Live submission telemetry
is VECTRA Phase 1 (items 1–4), not this ticket.

## Out of scope

- **No live anything.** No live adapter dry-run, freshness canary or token-validity probe — that is
  VECTRA Phase 4 **item 11** (OBV-008), a separate ticket. This ticket never reaches the network.
- **No change to the live submit path**, adapters, `submitApplication`/`submitGeneric`, the drivers,
  the proxy, or any switch/breaker. No new headless submit behaviour (ADR-0078 freeze honoured).
- **No new ATS page structures invented.** The corpus indexes the synthetic shapes already recorded
  from real pages per NS-142/NS-316/NS-373; it does not fabricate a new ATS's form shape (that would
  need a recording and Paul — see open questions).
- **No browser-driven shapes** (Oracle `oracle-page.ts`, Workday `workday-recorded.ts`, the worker
  stubs `ats-pages.ts`/`career-pages.ts`). Those run in real Chromium through different readers;
  folding them in widens scope and adds flakiness. Scoped to the stand-in-DOM `recorded.ts` shapes.
- **No stored coverage artifact** (no DB table, no committed generated report, no dashboard). The
  "store vs derive" telemetry question (VECTRA decision 5) is about live SLIs, not this test metric.
- The corpus and metric are test-only: no change to production code, the live submit path or any
  GitHub action behaviour. (The original "spec + plan only, no commit/push" applied before Paul's
  "start"; build, commit and PR #1543 followed that approval.)

## Open questions (resolved — Paul approved all four with "start", 2026-12-24)

1. **Corpus scope.** Proposed: only the six stand-in-DOM shapes in `RECORDED` (pure code, no
   Chromium). Should Oracle/Workday/worker-stub synthetic shapes also count toward "replay corpus
   coverage"? They need a browser and other readers; proposed OUT for now.
   **Answer (Paul): corpus is the six pure-DOM shapes only; Oracle/Workday/worker Chromium stubs
   stay OUT.**
2. **Inventing new shapes.** `.claude/rules/gateways.md` says "change its shapes only with a new
   recording." So raising *branch* coverage by fabricating brand-new ATS page structures is not
   something an agent should do alone. Proposed: reuse the existing recordings plus the already
   synthetic generic forms in `refuse.test.ts` for branch coverage, and do not invent new ATS
   shapes. If Paul wants genuinely new shapes (iCIMS/Taleo/etc.), each needs a recording = his
   decision and likely its own ticket.
   **Answer (Paul): do NOT invent new ATS page shapes. Reuse the existing recordings and generic
   synthetic forms (built as in `refuse.test.ts`/`combobox.test.ts`) only.**
3. **Surface.** Proposed: a test assertion plus an optional printed summary line; no committed
   coverage file. Confirm Paul does not want a generated coverage table checked into `docs/history`.
   **Answer (Paul): the metric is TEST-ONLY — an assertion plus at most an optional printed line;
   no stored artifact, DB row, span or funnel SLI.**
4. **Threshold wording.** Proposed: corpus coverage enforced at exactly 100%; branch coverage
   asserted as an explicit named set rather than a percentage (so it can never be quietly loosened,
   per `tests.md`).
   **Answer (Paul): corpus coverage enforced at exactly 100%; branch coverage asserted as an
   explicit named set, never a loosenable `>=` percentage.**
