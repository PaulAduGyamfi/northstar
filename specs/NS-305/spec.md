# NS-305: Plain words for the reasons Northstar gives when saving or loading fails

Status: in progress
Issue: #531 (Parent: #493)
Requirements: UX-020 (plain words), SRC-002 (capture from the browser), OBS-002 (the feed)
Rules that apply: `.claude/rules/web.md` and `.claude/rules/extension.md` (plain words), AGENTS.md

## Why
The beta is for a non-technical person (#493). NS-304 made the extension's own words plain, but
some text still reaches the screen word for word from the server:

- **The extension.** A refused or failed save shows the reason from `POST /jobs/capture`. These
  reasons are written for the terminal, for example "--url must be an http(s) link" and "the page
  answered 403".
- **The web app.** It shows two kinds of server text as they are: feed lines (`feedLine`,
  `packages/domain/src/feed.ts`) and health reasons (`systemHealth`,
  `packages/domain/src/health.ts`). Some of these use engineering words:
  - "Turned off in the worker's settings"
  - "… closed a handoff"
  - "a form that no longer matches the package"
  - "a subsystem"
  - "(tier 1)"

The other places where the web app shows API answers already turn codes into words through its
own tables. Those are `grantMessage`, `editResultWords`, `saveWords` and similar.

## Behavior
Only the words change. Every status, error code, payload field, request and check stays as it is.

1. **Capture reasons** (`apps/api/src/capture.ts`).
   - The answer's `reason` becomes a fixed everyday sentence, chosen by the answer's `status`
     (`CAPTURE_REASONS`), never the ingest step's own text:
     - refused: "Northstar couldn't use this page's address. Open the job's own page and try
       again."
     - failed: "Northstar couldn't read this page. Try again in a minute."
   - `status`, `via` and the other fields are unchanged.
   - The ingest step's own reason goes on the request's span as a code-like attribute
     (`capture.refused`, `capture.failed`, true only). The span never carries the text, so a page's
     address can't leak into traces.
   - The CLI (`jobs add`) keeps its own reasons. `packages/sources` doesn't change.
2. **The extension** (`apps/extension/src/capture.ts`).
   - A refused or failed save is worded from its status alone, in the same sentences as
     `CAPTURE_REASONS`. The server's `reason` is never shown, so no text the server sends can
     reach the popup (security review).
   - "Not a job" reads: "Northstar couldn't read a job on this page. Try saving it from the job's
     own page."
3. **Feed lines** (`packages/domain/src/feed.ts`).
   - `form_changed`: "a form Northstar can't fill in safely by itself" (true for every way the
     gateway ends there: no form, off the job site, a shape it refuses, a field or file it can't
     fill).
   - "… closed a handoff" becomes "… closed an application that needed you".
   - "a subsystem" becomes "a part of Northstar".
   - "(tier N)" becomes how often the board is checked: tier 1 "(checked every 10 minutes)",
     tier 2 "(every 20 minutes)", tier 3 "(every hour)". These are the poller's own schedule
     (`packages/sources`).
4. **Health reason** (`packages/domain/src/health.ts`). "Turned off in the worker's settings"
   becomes "Turned off in Northstar's settings".
5. **Tests.**
   - The extension's banned-words test also reads `apps/api/src/capture.ts`, since the extension
     shows its sentences.
   - The web app's banned-words test also reads `packages/domain/src/feed.ts` and `health.ts`,
     since the web app shows their text. In those files, a whole string that is one lowercase word
     is a payload field name or kind code, never shown text, so it is skipped.
   - Existing tests are updated to the exact new strings. None is loosened.

## Acceptance criteria
- [ ] `POST /jobs/capture` answers a refusal or failure with the fixed sentence for its status,
      whatever text the ingest step gave. A test feeds it a terminal-style reason and gets the
      sentence back.
- [ ] The extension words a refused or failed save from its status alone, never the server's
      text, and a test feeds it terminal-style text to prove it.
- [ ] The feed and health strings above use the new words, with their tests updated to the exact
      new strings.
- [ ] Each banned-words test fails when a banned word is put back into one of the newly covered
      files.
- [ ] No status, code, payload field or behavior changes. `git diff` shows strings and tests only,
      plus the span attribute.

## Out of scope
- Code names put into feed lines, such as a dependency's or board's code (`anthropic`,
  `source:greenhouse`). Wording those needs a shared name table, which is noted for later.
- `apps/web` pages owned by agents 1 and 3.
- `packages/sources`' CLI reasons.
