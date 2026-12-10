# NS-381: Default daily queue cap of 25

Issue: #802. Parent: #794 (NS-374, robustness bar).
Requirement: APPLY-007 (never more than 25 a day).

## Why

Paul decided this on 2026-12-10 (#794, item #15 volume), choosing "25 a day (Recommended)".
Every application still needs his OK or a rule he set. The old default of 5 was chosen while
Paul watched the pipeline's first runs.

## Behavior

- When neither Paul's stored setting nor `WORKER_QUEUE_DAILY_CAP` names a number, the job
  pipeline queues up to 25 ready jobs a UTC day. That is APPLY-007's ceiling
  (`MAX_QUEUE_DAILY_CAP`).
- A number Paul saved in Settings → "What Northstar does for you", or set in the apps' settings
  file, still wins. A bad value still reads as the default.
- The autonomy presets keep their own numbers: 5 for Observe and draft, 10 for Assisted apply
  and 25 for High throughput. Paul picks a preset himself, so it isn't the default.
- Nothing else changes. The Gate, the undo window, `auto_apply` and the Apply Gateway's pacing
  (25 a day, 90 s apart) stay as they are.

## Changes

- `packages/domain/src/feature-settings.ts`: `queue_daily_cap` defaults to 25.
- `apps/worker/src/config.ts`: `DEFAULT_QUEUE_DAILY_CAP` is 25.
- The tests that pin the default move from 5 to 25. This is Paul's decision, and no check is
  loosened.
- The example settings file, AGENTS.md and README.md now say the default is 25.

No migration.

## Acceptance

- `loadWorkerConfig({ WORKER_JOB_PIPELINE: "on" })` gives `dailyCap: 25`.
- `jobPipelineSetting` with nothing stored and no cap in the environment gives 25.
- `effectiveFeature("queue_daily_cap", null, "99")` gives 25 from the starting setting.
- `checks` is green.
