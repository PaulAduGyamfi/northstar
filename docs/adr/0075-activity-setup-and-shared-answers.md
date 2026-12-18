# ADR-0075 — Guide setup on Activity and recheck jobs after confirmation

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352).

## Context

A checklist records which facts exist, but a particular employer can ask a narrower question. Retyping an answer across jobs costs time and gives the impression that the previous save failed.

## Decision

Use Activity as the first-run guide and the existing signed-in editors as the permanent record. A display preference may collapse the guide. Only accepted saves count as progress. Derive contact suggestions from the current resume header locally. Keep at most one volatile suggestion associated with an owner and a source digest. Never change contact details during import.

Migration 0185 extends profile settings with country-qualified present and future sponsorship. Keep any general answer in history. Match a country through explicit names and verified aliases, and combine the two periods only where the wording permits it. Leave unclear scope for review.

Keep ADR-0064 job-specific confirmation as the ordinary action. Offer explicit profile reuse for a narrow set of recognizable questions. Bind a proposed group to the current candidate, jobs, forms, field identities, prompts, limits and choices. The server reconstructs this scope on save. Confirming reusable text is a separate decision from accepting a machine draft. The story helper preserves verified source facts and the person's own contribution separately from generated prose.

After a successful write, recheck blocked, queued jobs and request the existing preparation workflow with bounded concurrency. Preserve the normal starter as a fallback, and keep final package, review, disclosure, handoff and send policies intact.

## Consequences

Rechecking current forms costs reads but avoids a second source of truth for answer applicability. A job with remaining gaps can still need help. Immediate pickup may lag behind a save. Profile changes can resume work under an existing sending rule, so the guide and answer screens explain that rule. Disabling the sending switch remains independent of onboarding.
