# NS-374 item 38: linking mail runs without the Claude key

Status: in progress (autonomous lane, ADR-0016)
Issue: #794 (NS-374, "Robustness bar before add-ons"), item 38 of the 2026-12-10 re-audit
Requirements: INB-002, INB-003, INB-011, VER-005
Rules that apply: ADR-0007 (fail small), ADR-0014, ADR-0016, ADR-0040, `.claude/rules/worker.md`

## Why
The worker started the 15-minute inbox read only when a Claude key was set. Without one, no new
mail was linked to applications, no rule-sorted confirmation or rejection moved a status, and no
follow-up was filed. Yet linking (`linkNewMessage`) uses headers only, and the rules sort mail
from verified senders without a model. Only the model's sorting needs the key.

## Behavior
- `ensureLoops` starts the inbox read whenever the Google reads are set up (the reads client and
  `VAULT_MASTER_KEY_FILE`), like interview detection. A Claude key is no longer required.
- Without a key the pass runs every step that needs no model:
  - polling and linking;
  - rule sorting of mail from authenticated senders (`classifyLinkedMail` with no gateway);
  - status moves from rule-sorted mail;
  - follow-up nudges.
- An email only the model could sort throws `NeedsModel` (`packages/inbox`, `triage.ts`).
  - The run counts it in `needsModel` and leaves it unsorted, with no dead letter.
  - It takes no slot in the batch of 25. With no key a run looks at up to
    `MAX_CLASSIFY_EXAMINE` (100) unsorted emails, newest first, so older mail the rules can sort
    isn't held behind newer mail waiting for the model.
  - The pass's `google.read_pass` span marks the sorting step held back (`held_back=classify`),
    never a letter or a fault.
  - The next pass after a key is added sorts it, 25 a run.
  - `funnel inbox` prints "Waiting for a Claude key to be sorted: N…".
- Recruiter grading is off for a pass with no key (`recruiterExtract` false), so it makes no
  letters.
  - Replies by grade find nothing new to file, since nothing new is graded.
- Nothing about an email is logged or stored for a skipped sort.
- Known cost (security review): with no key, up to 100 emails waiting on the model are read
  again on every pass, in memory only and under the `gmail` breaker. That costs Gmail quota but
  leaks and drops nothing. More than 100 waiting can still hold older rule-sortable mail back.

## Not in scope
- `funnel inbox` itself still asks for `ANTHROPIC_API_KEY` as before (the command is Paul's;
  the worker is what runs unattended).

## Tests
- `triage.test.ts`: with no gateway, rule-sorted mail still sorts, and other mail throws
  `NeedsModel`, with no model call.
- `inbox.test.ts`: a `NeedsModel` email is counted and skipped with no letter; with no key, 30
  newer waiting emails don't stop an older rule-sortable one; the command prints the waiting line.
- `google-reads.test.ts`: `needsModel` reads as the sorting step held back.
- `client.test.ts`: interviews and the inbox start with or without a Claude key.
- `wiring.test.ts`: the inbox runs with no key and no gateway.

## Decisions made without Paul
- `client.test.ts`'s "starts the inbox only with a Claude key" assertion now expects the inbox to
  start without one. That is the behavior this item asks for (#794 item 38). Paul answered the
  same kind of assertion change on #913 with "Whatever is the best decision".
- No migration and no new reason code.

## Acceptance
- [x] The inbox loop starts without a Claude key.
- [x] Linking, rule sorting, status moves and nudges run without one; model sorting waits.
- [x] No dead letter for mail waiting on the key.
