# History: Feature settings

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- Feature settings in the app (NS-319, ADR-0035, Proposed), slice 1: Paul's non-secret on/off
  settings and their numbers are stored in the database and win over the settings file's values,
  which stay the starting settings; secrets stay in the environment. The catalog is
  `FEATURE_SPECS` in `packages/domain` (`feature-settings.ts`: key, environment name, kind,
  bounds, default; `effectiveFeature`, `featureEnvText`; `LIVE_FEATURES` lists those whose readers
  follow the stored value, today `job_pipeline`, `queue_daily_cap`, since slice 2 `apply_browser`,
  since slice 3 `answer_drafts` and since slice 4 `recruiter_extract`, `recruiter_replies` and
  `follow_up_nudges`, and since slice 5 `job_embeddings` and
  `duplicate_threshold`, a `share` shown as a whole number out of 100, and since NS-351
  `board_poll`, listed first, and since NS-390 `cover_letters`). Since NS-351 slice 2 also autonomy presets (`autonomy-presets.ts`:
  `AUTONOMY_PRESETS`, `PRESET_VALUES`, `presetOf`): Observe and draft, I approve each one ("Assisted apply" before NS-328 slice 4l) and High
  throughput, each a full set of values for `PRESET_KEYS` (every live setting but embeddings,
  their threshold and cover letters), stored by `setFeaturePreset` (`packages/db`: each changed key its own row and
  event, plus one `features.preset_chosen`, in one transaction; the same preset again stores
  nothing), chosen through the API's `POST /settings/features/preset` (session only), whose views
  name the preset in effect or `custom`, and picked on the page's "How much Northstar does for you"
  (`app/settings/features/preset-picker.tsx`, words in `src/feature-settings.ts`). A preset never
  touches the auto-approve rule, the Gate, `auto_apply` or a safety switch. Stored in append-only
  `feature_setting` (`packages/db`, `feature-setting-write.ts`: `setFeatureSetting`,
  `readFeatureSettings`; `features.setting_changed` by `user`, the key and value only). The API's
  `GET` and `POST /settings/features` (session only, `apps/api/src/feature-settings.ts`; a refusal
  is `400 invalid:<key>`) and the web app's "What Northstar does for you" (`/settings/features`,
  listed first under "How Northstar works"). The worker's job pipeline starter now runs always and
  reads the setting on every pass (`src/features.ts`), so turning it on needs no restart, and
  `pnpm beta:check` reports it from the app's setting. Since slice 2 sending applications too:
  the worker's apply-browser pool is a supervised pool (`browserPool`, `src/browser-pool.ts`) that
  reads the effective `apply_browser` (`applyBrowserOn`) every 30 s, creates the pool's Temporal
  `Worker` while it is on and shuts it down while it is off (a submission under way finishes its
  steps), so no restart is needed; a failed read never starts it and three in a row stop it, and the pool's own failure
  still stops the worker. The submit activity is bound whenever `WORKER_CHROMIUM_PATH` names a
  browser (`config.chromiumPath`, checked at start), which stays a settings-file value: the page
  says so in plain words, and `pnpm beta:check` says when sending is on but can't run without it.
  Health's beat follows the pool. The Gate's checks and the `auto_apply` kill switch are
  unchanged. Since slice 3 answer drafts too: each package that stops reads `answer_drafts`
  (`answerDraftsOn`) before drafting, and the Claude key and caps are read whenever a real key is
  set (`config.draftingLlm`; so a malformed `LLM_*_CAP_USD` now stops the worker at start whenever
  a key is set, as it already stops the API); without a key nothing is drafted, the worker logs
  one warning (no value), the page says the key stays in the settings file, and
  `pnpm beta:check` says when drafting is on but can't run. Adding the key needs a restart. Since
  slice 4 `funnel inbox`'s three steps too (grading, replies by grade, follow-up nudges):
  `inboxSteps` (`packages/funnel`, `config.ts`) reads Paul's stored settings at the start of each
  run, before Gmail consent, over `RECRUITER_EXTRACT`, `RECRUITER_REPLIES` and
  `FOLLOW_UP_NUDGES` (the starting settings; a bad file value or a failed read still stops the run,
  never counting as on). Since slice 5 the `jobs` command's embeddings and their threshold too
  (`embeddingSettings`, read at its start; the OpenAI key stays in the settings file, and the page
  says Northstar can't guess the threshold yet). Kill switches are unchanged.
  Since NS-398 (Paul on #842: "Turn them all on by default") every switch in `FEATURE_SPECS`
  defaults on, so a setting neither the app nor the settings file names is on. Paul's stored value
  still wins, then the file's; `off` in the file keeps one off, and a switch's file value that
  isn't a valid one reads as off, never as the default. The readers that turned "unset" into
  "off" (`inboxSteps`, `embeddingSettings`) now pass the file's text to `effectiveFeature`; the
  loaders that check a file value (`loadFunnelConfig`, `loadEmbedConfig`) are unchanged. A setting
  on that can't run says so: sending without `WORKER_CHROMIUM_PATH` on Status and in
  `pnpm beta:check`, drafts without a Claude key in `pnpm beta:check`, embeddings with no
  threshold as `blocked`. The Gate, the "Send applications for me" rule (off until Paul saves one),
  kill switches, spend caps and ADR-0003 are unchanged. No migration.
  Since NS-351 slice 3 Status also lists "What runs in the background": `WORKER_LOOPS` and `LOOP_SPECS`
  (`packages/domain`, `worker-loops.ts`: each loop, how often it runs, the setting it reads; a
  worker test holds the minutes equal to each workflow's own), each loop's last pass in
  `worker_loop_pass` (`packages/db`, migration 0139: one row per candidate and loop, `ran`, `off` or
  `failed`, overwritten every pass, state like `worker_heartbeat`; `recordLoopPass`,
  `readLoopPasses`), written by the worker's loop activities wrapped where they are bound
  (`recordingLoopPasses`, `apps/worker/src/activities/loop-pass.ts`; no workflow change, a failed
  record logged by class and never failing the pass), served by the API's `GET /system/loops`
  (session only, `apps/api/src/loops.ts`: either read failing is `503`, never a guess) and worded
  by `loopRows` (`apps/web/src/loops.ts`; "Never yet" before a loop's first pass).
