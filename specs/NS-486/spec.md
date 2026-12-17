# NS-486: Remove the last source hints from addresses, links and the extension

Issue #1229, parent #1224 (NS-484). Rules that apply: ADR-0063, ADR-0077, NS-292 (plain words),
NS-328 (readability).

## Why

NS-484 removed every source named in visible text. Three hints were kept because each needed more
than a wording change. This spec, the PR and the commits name no provider: the repo is public.

## Behavior

1. **Jobs filter address.** The filter for jobs from alert emails uses the neutral value
   `source=alerts` in the page address, its filter links and the request to the API. An old
   address that carries the previous internal value still opens the same filter and is rewritten
   to `alerts` in every link the page builds. The API accepts both values; its internal code and
   the stored data are unchanged.
2. **Posting links on the alert sender's site.** Decision (made without Paul under ADR-0016, an
   unclear spec): these links stay as they are. The user opens the posting on purpose, because
   saving it with the extension is how its details arrive; the link text names nothing. A
   neutral in-app step before the link would hide nothing (the browser shows the address once
   the posting opens) and would add a redirect Northstar has no reason to own.
3. **Extension list-page refusal.** The line says the jobs are on sites Northstar doesn't read,
   names no example site, and keeps the advice to open each posting and save it there.

## Tests

- `apps/web/src/no-sources.test.ts`:
  - every link the jobs filter builds (each option, and an old address) names no source;
  - the extension's popup text joins the screens where the provider's bare name fails;
  - posting links a user opens on purpose are not checked, by design (item 2).
- `apps/web/src/jobs.test.ts` (or the closest existing test): an old address maps to `alerts`.
- `apps/api` jobs test: `source=alerts` filters the same rows as the old value.
- `apps/extension/src/cards.test.ts`: the refusal line pinned to its new words.

## Acceptance

- [ ] The three items above, with the tests listed.
- [ ] `apps/web`, `apps/api` and `apps/extension` lint, typecheck and tests pass.
