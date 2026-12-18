# ADR-0066 — Work samples selected by the user

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352).

## Context

Career DNA needs evidence from many professions. A recent GitHub sync may miss a meaningful
older contribution. Some projects cannot be shared publicly. A link or a self-reported skill
does not establish that an outside service verified the user's work.

## Decision

Add a signed-in, local work sample list beside GitHub projects on Career DNA. A sample records a
title, a contribution in the user's own words, up to eight skills and an optional HTTPS citation.
A GitHub milestone uses an exact commit or pull request URL. For private work the user can
describe the contribution without a link. Reject credentials in URLs, query strings and fragments.
Northstar does not visit these links. The existing public GitHub reader and its attribution limits
are unchanged.

Store up to 50 active samples per candidate in append-only rows with separate removal records.
Serialize writes on the candidate. An active link can appear only once. A client request ID prevents
a delayed retry from restoring a removed sample. The local growth reader uses the sample ID as a
project citation with explicit self-report wording. Skills and titles reach the local direction and
report calculations. URLs are kept out of scoring. These writes send no content to a language model.
Only IDs enter events. No samples become resume facts or authorize external actions.

## Consequences

Removal excludes a sample from current evidence while preserving its local history and prior
reports. The UI reports refresh failures separately from a saved sample. Building a report still
requires a resume. No extension permissions, network requests to third parties or private tokens
are needed. Automated public sync remains available as a distinct source under ADR-0065.
