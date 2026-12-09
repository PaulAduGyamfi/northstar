# ADR-0035 — Non-secret on/off settings live in the database; the environment is the default

**Status:** Accepted (Paul, 2026-12-09: "Your recommendation", in chat with the orchestrator; built and running) · **Date:** 2026-12-02

## Context
Paul's beta test (#493, #565): nothing happens until he edits the apps' settings file and restarts
Northstar. Turning on "find and apply to matching jobs" meant opening that file, typing
`WORKER_JOB_PIPELINE=on`, and restarting the worker. That fails S1 (hands-free, at most one click).

Today every feature setting is an environment variable read once at start (`loadWorkerConfig`,
`loadFunnelConfig`, `loadEmbedConfig`):

- `WORKER_JOB_PIPELINE`, `WORKER_QUEUE_DAILY_CAP`
- `WORKER_APPLY_BROWSER`, `WORKER_ANSWER_DRAFTS`
- `RECRUITER_EXTRACT`, `RECRUITER_REPLIES`, `FOLLOW_UP_NUDGES`
- `JOB_EMBEDDINGS`, `JOB_DUPLICATE_THRESHOLD`

None of them is a secret. The secrets they unlock (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, the
VAPID keys) are, and so is anything machine-specific such as `WORKER_CHROMIUM_PATH`'s browser.

There is already a pattern for this: fresh-job alert settings (NS-199) are stored in append-only
`alert_setting`, newest wins, a null field means "use the `ALERT_*` default", and the alert pass
reads them on every pass.

The kill switches (`kill_switch`, NS-126) are a different thing: an emergency stop per subsystem
(`auto_apply`, `agent:<route>`, `source:<ats>`), each one on by default. A feature setting says
whether Paul wants a feature at all; a kill switch pauses one that runs.

## Decision
1. **Non-secret feature settings are stored in the database**, in append-only `feature_setting`
   (one row per change of one setting, the newest per setting current, ADR-0012). A row whose value
   is null means "back to the default".
2. **The environment value is the default.** The effective value is the newest stored value, else
   the environment's, else the code's default (always off for anything that acts). A bad stored
   value can't exist (a CHECK and the writer); a bad environment value still stops the app at
   start, as today.
3. **Secrets stay in the environment.** A setting that needs a secret to work is shown as "can't
   turn on yet" with the fix; the app never asks for the secret.
4. **Readers read the effective value on every pass**, never once at start, so a change takes
   effect with no restart. A long-running loop that acts only while a setting is on runs always
   and does nothing while it is off.
5. **Only Paul changes them**, through a session-only API (`POST /settings/features`), with a
   domain event (`features.setting_changed`: the setting's key and new value, never anything
   else) and a fixed-word feed line.
6. **One catalog** in `packages/domain` (`feature-settings.ts`) lists each setting: its key, its
   environment name, its kind (on/off or a whole number with bounds) and its default. The table's
   CHECK lists the same keys; a test holds them equal.
7. **Kill switches are unchanged.** `auto_apply` off still stops any submission at once, whatever
   the feature settings say.

## Consequences
- Paul turns a feature on from Settings → "How Northstar works" and sees it work within one pass
  (the job pipeline's starter runs every 10 minutes).
- The settings file keeps working: whatever it says is the default until Paul changes it in the
  app. The page says which ones he set and offers "Use the starting setting".
- Each reader moves over in its own slice. Until a setting's reader reads the database, the page
  doesn't show it, so no switch on screen ever does nothing.
- The apply-browser pool (`WORKER_APPLY_BROWSER`) is the hardest: the pool isn't created while it
  is off. Following the stored value means starting and stopping that pool while the worker runs.
  That is its own slice (NS-319 slice 2), reviewed by the `security-reviewer`: a supervisor reads
  the setting every 30 s and creates or shuts down the pool's Worker. The Chromium path stays an
  environment setting (it names a program to run), and the page says so.
- The page shows the starting setting as the server reads its environment; the worker reads its
  own. Both load the same apps' settings file, so they agree unless someone runs them with
  different files.
- One more table, and one small indexed read per pass.

## Alternatives considered
- **Write the settings file from the app.** Rejected: the app would hold write access to the file
  with every secret, and a restart would still be needed.
- **Reuse `kill_switch`.** Rejected: its default is on and it holds no values (the daily cap, the
  threshold); mixing "pause" with "do I want this" would make the Status page's switches mean two
  things.
- **One row per version of all settings (like `alert_setting`).** Rejected: a column per setting
  and a migration for each new one. One row per change of one key keeps the table the same as
  settings move over.

## Amendment: the board poll (NS-351, 2026-12-09)
Paul chose on #713 (Parent #493) to move the board poll into the app. This follows items 1–7, with
one difference, recorded here:
- `board_poll` (environment `WORKER_BOARD_POLL`, a switch, default off) joins the catalog and
  `LIVE_FEATURES`, listed first: finding jobs is where everything else starts. Migration 0133
  adds it to the table's key CHECK.
- Per item 4, the worker's board poll runs always, and each pass reads `board_poll` first
  (`boardPollOn`). Off, a pass reads nothing; a failed read fails the attempt and never counts
  as on.
- **The difference from item 2:** the fresh-job alert defaults (`ALERT_*`) are now read at start
  whatever the setting, so a bad one can no longer stop the worker only when the poll is on. It
  doesn't stop the worker at all. The poll still runs and scores, sends no alerts, and says which
  setting is bad by name only, in a warning `pnpm start` shows and in `pnpm beta:check`. Stopping
  the worker would stop every other loop for an alerts-only problem.

## Amendment: autonomy presets (NS-351 slice 2, 2026-12-09)
Paul chose on #713 one mode picker over separate switches. A preset is a full set of values for
the feature settings it governs, stored the same way as any change:
- `AUTONOMY_PRESETS` (`packages/domain`, `autonomy-presets.ts`): Observe and draft, Assisted
  apply and High throughput. Each sets `board_poll`, `job_pipeline`, `queue_daily_cap`,
  `answer_drafts`, `recruiter_extract`, `recruiter_replies`, `follow_up_nudges` and
  `apply_browser` (`PRESET_KEYS`, all of them live features). Observe and draft turns sending off
  with 5 a day; Assisted apply sends what Paul approved, 10 a day; High throughput, 25 a day
  (APPLY-007's ceiling).
- Embeddings and their threshold are never set by a preset: they need a key and a measured number.
- `setFeaturePreset` (`packages/db`) writes every changed key as its own `feature_setting` row
  and `features.setting_changed` event, plus one `features.preset_chosen` (the preset and how many
  changed; feed "You chose Assisted apply"), in one transaction under the candidate's row lock.
  The same preset again stores nothing.
- No preset is stored as a preset. `presetOf` names the preset whose every value is in effect,
  else "Custom", so a change of one switch afterwards reads as Custom at once.
- A preset never touches the auto-approve rule ("Send applications for me"), the Gate,
  `auto_apply` or any safety switch. Even High throughput sends only what Paul, or a rule he set
  himself, approved.
