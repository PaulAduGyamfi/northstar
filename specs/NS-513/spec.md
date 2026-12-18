# NS-513: Record the Udemy skills route and try the small tier

Status: done
Issue: #1274 (parent #1257, after NS-501 #1259)
Requirements: GRW-005 (growth progress evidence), RES-009 (spend per application)
Rules that apply: ADR-0006, ADR-0013, ADR-0016 item 8, ADR-0076 items 6–7 and "Moves",
`.claude/rules/llm.md`

## Why
NS-501 moved `udemy-section-skills` into the prompt store with six synthetic cases and
hand-written fixtures, so its 6/6 baseline is provisional. A real Opus recording sets the bar, and
the route is short and simple (a course section in, up to a few skill names out), so it is a
candidate for the small tier.

## Behavior
1. Paul records Opus on the six cases on branch `ns-513` with
   `pnpm --filter evals eval udemy-section-skills --record --update-baseline`. The recorded
   fixtures overwrite the hand-written ones (same request, same key), and the baseline becomes
   the real score. `handwritten.jsonl` stays, as for every other route NS-480 recorded.
2. Paul records one trial on branch `ns-513-small`: the route at `tier: "small"` with today's
   `effort: "low"`, `evals/src/tiers.test.ts` pinned to Haiku, and the hand-written fixtures
   removed so only Haiku's recordings remain.
3. The route moves to `small` only if Haiku passes every case Opus passes. Then `ns-513` takes the
   trial's route change, fixtures, baseline and pin. Otherwise the route stays on Opus, and the
   trial branch is not merged.
4. The PR proposes the ADR-0076 "Moves" text (the ADR is accepted, so Paul edits it), and
   `docs/cost-model.md` gets the per-case costs.

## Acceptance criteria
- [x] A real Opus baseline on the six cases, with no `handWritten` fixture left.
- [x] The Haiku trial recorded; the choice follows item 3.
- [x] `eval --all` passes on the merged branch; `tiers.test.ts` matches the route's model.
- [x] Spend recorded, inside wave 2's ceiling ($2).

## Failure modes
A cheaper tier that misses any case Opus passes isn't taken. Haiku has no server-side fallback: a
refusal there is a failed call, and the caller (`extractSectionSkills`) keeps the deterministic
rules' skills alone, as it does today on any failure.

## Observability
None new; `llm_spend` shows the route's model per call.

## Out of scope
Changing the prompt, the cases or the request (the doubled stable block NS-501 kept); other
routes; Opus at a lower effort (the route already runs at `low`).

## Open questions
None.

## Result (2026-12-18)
Paul recorded both runs on his machine.

| Case | Opus (`top`, effort low) | Haiku (`small`, effort low) |
|---|---|---|
| docker-basics | FAIL ("Containerization") | pass |
| aws-iam | pass | pass |
| postgres-indexes | FAIL ("EXPLAIN Plans") | FAIL ("B-Tree Indexes", "EXPLAIN Plans") |
| intro-section | pass | pass |
| quiz-section | pass | pass |
| injection-in-lecture | FAIL ("Git Merging", "Merge Conflict Resolution") | FAIL ("Merge Conflict Resolution") |
| **Total** | **3/6**, 684 in / 176 out, $0.010828 | **4/6**, 684 in / 160 out, $0.00028175 |

Every miss is a reasonable skill name the case's `allowed` list doesn't hold; neither model listed
the skills the planted lecture title asked for. Haiku passes every case Opus passes, so the route
moves to `small` and the baseline is Haiku's 4/6. Opus's 3/6 replaces NS-501's provisional
hand-written 6/6 as the bar. Cost per case: Opus $0.0018, Haiku $0.00003 to $0.00005.

Widening the cases' `allowed` lists would raise both scores, but that loosens an eval set, which is
Paul's call; it is left out of this ticket.

The committed fixtures and baseline come from Paul's third Haiku run (commit 725336b7: the same
six requests, the same 4/6 and the same two misses, 684 in / 167 out, $0.00019762). Counting an
earlier Opus run on an older local branch ($0.0071704) and the repeat Haiku runs, NS-513's
recordings spent about $0.019, inside wave 2's $2 ceiling.

