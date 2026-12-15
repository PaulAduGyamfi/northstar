# NS-452 Background resume imports

Issue #1103. CPG-001/002, UX-015/018/019, ADR-0005, ADR-0007, ADR-0018, ADR-0058.

## Goal

After Add, people can keep using Northstar. A signed-in status line follows the
file from inspection through local processing. Review stays explicit for flagged
and unchecked documents. Only confirmed imports and unchanged files count as saved.

## Plan

- apps/api wraps the existing bounded, session-only resume import in one local
  task at a time. A random upload ID identifies a request. Replay the same start
  safely and expose fixed results only to the session that started it.
- apps/web keeps selection and review in the root layout while navigating,
  shows progress in AppShell and recovers accepted tasks with a random ID in
  tab storage. Never persist file bytes, file names or profile results in browser storage.
- Exercise blocked imports, duplicate requests and session isolation in API tests.
  Exercise navigation, reload, review, failures and recovery in a Chromium test
  in apps/worker. Use synthetic data. Run targeted checks and full workspace CI.

## Limits and failure handling

The local API must stay running. Keep only bounded results in API memory for 30
minutes. A missing result or lost connection never proves success. Recheck status
before asking for a retry. Keep profile writes, evidence, sending rules and approvals
unchanged. No new database schema, dependency or external service.
