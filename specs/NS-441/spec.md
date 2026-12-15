# NS-441: Rule-saved answer review context

Requirements: ANS-003, ANS-005, UX-011, UX-014; ADR-0046.

The queue identifies a rule-banked answer but repeats an unread warning even after the answers
were opened. Show the truthful provenance badge and per-card opened state, and explain that
these applications remain outside batch approval. No claim of human verification or new batch
permission is inferred. Target web approval helpers/card and tests. Preserve API read marks,
keyboard eligibility, per-application approval and undo.

Verify targeted web tests/typecheck then full lint/typecheck/test/build and hooks/evals in CI.
