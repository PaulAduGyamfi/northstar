# NS-484: Never name job sources in the app

Issue #1224, parent #1191. Rules that apply: ADR-0063, ADR-0077, NS-292 (plain words), NS-328
(readability).

## Why

Paul (2026-12-17): where Northstar gets its jobs is confidential, and the app must never show it.
NS-476 also removed the background lookup, so wording that promises it must go.

This spec, the PR and the commits name no provider either: the repo is public. Strings are
described by file and by kind of source.

## Inventory (user-visible strings before the change)

Kinds of source:
- **A** the job alert provider (whose alerts reach the user's email);
- **D** the monthly discussion-board hiring thread;
- **W** the public web index behind automatic discovery;
- **F** feeds;
- **L** the removed background lookup.

| Where | String's role | Kind |
|---|---|---|
| `packages/domain/src/part-names.ts` and its web copy `apps/web/src/plain-words.ts` (`SITES`, `PROPER`) | Status and feed names for two watch kinds | D, F |
| `packages/domain/src/feed.ts` `board`, `siteThing` | Activity lines for those watch kinds | D, F |
| `packages/domain/src/feed.ts` `source.discovered` | Activity line saying where a company was found | W |
| `apps/web/src/loops.ts`, `feature-settings.ts`, `dead-letters.ts` | Name of the discovery loop and setting | W |
| `apps/web/src/dead-letters.ts` | Inbox step that reads alert emails | A |
| `apps/web/src/company-watch.ts` `boardLabel` | Labels of two watch kinds on Paul's own list | D, F |
| `apps/web/src/manual-scan.ts` | Scan progress for alert emails; "feeds paused"; "open one on the provider and save it" | A, F, L |
| `apps/web/app/scan-status.tsx` | Check now's title and description | A |
| `apps/web/app/jobs/jobs-found.tsx` | Jobs headings, the alert breakdown, "once we find a company link", the provider's own apply feature | A, L |
| `apps/web/app/jobs/job-browse.tsx` | Source filter descriptions | A, F |
| `apps/web/app/jobs/job-list-item.tsx` | A badge naming the provider on a job | A |
| `apps/web/src/jobs.ts` | Source filter option; "Try Check now" for a missing description | A, L |
| `packages/db/src/watch-write.ts` | The stored reason of the discovery event (shown nowhere today: the feed template replaces it) | W |

Kept on purpose:
- The job sites a user applies on, which also name the site on Paul's own boards page and in
  application steps (item 4).
- Paul's own profile on a professional network (headline, export, overlooked strengths): that is
  his profile, not a job source.
- Gmail and Calendar, the user's own accounts.
- The extension's refusal for a list page it won't read.
- Generic words: "job boards", "sources", "Employer boards only".

## Behavior

- Each string above says what happened in plain words, with no source named, for example:
  - "Northstar found a company hiring for roles like yours";
  - "a job list";
  - "Jobs from your job alert emails";
  - "Check for new jobs".
- A job from an alert email with no company link says it shows its details once you open the
  posting and save it with the extension. Nothing promises Check now will find the link.
- "From an alert" shows only on a job an alert email brought, never on one saved by hand.
- A job's own posting link, the employer's name and the site to apply on stay visible.
- Internal codes, event types, switch keys and logs are unchanged.

## Tests

- `apps/web/src/no-sources.test.ts` fails when visible text names a provider or sourcing method
  from `SOURCE_DENYLIST`, a code-only list.
- It reads the web app, the service worker, the extension's sources and static pages, and the
  domain lines the pages show as sent.
- Existing tests that pinned an old string are updated to the new one, never loosened.

## Acceptance

- [ ] Every inventory row reworded; the denylist test passes and fails on a planted string.
- [ ] Plain-words, readability and parity tests pass.
- [ ] `apps/web`, `apps/extension` and `packages/domain` lint, typecheck and tests pass.
