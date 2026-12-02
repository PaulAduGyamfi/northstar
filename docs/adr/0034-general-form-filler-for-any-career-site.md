# ADR-0034 — A general form filler: the model picks approved values, code checks every pick

**Status:** Proposed · **Date:** 2026-12-02

## Context
Paul wants Northstar to apply on any career site, hands-free for strong matches (#560, parent
#493). APPLY-003 asks for a generic adapter: "for unknown forms, an LLM-guided browser agent
proposes a field map; first-time forms always require approval."

Today only deterministic adapters exist (Greenhouse, Lever, Ashby, SmartRecruiters; ADR-0028).
Each one fills by field names written by hand. Workday, iCIMS, Taleo and company-built pages have
no adapter, and their field names differ per employer.

Several things force the design:
- **The page is untrusted text** (NFR-SEC-004). Its labels can say anything, including
  instructions. A model that reads them may hold no tools and may never choose what gets typed
  beyond what Paul approved (ADR-0002).
- **The Gate pins content.** An approval names one content hash (`packageContentSha256`). The
  Apply Gateway re-hashes before it acts and refuses on `ContentChanged`. A filler that decides
  values after approval would type something Paul never saw.
- **No evasion** (ADR-0003). CAPTCHAs, sign-ins, one-time codes and account walls are Paul's.
- **Multi-page forms** (Workday, iCIMS) show page 2 only after page 1 is filled. A read-only visit
  before approval can see page 1 and nothing else.
- **No new dependency.** The browser is ADR-0028's `playwright-core@1.63.0`, and the model goes
  through `packages/llm`.

## Decision
1. **A separate adapter kind.** The filler is `adapter: "generic"` in the package facts, in
   `packages/gateways/src/apply/generic/`. It uses the same `submitApplication` path: the Gate
   check, re-hashing, the claim, pacing and proof. Only the driver step differs.
2. **Reading a page.** A self-contained in-page reader, built like `collectPage`, lists every
   visible answerable control:
   - its kind (text, textarea, select, radio group, checkbox group, combobox, file);
   - whether it is required;
   - a label read from the control's own markup, in this order: its `<label>`, `aria-label`,
     `aria-labelledby`, then `placeholder`. Each label is cut to 200 characters.
   - its options;
   - a locator key: name, else id, else a position path inside the form.

   The answer is checked in Node like `checkCollected`: exact shape, limits, strings only. The
   reader also reports the page's challenge signals, so `challengeOf` still decides challenges.
3. **The model maps; it never writes a value.** A new route, `form-map`, behind the
   `agent:form-map` switch, the `anthropic` breaker and the spend cap, is off by default.
   - Its input is the field list inside `untrustedBlock`, plus a fixed menu of value keys:
     - `contact.firstName`, `contact.lastName`, `contact.email`, `contact.phone`;
     - `setting:<field>[:<qualifier>]`, one per stored factual setting;
     - `answer:<question code>`, one per banked answer the package already holds;
     - `file:resume`.
   - It answers, per field, one key, or `none`, plus for a choice field the index of an option.
   - It holds no tools. It never sees a value: only a key's plain description, such as "your work
     authorization for the United States". So a page that injects text can at most mis-pick
     among values Paul approved, and code checks that pick.
4. **Code checks every pick** (`checkFieldMap`, plain code):
   - The key must be on the menu.
   - A choice's option index must be in range. Its label must also match the setting's value under
     fixed rules: Yes/No for booleans, equal text, or a whole-word country or state name.
   - A file field takes only `file:resume`, which is the approved tailored PDF from `stored_file`,
     by its SHA-256. No other file is ever uploaded.
   - EEO and sensitive fields (APPLY-012) take only an explicit setting. Otherwise an optional one
     stays blank and a required one stops.
   - A required field with `none`, or with a pick code refuses, makes the package `needs_human`
     with `unmapped_required`. Paul answers it, or it becomes a handoff.
5. **The approval pins what is typed.** Before filing, the worker opens the page once to read it
   (`prepareGenericForm`). It types, uploads and presses nothing. The stored package then holds:
   - the page's field list hash;
   - the checked map;
   - the resolved values.

   `packageContentSha256` covers all three, so Paul approves exactly the values and where they go.
   At submit the driver reads the page again. A different field list hash refuses with
   `form_changed`, before anything is typed.
6. **Multi-page forms.** The package holds an ordered list of pages. Only page 1 is known at
   approval. On each later page the driver reads the fields, and the same `form-map` route and
   `checkFieldMap` map them. Values may come only from the package's approved **value set**: the
   keys and resolved values Paul approved. The page's own "Next" or "Continue" is pressed only when
   every required field on that page mapped. Anything else stops:
   - a field that needs a value outside the set;
   - more than 10 pages;
   - a page with no single next or submit button.

   The stop is `needs_human`, and Paul finishes in his own browser (APPLY-006), since the session
   isn't kept. The final submit is pressed once, under the same claim. The proof stores every
   page's field list hash and the values typed (APPLY-008).
7. **Hosts.** The driver stays on the apply URL's exact host. It also allows another host only
   when a fixed per-platform list names it (for example `*.myworkdayjobs.com` for a Workday
   tenant). Every other rule of ADR-0028 applies unchanged: main-frame navigation off the hosts is
   aborted, popups are closed, and nothing happens after `close()`.
8. **Challenges and accounts.** Every challenge from `challengeOf` is a handoff (ADR-0003). An
   account wall stays a handoff until account creation exists (ADR-0010, NS-124); this ADR adds no
   sign-in.
9. **Autonomy.** `adapter: "generic"` keeps APPLY-003's floor: `evaluatePolicies` fails the
   `adapter` condition, so a generic form never submits by itself. Paul approves each one. Changing
   that floor needs its own ADR.
10. **Observability.** Spans `apply.generic_read` and `apply.generic_map` hold counts only:
    fields, mapped, refused, pages. They also hold reason codes. Never a label or a value. The
    model call records its usual `llm.call` span.
11. **Evals.** `evals/form-map/` holds synthetic forms for Workday-like, iCIMS-like and custom
    pages. It includes labels that try to inject instructions and labels that need `none`. Each
    case is graded by `checkFieldMap` and by the expected key per field. Fixtures stay
    hand-written until Paul records real ones (ADR-0016 item 8).

## Alternatives considered
- **The model writes values:** it could answer any question, but every value would be model text
  that no approval covers and no provenance check backs. Rejected: it breaks ADR-0002 and ADR-0004.
- **A hand-written adapter per platform (Workday, iCIMS, Taleo):** deterministic, but field names
  differ per employer and change without notice, so each platform needs recordings and upkeep.
  These remain possible later as `known` adapters that this filler doesn't replace.
- **Pausing a live browser across approval for multi-page forms:** it would show Paul every page
  before he approves, but it holds a session open for hours and dies with the worker. Rejected
  for the approved value set plus handoff.
- **Computer-use style screen control:** the model would click by coordinates. It is far harder to
  check in code and to limit to approved values. Rejected.

## Consequences
- + Any site with a plain form can be filled after one approval. The model never types its own
  words and never sees Paul's values.
- + A page that injects instructions can only mis-pick among approved values, and code checks
  each pick against the field.
- − Every generic application waits for Paul (APPLY-003). "Hands-free" stays limited to `known`
  adapters on forms seen before.
- − Later pages of a multi-page form are mapped after approval. They can use only approved values,
  but the exact field each value lands in isn't shown to Paul in advance. This is the one place an
  approval covers a value set rather than a field-by-field map.
- − A new model route costs money per application and needs an eval set and recordings.
- − Workday-style sites mostly need an account, so until ADR-0010's account creation exists most
  of them end in an `account` handoff.
- Open question: which per-platform extra hosts are needed (Workday's, iCIMS's). Each one is added
  with a recorded page.
