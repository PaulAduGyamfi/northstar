# NS-162 (#113), item 2 slice 3a: Paul ticks sensitive later-page values (storage and API)

Status: approved (autonomous lane, ADR-0016; Paul's issue #113; the orchestrator: "go ahead with
slice 3", 2026-12-10, with Paul's blanket OK)
Requirements: APPLY-008, APPLY-012
Rules that apply: ADR-0034 item 6, ADR-0002, `.claude/rules/gateways.md`, `.claude/rules/db.md`

## Why
Slice 2 (#880) lists only Paul's plain settings for later pages. The Gate refuses everything else
until Paul ticks it (`laterValueNeedsTick`): APPLY-012 fields (work authorization, sponsorship,
salary), keyed settings and NS-397's eligibility questions. ADR-0034 item 6 says those keys are in
the list "only when Paul ticks each one". This slice builds the tick: storage, the Gate's rule and
the API. The To approve checkboxes are slice 3b.

## Behavior
- **Ticking is an edit of the waiting request** (`tickGenericLaterValues`, `packages/db`,
  `generic-package-tick.ts`).
  - It adds the ticked values to a waiting generic package's list, each once (`maxUses` 1).
  - It derives the edited package again with `deriveGenericPackage(…, { ticked: true })`: every
    value is resolved from storage now, every one counts as `new`, and the account part is
    checked again.
  - In one transaction, through `editRequest`, the old request is withdrawn by Paul and the new
    one is filed under the same subject. The edited package is stored behind the new request
    (`storeGenericPackage`).
  - A repeat answers the same new request. Only values that need a tick come this way: a plain
    one, a second use, or a key already listed or ticked twice is refused by its place.
- **Only Paul's edit lists a key that needs a tick.** The producer's filing
  (`requestGenericPackageApproval`) still refuses one. The `ticked` option is set only by the edit
  path.
- **What may be ticked** (`tickableLaterValues`, `packages/pipeline`, `later-page.ts`) comes from
  Paul's stored settings that need a tick, and only those page 1 didn't use and the list doesn't
  hold.
  - Each value is rendered as code's own reading renders the field's canonical question, with a
    keyed setting's qualifier in its slot. So a later page's mapper produces that same text.
  - Each comes with that question in words.
  - Banked answers come with a later slice.
- **The API** (session only, `apps/api/src/approvals.ts`, ports in `approval-ports.ts`):
  - `GET /approvals/generic-package/tickable?requestId=` answers each tickable value's id
    (`valueKeyId`), question and Paul's own value; 404 with no generic package.
  - `POST /approvals/tick-later` takes `{ requestId, ids }` (1–20). The server matches each id
    against what may be ticked now (`pickTicked`): a value never comes from the browser, and an id
    no longer offered refuses the tick. It then calls `tickGenericLaterValues` and answers the new
    request's id. Errors are the package edit's codes.

## Acceptance criteria
- [x] Ticking a stored sponsorship setting files an edit: the old request is withdrawn, and the new one waits with the value listed.
- [x] A repeat answers the same new request.
- [x] A value that needs no tick, a second use, or a key already listed is refused by its place.
- [x] A ticked value Paul's stored setting doesn't give is refused by the Gate.
- [x] Another candidate's or an unknown request finds nothing.
- [x] `tickableLaterValues` offers each stored setting that needs a tick with its question, never a plain one or a key already used or listed; a ticked value maps exactly on a later page.
- [x] The API lists, ticks (matched again on the server) and refuses without a session.

## Slice 3b: the To approve checkboxes
- `readGenericTickContext` also says whether the request still waits (the Gate's own queue rule,
  `listPendingApprovals`); the tickable GET answers an empty list when it doesn't, so a decided or
  edited request offers nothing to tick.
- To approve's "Show the answers" on a general filler package lists the tickable answers as
  checkboxes (`LaterTicks`): the question, then "Your answer: …". "Add the ticked answers" sends
  the ticked ids only; a saved tick follows the new request, like a package edit. Nothing shows
  when there is nothing to tick or the list can't be read.
- [x] The tick context says the request waits until Paul's tick withdraws it.
- [x] The web words: each answer's label, the ids-only body, the list's shape and each result.

## Slice 3c: ticking banked answers
- `tickableLaterAnswers` (`packages/pipeline`) offers the newest approved banked answer per
  narrative question that page 1 didn't use and the list doesn't hold: the value is what a later
  page's mapper gives a field with no length limit (`adaptAnswer` with no limit: the long version
  when there is one, `{company}` only with a plain short name), and the question is the canon's
  wording with the company named only when `isSafeCompany` accepts it.
- `tickGenericLaterValues` takes an `answer` key as it takes a setting; the Gate re-resolves it from
  the bank (`resolves`), so only the exact banked text is filed. A contact or file key is still
  refused.
- The API lists settings first, then banked answers; the page shows each in full ("Your answer:").
- A later field shorter than the long text takes nothing (the mapper never swaps in the short
  version): a required one stops the run for Paul.
- [x] The pipeline offers each banked answer in full with its question, and leaves out one page 1
  used, one listed, and one it can't fill for the company.
- [x] A ticked banked answer is filed, exactly its text; another text is refused by its place.
- [x] The API lists a banked answer after the settings.

## Follow-up: a tick names the text Paul saw
- The tickable list gives each value's SHA-256 (`textSha256`), and `POST /approvals/tick-later`
  takes `ticks: [{ id, sha }]` in place of `ids`. `pickTicked` refuses a tick whose id is no longer
  offered or whose text's SHA-256 isn't the one shown (`ticks.<n>`, `400 invalid_body`, which the
  page words as "Your saved answers changed…"). No migration.
- [x] A tick whose text changed since the page showed it is refused by its place.
- [x] The API refuses a tick with no proper SHA-256 before reaching the Gate.
- [x] The page sends each ticked value's id and SHA-256, never the text.

## Out of scope
- Confirmation recognition (#76).
