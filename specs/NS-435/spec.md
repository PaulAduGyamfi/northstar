# NS-435 — Show persisted answer approval truth

Issue #1052. Requirements ANS-005, UX-014, UX-020.

Separate an answer waiting for approval from a persisted approved decision. Return request identity,
decision identity and effective state from the database. Inline saves validate their response and
reconcile against the server after success or response loss; arbitrary 2xx cannot show Approved.
Refresh keeps the UI aligned with persisted decisions. Show the undo interval distinctly from
answers ready for preparation. Final application approval remains separate.

## Browser proof

Serve the real TypedAnswerForm in a Vite test harness with a minimal router refresh adapter.
Run Chromium against the session API and the real database approval transaction, with a pre-filed
synthetic dropdown draft. Verify the exact draft's decision, lost save responses, arbitrary success
responses without a decision, stale request identity, reload and undo-to-effective transition.
The harness supplies the employer question; it sends nothing to a real employer.
