# ADR-0095 — Unified Growth Evidence Tiers and Cross-Industry Connectors

Accepted by Paul on 2026-12-19. Extends ADR-0065 and ADR-0066.

## Decision

One candidate-scoped append-only history records normalized proposals and review decisions by source, external identity and content hash. Replaying identical input is idempotent. A material change creates a new pending version. Only the current version's explicitly accepted skills count. Source adapters supply attribution. A person confirming a suggestion cannot promote it to an issuer verification. Removal hides the evidence and preserves history. Existing GitHub, work sample and Udemy records stay in place.

Version the deterministic rubric. Use full weight for attributable production and independently verified credentials, 70% for applied projects, 35% for coursework and 15% for learning. Count the strongest current support for a skill once. Learning alone cannot satisfy a production requirement. Exclude expired credentials from current proof. Show learning and transferable skills across role families, keeping the engineering rubric specific to engineering. No write to résumé facts, approval state or submission permissions.

## Trust boundaries

Keep the pure contract in packages/evidence. Parse only bounded, allowlisted fields. Use server-derived candidate identity and revision hashes. Keep transcripts, documents, GPA and student identifiers out of logs and storage. Local imports work offline. Never send raw or private course text to a model. Use deterministic rules first. A model may suggest skills only from permitted minimized input under ADR-0076, with versioned prompts and synthetic offline replay. Recording approval is capped at $0.30 total including baseline.

Credential reads use a fixed public host, checked addresses, no credentials or redirects, a five-second deadline, 512 KiB limit, cache and hourly caps. Unsupported providers fall back to reviewed imports. Browser capture requires an explicit click on the active tab. Reject uncertain verification and ownership. No background scraping.

## Delivery

Start with contracts and offline parsers. Generate one migration after the active migration lane clears. Integrate the shared reader in Grow and Career DNA and test isolation, stale reviews, evidence caps and removal. Roll back by disabling new ingestion and projections while retaining history.
