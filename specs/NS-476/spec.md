# NS-476: Remove the LinkedIn background fetch

Status: draft
Requirements: SRC-002, SRC-005, SRC-006, UX-014
Rules that apply: ADR-0003, ADR-0063, ADR-0068, ADR-0069, ADR-0070, ADR-0076 (new, proposed),
`.claude/rules/extension.md`, `.claude/rules/web.md`

## Why

ADR-0068 lets the extension fetch LinkedIn posting pages in the background after **Check now**,
with the user's own LinkedIn cookies, while the user is looking at Northstar, not at LinkedIn. For
Northstar as a service this risks LinkedIn's terms and the user's account (issue #1197, parent
#1191). Paul: anything that loads LinkedIn without the user viewing the page goes.

## Behavior

- **Check now** reads due boards and 30 days of Gmail alerts (ADR-0063) as before. It no longer
  hands a scan ID to the extension, and the extension never requests `www.linkedin.com`.
- The extension loses its background LinkedIn lookup (`src/linkedin.ts`) and its Northstar-page
  content script (`src/northstar-content.ts`), which existed only to start that lookup. The
  service worker no longer accepts a lookup connection.
- The manifest drops `https://www.linkedin.com/*` from `host_permissions` and the Northstar
  content script. **Save this job** on a LinkedIn posting the user has open still reads that
  tab through `activeTab` and `scripting` after the user's click (ADR-0069's selected-posting
  capture, `src/linkedin-posting.ts`); it fetches nothing.
- The API drops `POST /jobs/linkedin/resolve` and the scan's Chrome states (`connecting`,
  `checking`, `unavailable`). `POST /system/manual-scan` no longer returns a `scanId`.
- ADR-0070's recovery stays: on **Check now** the API may still read a saved, validated employer
  posting, never LinkedIn. **Stop checking links** still stops it.
- The Jobs page no longer dispatches `ns:resolve-linkedin-background`. While imports still lack an
  employer link it says how many, and that the user can open one on LinkedIn and choose
  **Save this job**.
- ADR-0076 (proposed, for Paul to accept) supersedes ADR-0068 and the background parts of
  ADR-0069 and ADR-0070.

## Acceptance criteria

- [ ] `apps/extension/static/manifest.json` has no `linkedin.com` host permission and no
  Northstar-page content script (`manifest.test.ts`).
- [ ] No extension or API source calls `https://www.linkedin.com` with `fetch` (a test reads the
  sources).
- [ ] `POST /jobs/linkedin/resolve` is gone, and `POST /system/manual-scan` answers no `scanId`.
- [ ] Recovery of saved employer postings still runs and stops on **Stop checking links**
  (`alert-link-scan.test.ts`).
- [ ] The Jobs page words pending imports without naming Chrome (`manual-scan` tests).
- [ ] Gmail alert import and "Save to Northstar" tests still pass unchanged.

## Failure modes

Nothing new can fail: a path is removed. An older extension that still tries to connect finds no
listener and no endpoint (`404`), so nothing is fetched.

## Observability

No new events. The removed endpoint's span goes with it.

## Out of scope

- `nextAlertLink`, the database reader that queued the lookup, has no caller left but is asserted
  throughout other tests; a follow-up issue removes it. `knownLinkedInUrl` and migration 0178's
  tables stay: recovery and saves use them.
- In scope after review: `readCompanyAction` loses its inert-fragment mode (the background
  parser), keeping only the open-tab read.
- No migration.

## Open questions

None.
