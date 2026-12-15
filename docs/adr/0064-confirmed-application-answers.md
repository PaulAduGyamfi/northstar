# ADR-0064: Confirmed application answers are immediate local input

Status: Accepted (user-directed, NS-446)

## Context

The user explicitly requested that saving an answer in Needs you save and take effect immediately. Treating confirmation of exact displayed input as another pending draft leaves the application stalled and confuses saving with sending.

## Decision

Save and use this answer confirms exactly the text shown for this application and question. Persist it as append-only, application-scoped input with the original draft request retained when present. Withdraw any pending superseded draft in the same transaction. Generated content is confirmed, never relabeled as user-authored, and this path does not bank it for other applications.

Preparation may use confirmed local input immediately while exact question/choice and length checks still apply. Saving requests immediate preparation and reports if that request could not start. Rebuilding creates a new immutable package; the existing application approval and external-action undo/gateway rules remain unchanged. No retry assumes an ambiguous submission failed.

## Consequences

There is no answer-level undo window on this explicit local save. The existing final application approval/undo still applies. Users can revise input through a new append-only save while an application still needs preparation; no already approved package changes in place. The normal worker remains the fallback when its immediate wake is unavailable.
