# NS-398: every feature setting starts on

Issue #842 (Parent #794). ADR-0035 (feature settings, Proposed). Requirements: APPLY-004 (approval
stays), RES-* (fail small).

## Why

Paul, 2026-12-10, through the orchestrator: "Turn them all on by default". Earlier, about
discovery: "Must be on we want the system working fully" (#803). He wants Northstar working fully
from the start, not turned on one setting at a time.

## What changes

1. **Defaults.** Every switch in `FEATURE_SPECS` defaults to on:
   - checking job lists (`board_poll`);
   - preparing applications (`job_pipeline`);
   - sending approved applications (`apply_browser`);
   - answer drafts;
   - recruiter grading, replies by grade and follow-ups;
   - spotting the same job twice (`job_embeddings`);
   - discovery (already on since NS-382).

   The numbers keep theirs: the daily cap stays 25, and the duplicate threshold has no default.
2. **What "default" means.** It is the value when Paul set nothing in the app and the settings file
   doesn't name it. A stored value always wins, so an "off" Paul saved stays off. A file value of
   `off` still turns one off.
3. **Readers that turned "unset" into "off".** These now let the default apply:
   - `inboxSteps` (`packages/funnel`): recruiter grading, replies and follow-ups;
   - `embeddingSettings` (`packages/sources`).

   A bad file value is still refused by name.
4. **Where a setting is on but can't run**, it says so and never fails silently:
   - sending without `WORKER_CHROMIUM_PATH` is the browser pool's `no_browser` readiness: "Needs
     setting up" on Status and a line in `beta:check`;
   - drafting without a Claude key logs one warning, `beta:check` says so, and nothing is drafted;
   - grading and replies run only in `funnel inbox` or the worker's inbox reads, which need the
     Claude key anyway;
   - embeddings with no OpenAI key or no threshold are `blocked`, named once per worker, and send
     nothing.

   `beta:check` says "on by default" where neither the app nor the file set a switch.
5. **Unchanged.**
   - The Approval Gate: nothing is sent without Paul's OK or a "Send applications for me" rule he
     saved himself, which stays off until he saves one.
   - The kill switches, `auto_apply`, the spend caps, ADR-0003 and the prep loop (`WORKER_PREP_PLAN`,
     not a feature setting).
   - No migration.
6. **Docs.** `.env.example`, AGENTS.md, `.claude/rules/worker.md`, the runbook and README say the
   settings start on.

## Acceptance

- `FEATURE_SPECS`: every switch defaults on (the test that said off is replaced: Paul's decision on
  #842).
- With nothing stored and nothing in the file, each reader says on: `boardPollOn`,
  `jobPipelineSetting`, `applyBrowserOn`, `answerDraftsOn`, `inboxSteps`, `embeddingSettings`
  (blocked without a key or threshold).
- A stored "off" stays off, and a file `off` stays off.
- `checks` green.

## Decisions made without Paul (ADR-0016)

- Tests that held "off by default" change to "on by default". Paul approved this assertion change
  in the issue.
- Files outside a narrow plan: every reader and doc above.
