# NS-532: Keep the extension key where content scripts can't read it

Status: done
Requirements: NFR-SEC-004 (untrusted pages never get Northstar's credentials)
Rules that apply: `.claude/rules/extension.md`, ADR-0019 (the extension's scoped key), ADR-0080
(its later-code note: keep the key where content scripts can't read it)

## Why
Parent #1312, from NS-522 slice 1 (#1324). The extension key sits in `chrome.storage.local`,
which every content script can read. One content script, `ai-project-content.js`, runs in every
frame on user-content sites. ADR-0080 lets that key read one armed application's fill for 10
minutes, so it must live where no content script can reach it.

## Behavior
- The key lives in the extension's own IndexedDB (`src/key-store.ts`). Only the service worker,
  the popup and the options page can open it (origin `chrome-extension://<id>`); a content script's
  IndexedDB is the page's. It survives a browser restart, so the key is never pasted again.
  Northstar's address isn't a secret and stays in `chrome.storage.local`.
- The first read after updating moves an existing key once: it is copied into the store only if
  the store has none, and the old copy is removed only after the copy is stored.
- No new permission: `manifest.test.ts` is unchanged.

## Acceptance criteria
- [ ] `key-store.test.ts`: the move (once, a newer key kept, never lost on failure), reads and
  saves.
- [ ] A test fails if any content script, or anything it imports, touches `chrome.storage`,
  IndexedDB or the store, or if any source puts the key in `chrome.storage.local`.
- [ ] `manifest.test.ts` passes unchanged.

## Failure modes
A store that can't be read makes the popup say "Couldn't read your extension key. Try again."
(`KEY_UNREADABLE`), never a stuck "Saving…". A failed save on the options page says so and never
shows "Saved.". A failed move leaves the old copy in place for the next try.

## Observability
None: the extension logs nothing about the key.

## Out of scope
Encrypting the key at rest; the server side of ADR-0080.

## Open questions
None.
