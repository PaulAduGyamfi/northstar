# NS-482: make two timing-dependent tests stable

Status: in progress (agent 7, autonomous lane). Parent: #1191. Issue: #1216.

## Why

Two tests failed CI on a docs-only PR (#1215), one per run:

- `packages/profile`, `tailor/files.test.ts` "keeps more lines when two pages are allowed": hit
  the 5 s test timeout (5.3 s in CI; 0.5 s on a quiet machine).
- `packages/gateways`, `apply/browser/ashby-driver.test.ts` "waits for a slow post-verification
  receipt…": the relayed click answered `null` after 2.8 s, and the still-waiting driver then
  threw on the closed page (`page.waitForTimeout`).

## Causes found

- **Tailor.** `tailorToPages` rendered whole PDFs (font subsetting and serialization) only to
  count their pages: the full resume, then the one-line one, then the chosen one. `pageCounter`
  already runs the same `layout` with no drawing. On a loaded CI runner each render takes about
  a second, and the test calls the fitter twice.
- **Ashby.** Every pass of the file offered its checks under one fixed candidate name, so its
  sockets shared one directory in the temp folder. Four parallel passes reproduced the failure 6
  times in 20 (a `null` view or click from another pass's offer). The test also acted on the very
  first view, before the challenge's frame had loaded, unlike the relay test beside it.

## Behaviour

- `tailorToPages` counts pages with `pageCounter` and renders only the resume it returns. Its
  choice of lines is unchanged: the counter is the renderer's own layout.
- The Ashby test file names its candidate `synthetic-browser-test-<uuid>` once per load, and the
  slow-receipt test waits for the challenge frame's `load` and for a view (as the relay test
  does) before its one click.

## Acceptance criteria

- A new test shows the counter and the rendered PDF agree on each side of the fixture's page
  breaks (1, 2, 2, 3 pages at 20, 21, 45 and 46 lines).
- No assertion is removed or loosened, and no timeout is raised.
- Each of the two tests passes 20 times in a row locally under full CPU load.
- `/verify` passes in `packages/profile` and `packages/gateways`.

## Out of scope

- Driver code in `packages/gateways/src/apply/browser/` (Paul's fill-only session works there).
