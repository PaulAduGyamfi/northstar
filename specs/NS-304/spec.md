# NS-304: Plain words in the browser extension and the last setup error lines

Status: in progress
Issue: #529 (Parent: #493)
Requirements: UX-020 (plain words), APPLY-006 (the pre-fill handoff, wording only)
Rules that apply: `.claude/rules/web.md` (plain words), ADR-0019 (the extension's own key),
ADR-0029/ADR-0030 (the pre-fill code flow stays exactly as it is), ADR-0024 and NS-246 (the
reveal flow's logic stays exactly as it is), AGENTS.md

## Why
The beta is for a non-technical person: "no jargon … and no clutter" (#493). The web app's words
are plain since NS-292 and NS-301–303. The "Save to Northstar" extension still says "API address",
"Extension token", "handoff", "package", "approval" and "check the API's log". The reveal flow's
wrong-address line on Settings → Job site accounts names a setting, `NORTHSTAR_WEB_ORIGIN`.

## Behavior
This ticket changes words only. Every request, check, timeout, field name and storage key stays
the same. The manifest and its permissions are unchanged.

1. **Options page** (`static/options.html`, `src/options.ts`, `src/settings.ts`).
   - "Northstar API address" becomes "Northstar's address on this computer". A hint under it
     says to leave it as it is unless Northstar's address was changed.
   - "Extension token" becomes "Extension key". The hint says it is the extension key shown with
     the sign-in key when Northstar was set up.
   - The refusals read "The address must look like http://127.0.0.1:8787." and "Paste your
     extension key first."
2. **Popup** (`static/popup.html`, `src/popup.ts`).
   - "Pre-fill code" becomes "Code from Northstar". The hint reads "On the application's page,
     paste the code you get from Pre-fill on Northstar's Today page. You submit the form
     yourself." It names the button and the page, not the card, whose title another agent may
     change.
3. **Save results and errors** (`src/capture.ts`).
   - 401: "Northstar didn't accept the extension key. Check it in the extension's options."
   - 429: "Too many wrong keys. Wait a minute, then check the key in the extension's options."
   - 400: "Northstar couldn't read this request. Reload the extension, then try again." It no
     longer shows the HTTP code.
   - 500: "Northstar hit a problem saving this page. Try again in a minute."
   - No answer: "Northstar isn't running on this computer. Start it, then try again."
4. **"Fill this form" messages** (`src/prefill.ts`, `src/prefill-run.ts`). No "handoff", "package"
   or "approval".
   - not_found: "Northstar doesn't know that code. Press Pre-fill in Northstar for a new one."
   - closed: "That application is already done in Northstar."
   - no_package: "Northstar has no answers ready for that application."
   - not_approved: "You no longer have that application approved, so nothing was filled."
   - changed: "The answers changed after you approved them, so nothing was filled."
   - form_changed: "Northstar's answers don't fit this form, so nothing was filled."
   - grant_invalid: "That code has expired or was already used. Press Pre-fill in Northstar for a
     new one."
   - A code that isn't one: "That isn't a code from Northstar. Copy it again from Pre-fill on
     Northstar's Today page."
5. **A banned-words test** (`src/plain-words.test.ts` in the extension). It reads every visible
   string in `src/*.ts` (not tests) and the text of `static/*.html`, and fails on the web app's
   `BANNED` list plus "token", "grant", "handoff" and "approval". It reuses the web app's reader
   rules, copied into the extension, because the extension can't import from `apps/web`.
6. **The reveal flow's wrong-address line** (`apps/web/src/reveal.ts`, `WRONG_ADDRESS`). It
   becomes "Open Northstar from its usual link, http://northstar.localhost:3100, and try again."
   It names no setting. The message stays on 403 for both steps, and nothing else in the file
   changes.
7. **`pnpm keys`** (`apps/api/src/keys.ts`, `keysText`). "Extension token" becomes "Extension key"
   in the printed text, so the words match the extension's options. The printed settings line
   keeps its real name, `NORTHSTAR_EXTENSION_TOKEN_SHA256`, which Paul must copy exactly.

## Acceptance criteria
- [ ] The options page, popup and every extension message use the new words, with updated tests.
- [ ] `apps/extension/src/plain-words.test.ts` fails if a banned word appears in visible text.
      Adding one makes it fail.
- [ ] `reveal.ts`'s diff touches only the `WRONG_ADDRESS` string, plus a test that it names no
      setting. security-reviewer signs it off.
- [ ] `keysText` says "Extension key", and its test still finds the settings line.
- [ ] The manifest is unchanged (`git diff` empty), and `manifest.test.ts` passes.
- [ ] The PR has screenshots of the popup and options page, plus an old/new wording table.

## Failure modes
Unchanged. Every refusal still sends nothing and fills nothing. Only its words change.

## Out of scope
The manifest, permissions, storage keys, request shapes, timeouts and the pre-fill and reveal
logic. The web app's pages other than the reveal line (agents 1 and 3).
