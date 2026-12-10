# NS-162: the `form-map` route (item 3)

Status: done (PR pending)
Requirements: APPLY-003 · ADR-0002, ADR-0003, ADR-0034 items 3, 4, 10 and 11, ADR-0016 item 8
Rules that apply: `.claude/rules/llm.md`, `.claude/rules/gateways.md`, AGENTS.md "Untrusted text is
data" and "Code decides, the model drafts"

## Why
The general filler's map (`codePicks`, NS-316 slice 8a) reads each label with plain code only. ADR-0034
item 3 adds a model route that proposes a field map for forms code reads poorly, and `checkFieldMap`
still decides every pick. Issue #113 item 3, handed to this agent on 2026-12-10.

## Behavior
- A new route, `form-map` (`packages/pipeline`, `form-map.ts`), prompt v1 in `packages/prompts`. It
  is behind the `agent:form-map` switch, the `anthropic` breaker and the spend cap, like every route,
  and is off by default (`enabled: true` turns it on). There is no caller yet.
- Its input is the page's fields, numbered, inside one `untrustedBlock`: kind, required, label and
  options. It never sees the locator, a value or the apply URL. It also gets a menu of value keys
  built from the candidate's stored records, each with a plain description and never a value. The
  menu has:
  - the contact keys, Paul's own;
  - one `setting:` key per stored factual setting, with its qualifier;
  - one `answer:` key per banked answer;
  - `file:resume`.
- It answers, per field number, one menu index or null. The output is a strict Zod schema of
  integers, so no free string can come back.
- `modelPicks` turns the answer into `FieldPick`s, checking that each field number and menu index is
  in range. Anything else is dropped. A refusal, a cut-off answer or invalid output gives no picks.
  A held-back call throws, as the other routes do.
- `mapPicks` merges them with code's own picks. Code's pick wins where it has one, and the model's
  fills only fields code left with none. The result always goes through `checkFieldMap`, so a model
  pick stands only where code's own reading of the label agrees (ADR-0034 item 4).
- An eval set, `evals/form-map/`, has synthetic Workday-like, iCIMS-like and custom pages. They
  include a label that plants an instruction and labels that need `none`. Each case is graded by
  `checkFieldMap` and by the expected key per field. The fixtures are hand-written with a
  provisional baseline (ADR-0016 item 8).

## Acceptance criteria
- [x] Tests: the menu holds no value. The route's input renders the labels only inside the
      untrusted block. An index out of range, a field out of range or a repeated field is dropped.
      Off means no call. A refusal gives code's picks only. A model pick code disagrees with is
      unmapped by `checkFieldMap`.
- [x] `pnpm --filter evals eval form-map` passes against its baseline; `eval --all` includes it.
- [x] The prompt is locked in `prompts.lock.json`.
- [x] `checks` is green.

## Failure modes
- Claude is slow, down or held back: `HeldBack` and transport errors throw for the caller to retry,
  as `confirmQuestion` does.
- Claude refuses, gets cut off or answers garbage: code's picks alone, with nothing filled from the
  model.
- The page injects text: at worst a pick among Paul's own approved records, and `checkFieldMap`
  refuses any pick code's reading of the label doesn't back.

## Observability
The gateway's usual `llm.call` span and call record. The `apply.generic_map` span belongs to the
caller (later slice).

## Out of scope
Any caller (the producer or the later-page step), the option index (code picks options itself),
real recordings (Paul), and the later-pages value list (agent 2, item 2).

## Open questions
None. Decisions are recorded in the PR.
