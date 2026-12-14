# ADR-0057: Recover pending decisions after a long outage

Status: Accepted · Date: 2026-12-14 · Issue #1063
Requirements: APPLY-004, RES-006, RES-009. Extends ADR-0056.

The relay's seven-day window can hide an approved package forever when its waiting workflow
starts after a long outage. Age is scheduling history, not withdrawal of the person's approval.

Retain the ordinary seven-day window, with a narrow exception: an older settled outcome is
eligible if the application still awaits approval, this is its latest package across both package
tables, and no submission has ever been claimed for the application. The current Gate outcome,
undo and withdrawal checks remain authoritative. An unknown or attempted submission never gets
this exemption. The existing cyclic cursor still bounds each pass to 200 outcomes.

This does not create approval or perform a submission. The relay signals only a waiting workflow,
and the submission gateway rechecks its normal safeguards. A newer package supersedes recovery
of its older round. Final applications and already attempted applications remain under the normal
history window. Synthetic tests cover old pending, undone, withdrawn, superseded and attempted
rounds and a workflow starting after a read pass.
