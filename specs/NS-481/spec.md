# NS-481: Remove nextAlertLink

Issue #1214, parent #1197 (NS-476). Rules that apply: ADR-0063, ADR-0069, ADR-0070, ADR-0077.

## Why

NS-476 removed the LinkedIn background lookup (ADR-0077). `nextAlertLink` (`packages/db`,
`alert-links.ts`) handed that lookup the next posting ID and now has no caller. Only tests still
call it.

## Behavior

No behavior a user sees changes. Removed:

- `nextAlertLink` and its export.
- The `started` query that only it used: the `{ started }` variant of `legacyPosting` and the
  `started` field of `storedPostings`' query.

Kept: `knownLinkedInUrl`, migration 0178, `pendingLinkedInDetails`, `unscoredLinkedInJobs`,
`saveLinkedInJob`, `recordAlertLink` and `alertLinkCounts`. Check now's saved-posting recovery
(ADR-0070) still reads them.

## Tests

Tests that only checked `nextAlertLink`'s order go with it. In tests that also check other
behavior, each `nextAlertLink` assertion is replaced, where one exists, by the reader the app
still uses for the same fact (`pendingLinkedInDetails`, `knownLinkedInUrl`, `alertLinkCounts`).
Every other assertion stays as it is.

## Acceptance

- [ ] No code, test, rule or ADR names `nextAlertLink` (the NS-476 and NS-481 specs keep the history).
- [ ] `packages/db` and `apps/api` lint, typecheck and tests pass.
- [ ] Docs and rules that mention it are updated.
