# NS-446 — Saved application answers take effect

Parent: #794. Issue: #1087. Requirements: ANS-005/006, APPLY-004, APR-004, RES-006.

A confirmed answer in Needs you currently waits on a separate answer approval's undo window and the scheduled worker. Save must mean durable, usable input for the displayed application, not a pending draft.

Store append-only local application answers bound to candidate, application, exact field and question/choice fingerprint. The Save and use this answer button explicitly confirms displayed text, including any generated draft. Retain the original draft request as provenance; never claim confirmed generated text is user-authored. Retire pending drafts transactionally. Do not add these exact-form answers to the reusable bank.

Preparation reads saved answers immediately and still checks the employer's question, choices and length. Existing packages are immutable and the next preparation hashes the saved answer id. Final application approval, undo, pause switches and submission gates do not change. Attempt an immediate worker wake after saving; safe form handoffs may retry only when submit was not pressed, using the existing refusal for ambiguous submissions. A failed wake never rolls back saved input or claims submission occurred.

Tests cover persistence/readback, replay, candidate isolation, pending draft retirement/provenance, append-only behavior, exact question and choice changes, worker failure, and protected legacy approvals. Full workspace CI and independent review precede merge.
