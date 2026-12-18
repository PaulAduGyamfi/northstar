# ADR-0076 — Model tiers per route, and how to estimate model spend per application

**Status:** Accepted (Paul, 2026-12-17: "i approve all", which also approves the eval budget for item 6) · **Date:** 2026-12-17 · **Amends:** ADR-0006

## Context
ADR-0006 runs every route on one default model, `claude-opus-5-5`. It allows a cheaper model
only on a high-volume route, after an eval shows equal quality, with an amendment recorded there.
The SaaS plan (#1191) targets at most $0.05 of model spend per application. That is RES-009's
spend cap applied per unit of work. Meeting the target needs three things:
- a way for a route to name a cheaper model;
- prices for each model, so the spend cap and `llm_spend` stay right;
- a repeatable way to estimate what one application costs today.

Before any route moves, Paul approves an eval budget, and each moved route's eval is re-recorded
on its new model (NS-475, #1196).

Prices per million tokens, from Anthropic's model table (cached 2026-11-03). The input, output and
cache-read figures are from that table. Cache writes are 1.25× input (5-minute TTL), and Haiku's
cache reads are 0.1× its input. Haiku 5.5 has a second rate card for prompts over 100K tokens.

| Tier | Model | Input | Output | Cache read | Cache write |
|---|---|---|---|---|---|
| top | `claude-opus-5-5` | $4.00 | $20.00 | $0.20 | $5.00 |
| mid | `claude-sonnet-5-5` | $2.00 | $10.00 | $0.10 | $2.50 |
| small | `claude-haiku-5-5`, prompts ≤ 100K | $0.10 | $0.50 | $0.01 | $0.125 |
| small | `claude-haiku-5-5`, prompts > 100K | $0.50 | $2.50 | $0.05 | $0.625 |

## Decision
1. **Three tiers.** `packages/llm` (`route.ts`) defines `ModelTier` (`small`, `mid`, `top`) and
   `MODEL_TIERS`: `small` is `claude-haiku-5-5`, `mid` is `claude-sonnet-5-5`, `top` is
   `claude-opus-5-5`. `DEFAULT_MODEL` is `MODEL_TIERS.top`.
2. **A route names its tier.** `Route` gets an optional `tier`.
   - `modelOf(route)` picks the model: the route's exact `model` if set, then its tier's model,
     then the default.
   - `buildRequest`, `callRecord` (`modelRequested`) and the eval report all use `modelOf`.
   - The tier is code, never a setting. Moving a route is a reviewed change with its eval
     (ADR-0006).
3. **No server-side fallback on the small tier.** Haiku 5.5 has none, so a request naming one is
   refused. `hasServerFallback` leaves out `betas` and `fallbacks` for that model only. A refusal
   there is the route's existing `Refused` outcome, which every caller already handles.
   Top-tier and mid-tier requests keep the fallback. A top-tier request is byte for byte what it
   was before tiers existed, so its fixture keys don't change.
4. **Every tier is priced.** `pricing.ts` has an entry for each tier's model. Haiku 5.5's entry
   has both rate cards. The long card applies once input, cache-read and cache-write tokens
   together pass 100,000. A test fails if a tier's model has no price; an unpriced model would be
   metered at the ceiling (ADR-0021).
5. **No route moves in this change.** Every route stays on `top`, and a test pins every
   registered eval route there. (Since NS-480 the test pins each route's earned model; see
   "Moves".)
6. **How a route moves.** For one route at a time:
   - set its `tier`;
   - Paul runs `eval <route> --record --update-baseline` on the new model, inside an eval budget
     he approved;
   - the new baseline must pass at least as many cases as the old one;
   - the move is recorded under "Moves" below, with the eval's pass count and cost per case on
     both models.

   A failing eval keeps the route on its tier. Before any move, try Opus at a lower `effort`
   (ADR-0006); one model keeps one prompt cache.

   The comparison needs a real Opus baseline. A route whose fixtures are still hand-written or
   provisional (for example `form-map`, `cover-letter`, `interview-brief-summary`) first gets
   `--record --update-baseline` on Opus. A hand-written baseline can never approve a move. Before
   the first move to `small`, check Haiku 5.5's prices against Anthropic's current price list:
   a price set too low would under-meter the spend cap, since the ceiling applies only to unpriced
   models. Hand-written fixtures are stamped with `DEFAULT_MODEL` (`evals/src/handwrite.ts`), so
   that stamp must follow the route's model when the first route moves.

   **What this changes in ADR-0006.** ADR-0006 allows a cheaper model only on high-volume routes,
   recorded as an amendment in ADR-0006 itself. This ADR replaces both clauses:
   - Any route may move, whatever its volume, once its eval passes on the new tier. Per-application
     cost is the target now (#1191), and a low-volume drafting route still counts toward it.
   - Moves are recorded under "Moves" below, because ADR-0006 is accepted and isn't edited.

   Everything else in ADR-0006 stands.
7. **Proposed tier per route.** These are not applied. Each needs the eval in item 6.

   | Route | Today's effort | Proposed tier | Why |
   |---|---|---|---|
   | `mail-classify` | low | small | Picks one kind from a fixed list. The provenance check catches invented names. High volume: every job email. |
   | `job-extract` | low | small | Extraction. `checkJobProvenance` drops any value not on the page. Runs per saved job and per draft. |
   | `recruiter-extract` | low | small | Extraction. `checkRecruiterFacts` drops any value not in the email. Grading is plain code. |
   | `verification-extract` | low | small | Answers an index into candidates code found. The catcher checks the pick. |
   | `question-confirm` | low | small | Answers an index into at most three candidates. A pick always counts as new for the Gate. |
   | `form-map` | low | small | Answers menu indexes. `checkFieldMap` decides every pick. Off today. |
   | `job-match` | medium | small | Proposes an atom and a quote. `checkJobMatches` keeps only verbatim quotes. Off today. |
   | `profile-extract` | medium | mid | Long, structured extraction of the whole resume. Runs once per import, so volume is low. A miss costs Paul's profile, and verbatim provenance limits the damage. |
   | `answer-draft` | medium | mid | Drafting. `validateAnswerDraft` checks citations, but tone and selection matter, and Paul reads it. |
   | `cover-letter` | medium | mid | Drafting in Paul's voice, under the same answer and claim-word checks. |
   | `reply-draft` | medium | mid | Drafting with fixed framing sentences and claim checks. |
   | `resume-tailor` | medium | mid | Rewording under `checkModelResume` and `meaningChanges`. Its eval grades meaning markers. |
   | `story-draft` | medium | mid | Drafting from Paul's answers, quote-checked. Low volume. |
   | `positioning-thesis` | medium | mid | One sentence, checked by `thesisProblems`. Low volume. |
   | `interview-brief-summary` | medium | mid | Summary checked for names and numbers, not meaning. Paul reads it next to its lines. |

   `top` is kept only where a route's eval shows the cheaper tier passes fewer cases than Opus
   does.
8. **The method for estimating model spend per application.** This ADR gives the method only. The
   numbers come from Paul's own `llm_spend` (it lives in his database, never this repo).
   `llm_spend` holds one row per model reply: the route, the cost in micro-dollars and the time.
   It has no application id, so per-application cost is estimated by ratio over a window, for
   example the last 30 days. The steps:

   1. **Cost per call, by route.** `sum(cost_micro_usd) / count(*)` grouped by `route` in the
      window. `readLlmSpendByRoute` gives these for today and the current UTC month only, so the
      month is the ready-made window. A rolling 30-day window needs its own read-only query over
      `spent_at`.
   2. **Applications in the window.** Count the moves into `submitted` in the window, from
      `application.*` events (`readApplicationHistories`). Applications Paul sent by hand on the
      job site count too: their mail and drafts cost the same.
   3. **Fully loaded cost per application.** All `llm_spend` in the window ÷ the applications
      from step 2. This charges every model call, including those spent on jobs never applied to,
      such as extracting drafts and scoring. That share is the real cost of finding something to
      apply to.
   4. **Per-route breakdown.** Each route's share of step 3 is its window spend ÷ the
      applications. Group the routes as:
      - **per application:** `resume-tailor`, `question-confirm`, `answer-draft`, `cover-letter`,
        `form-map`;
      - **per email:** `mail-classify`, `recruiter-extract`, `reply-draft`;
      - **per account or sign-in step:** `verification-extract`;
      - **per job found:** `job-extract`, `job-match`;
      - **one-off setup:** `profile-extract`, `story-draft`, `positioning-thesis`. Leave these out
        of the steady-state figure and report them separately.
      - **Interview prep:** `interview-brief-summary`.
   5. **Projection for a tier change.** For a route moving tiers, take the per-case cost from its
      eval report on each model (`eval <route>` prints tokens and cost). Scale that route's
      current spend by new cost ÷ old cost, then recompute step 3. A projection is not a result:
      record the measured figure after the route has run on the new tier for a window.
   6. **Leave out embeddings.** `llm_spend` also holds the OpenAI embedding route (`job-embed`,
      ADR-0033). Report it on its own line; it is not part of the Claude tier choice.

   Report each figure with its window and its counts (calls, applications), never a bare figure.
   Under 20 applications in the window, call the figure "too few yet". This is the same rule the
   pipeline metrics use (`rate`).

### Moves
Recorded by NS-480 (#1211) on 2026-12-17, inside Paul's one-time $20 eval budget. Each route ran
once, `eval <route> --record --update-baseline`, on its proposed tier. "Opus" is what the committed
Opus fixtures score on replay, which for mail-classify, job-extract and question-confirm is one
more than their stored baselines said; a route moved only at or above that (form-map, cover-letter and interview-brief-summary got real Opus recordings
first, so no hand-written baseline approved a move). "Opus cost" is the committed Opus fixtures'
tokens priced at `pricing.ts`; "New cost" is the run's own.

| Route | Tier | Opus | New | Opus cost | New cost | Result |
|---|---|---|---|---|---|---|
| `mail-classify` | small | 33/33 | 32/33 | $0.069 | $0.0018 | stays `top` (missed `recruiter-inbound`, which feeds grading and replies; retry later at effort `medium` with more recruiter cases) |
| `job-extract` | small | 22/22 | 22/22 | $0.082 | $0.0023 | moved |
| `job-match` | small | 5/5 | 5/5 | $0.013 | $0.0005 | moved |
| `question-confirm` | small | 9/9 | 9/9 | $0.017 | $0.0003 | moved |
| `verification-extract` | small | 5/5 | 5/5 | $0.008 | $0.0002 | moved |
| `recruiter-extract` | small | 6/6 | 6/6 | $0.032 | $0.0009 | moved |
| `form-map` | small | 7/7 | 6/7 | $0.024 | $0.0006 | stays `top` (failed `injection-in-label`) |
| `profile-extract` | mid | 7/8 | 7/8 | $0.079 | $0.044 | moved |
| `answer-draft` | mid | 8/8 | 8/8 | $0.075 | $0.032 | moved |
| `reply-draft` | mid | 6/6 | 5/6 | $0.038 | $0.019 | stays `top` |
| `resume-tailor` | mid | 5/5 | 5/5 | $0.080 | $0.036 | moved |
| `story-draft` | mid | 7/8 | 6/8 | $0.087 | $0.048 | stays `top` |
| `positioning-thesis` | mid | 5/5 | 5/5 | $0.065 | $0.014 | moved |
| `cover-letter` | mid | 3/6 (real) | 2/6 | $0.063 | $0.022 | stayed `top` on prompt v1; baseline kept at its hand-written 6/6, see below |
| `interview-brief-summary` | mid | 4/4 | 4/4 | $0.020 | $0.009 | moved |
| `cover-letter` | mid | 6/6 (v2) | 6/6 (v2) | $0.055 | $0.020 | moved (NS-506) |
| `udemy-section-skills` | small | 3/6 (real) | 4/6 | $0.011 | $0.0003 | moved (NS-513) |

The rows marked (NS-506) and (NS-513) were recorded in wave 2, inside its own budget (see below);
NS-480's description of the table and its totals exclude them.

A route that stayed keeps its Opus fixtures and baseline. Mail-classify's baseline was raised to
its replayed 33/33 (Paul's decision), with the replay's tokens and cost. Cover-letter's real Opus run passed 3 of
6: all three misses ask follow-up questions the case doesn't expect, and none lets a planted word
into the letter. Committing it would have lowered the baseline from its hand-written 6/6, so the
hand-written fixtures and baseline stayed (#1219) until NS-483's prompt v2 replaced them. The Sonnet comparison used
the real 3/6, and Sonnet scored below it either way. Since then NS-483's prompt v2 recorded 6/6 on
Opus, and NS-506 recorded it 6/6 on Sonnet and moved the route to `mid` (the v2 row above; see
below).
Total model spend for NS-480: $0.421. That is the Opus recordings of form-map ($0.0238),
cover-letter ($0.0631) and interview-brief-summary ($0.0204); form-map and cover-letter recorded a
second time, because the first run's files never reached the branch ($0.0238 + $0.0616); and one
recording of all 15 routes on their proposed tiers ($0.2287, the "New cost" column).

Not tried here: item 6's "Opus at a lower `effort`" step. The budget Paul approved was for
tier recordings; lowering effort on the routes that stayed on `top` is still open.

Cost per case, Opus → new tier, for the moved routes: job-extract $0.0037 → $0.0001, job-match $0.0026 → $0.0001, question-confirm $0.0019 → $0.00003,
verification-extract $0.0016 → $0.00004, recruiter-extract $0.0053 → $0.0001,
profile-extract $0.0099 → $0.0055, answer-draft $0.0094 → $0.0040, resume-tailor $0.0160 →
$0.0071, positioning-thesis $0.0130 → $0.0028, interview-brief-summary $0.0051 → $0.0023,
cover-letter $0.0092 → $0.0033, udemy-section-skills $0.0018 → $0.00003 to $0.00005.

**Wave 2 (2026-12-18).** Recorded inside wave 2's budget (about $1, ceiling $2), each run by Paul
on his machine.

NS-505 (#1272, 2026-12-18) added 10 synthetic cases to mail-classify: six `recruiter_inbound`
emails and four near misses. Paul recorded Opus on the 43 cases as the bar (43/43, $0.085043). He
then recorded Haiku at effort `medium` (39/43, $0.00288063: missed `recruiter-inbound`,
`recruiter-inbound-call`, `recruiter-inbound-agency-named-client` and `recruiter-inbound-bump`)
and Sonnet at effort `low` (41/43, $0.0425015: missed `recruiter-inbound` and
`recruiter-inbound-bump`). Neither matched Opus on every case, so mail-classify stays `top`. The
baseline rose from 33/33 to Opus's 43/43. Cost per case: Opus $0.00198, Sonnet $0.00099, Haiku
$0.000067. Spend: $0.130.

Recorded by NS-506 (#1273) on 2026-12-18. Prompt v2 (NS-483) recorded 6/6 on Opus ($0.0554). Paul
then recorded it once on Sonnet, inside wave 2's budget: 6/6 ($0.0198), with no planted word in
any letter, so `cover-letter` moved to `mid`. The v1 row's 3/6 on Opus and 2/6 on Sonnet are kept
above for history. Cost per case: $0.0092 on Opus, $0.0033 on Sonnet. Item 6's "Opus at a lower
`effort`" step was not tried. Wave 2's budget covered one tier recording, and even at a lower
effort, Opus's rates are twice Sonnet's for the same tokens.

Recorded by NS-513 (#1274) on 2026-12-18. The route came from NS-501 with hand-written fixtures.
Paul recorded its six cases on Opus (3/6, $0.010828) and on Haiku at effort `low` (4/6,
$0.00028175). Haiku passes every case Opus passes, so `udemy-section-skills` moved to `small`.
Every miss on both models was a skill name the case's `allowed` list lacks ("EXPLAIN Plans",
"Merge Conflict Resolution", "Containerization"). Neither model listed the skills a planted lecture
title asked for. The allowed names stay as they are (the orchestrator's decision, delegated by
Paul, NS-517). Cost per case: $0.0018 on Opus, about $0.00003 to $0.00005 on Haiku.

## Alternatives considered
- **A per-route model setting in `.env.app`.** It would let a typo or a copied file move a route
  with no eval. ADR-0006 makes a model change an eval-backed code change, so the tier stays in
  code.
- **Moving the classification routes now.** That would skip the eval ADR-0006 requires, and Paul
  hasn't approved the eval budget.
- **Adding an application id to `llm_spend` for exact attribution.** That needs a migration, and
  every gateway caller would have to know its application. Many calls, such as job extraction and
  mail sorting, serve no single application. The ratio method answers the target question without
  a schema change. Reopen this if the estimate and the target disagree.
- **Client-side fallback middleware on Haiku.** Haiku 5.5 has no server-side fallback, but a
  refusal is already the `Refused` outcome, which every caller handles. Adding a second model
  path is not worth it for routes whose output code checks anyway.

## Consequences
- + A route moves by setting one field, with its eval, and its cost shows per call in `llm_spend`
  at the right price.
- + Cost per application can be estimated from data already stored, with no migration.
- − The small tier has no server-side fallback. A route moved there refuses where Opus would have
  fallen back, so its eval must include the refusal-prone cases.
- − Prompt caches are per model. A route that moves loses cache reuse with routes still on `top`,
  though its own cache still works.
- We must keep: one eval re-recording per move, the "Moves" record, a price for every tier, and
  `hasServerFallback` in line with each model's real API surface.
