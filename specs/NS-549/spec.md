# NS-549: An explicit two-signal submission-proof verdict (VECTRA Phase 1)

Status: draft, waiting on Paul's plan approval and ADR-0088 (Proposed,
[docs/adr/0088-two-signal-submission-proof-verdict.md](../../docs/adr/0088-two-signal-submission-proof-verdict.md));
build also waits for `packages/gateways` and `packages/db` to be free of other work
Requirements: APPLY-006, APPLY-008 (network success alone is insufficient), RES-006, OBS-004,
OBV-001
Rules that apply: ADR-0088 (Proposed, this ticket), ADR-0059 (Accepted: "Network success alone is
never proof"), ADR-0061, ADR-0002, ADR-0016 item 6; NS-436, NS-427, NS-529; `.claude/rules/gateways.md`,
`.claude/rules/db.md`, `.claude/rules/ticket-rules.md`; parent #1388
(`specs/vectra-architecture.md` §4 Phase 1 item 2 on branch `vectra-step1-audit`)

## Why
Northstar already refuses to call an application sent on a network success, and already accepts
two kinds of proof:
- a confirmation the browser can see on a known path (`submission_proof`);
- a tagged, verified-sender receipt email after the latest press (`mail_receipt_check`, NS-427).

But the rule lives inline in three places, and nothing names which proof a submission rests on:
- the deterministic drive, `submit.ts`, `drive`;
- the general filler, `generic.ts`, `driveGeneric`;
- the Oracle branch.

The network signal goes only to a console log. VECTRA's Phase 1 asks for that rule to be one plain
function, with the signal that proved each submission recorded, and the network kept as a span
signal only.

## Behavior

### `verdictFor`, the one verdict
`verdictFor` in `packages/domain` (pure, no I/O) takes:
- `dom`: the visible confirmation, as `confirmed` or `none`;
- `mail`: a tagged receipt after the latest press, `true` or `false`;
- `network`: the network signal, `ok`, `failed` or `unknown`.

It answers `{ verdict: "submitted", by: "dom" | "mail" }` or `{ verdict: "needs_human", by: null }`.
`network` never changes the answer. Its type exists so callers hand it over and the verdict
provably ignores it.

### Where it is used
- **The three gateway decision points** call `verdictFor` in place of their inline `if`, with their
  own predicates unchanged as the `dom` input:
  - the adapters' `isConfirmation`;
  - `isGenericConfirmation` and `isAshbyConfirmation`;
  - Oracle's `receipt`.
- **The Greenhouse embed** keeps its 2xx as a precondition inside its own DOM predicate, as today:
  necessary, never sufficient.
- **The mail clearing** (`clearHandoffByMail`) records the same verdict with `by: "mail"`. Its SQL
  checks (`handoffMailProof`, the `apply_handoff_done_mail_guard` trigger) stay the authority.

### The record
No new table or column. The signal that proved a submission becomes a code on events that already
exist:
- `apply_submission.submitted` gains `proof: "dom"`;
- `handoff.resolved` with outcome `mail_confirmed` gains `proof: "mail"`.

The network signal becomes a span attribute, `northstar.apply.network_signal` (`ok`, `failed` or
`unknown`), and a span attribute `northstar.apply.proof` holds the verdict's `by`. Both carry codes
only: no URL, status line, header, body or page text.

## Acceptance criteria
- [ ] `verdictFor` is exhaustively tested: every combination of its three inputs. A test shows
      `network` never changes the verdict.
- [ ] The deterministic, general-filler and Oracle paths each have a unit test that a network
      success with no visible confirmation ends `no_confirmation` with the press kept. Today only the
      Ashby e2e covers this.
- [ ] `apply_submission.submitted` carries `proof: "dom"`, and a mail clearing's `handoff.resolved`
      carries `proof: "mail"`. Nothing else is added to either payload.
- [ ] The Ashby observer's result is set on the span as `northstar.apply.network_signal` (a code)
      and never reaches the page state or the verdict.
- [ ] Every existing proof test passes unchanged, with no assertion edited. That covers the Ashby
      e2e, the confirmation predicates, `handoff-mail.test.ts` and `greenhouse-embed.test.ts`.

## Failure modes
This changes no outcome. A visible confirmation still sends to `submitted`; anything else after a
press is still `no_confirmation`, with the press kept and no retry (NS-436, NS-446). If the event
payload can't be written, the transaction that records `submitted` fails as it would today: one
write.

## Observability
Two new span attributes, `northstar.apply.proof` and `northstar.apply.network_signal`, both codes.
Two event payloads gain one code each. NS-546's telemetry can later read `proof` directly instead of
inferring it.

## Out of scope
- A new status such as `verifying` (VECTRA decision 3).
- A timed T+15m receipt wait (decision 4).
- Any change to what counts as a confirmation.
- A stored per-lock column set (unless Paul chooses it in ADR-0088).
- The evidence export (Phase 1 item 3).

## Open questions (Paul, through ADR-0088)
1. Should the proof code live in the existing event payloads (proposed), or in a new append-only
   column set on the submission (a migration)?
2. Should the Greenhouse embed keep its 2xx as a necessary condition inside its DOM check
   (proposed), or drop it?
3. Should `verdictFor` stay two-state now (proposed), leaving a third `pending` state for a later
   receipt-wait ticket?
