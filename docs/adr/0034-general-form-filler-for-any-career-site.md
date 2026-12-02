# ADR-0034 — A general form filler: the model picks approved values, code checks every pick

**Status:** Accepted (Paul, 2026-12-02) · **Date:** 2026-12-02 · **Amends:** ADR-0003's "deterministic adapters" for
applying, only for hosts that no `prohibited` source names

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
- **The apply URL is untrusted too.** With a deterministic adapter the hosts are fixed ATS
  domains. Here the host comes from a posting, which may have come from a feed, an HN comment, a
  capture or a model reading page text.

This ADR widens ADR-0003's "submit through ATS forms with deterministic adapters": an
LLM-guided filler joins the deterministic adapters. It does so only for hosts that no `prohibited`
source names. LinkedIn, Indeed and Glassdoor are never filled.

## Decision
1. **A separate adapter kind.** The filler is `adapter: "generic"` in the package facts, in
   `packages/gateways/src/apply/generic/`. The package schema widens past `APPLY_ATS` (its `ats`
   and `postingId`) to allow a generic package. That changes the hashed contract. It uses the same `submitApplication` path: the Gate
   check, re-hashing, the claim, pacing and proof. Only the driver step differs.
2. **Reading a page.** A self-contained in-page reader, built like `collectPage`, lists every
   visible answerable control. A label holding an invisible formatting character (`\p{Cf}`),
   or lookalike letters, is read as having no label. A field with no label can only be `none`.
   Each control lists:
   - its kind (text, textarea, select, radio group, checkbox group, combobox, file);
   - whether it is required;
   - a label read from the control's own markup, in this order: its `<label>`, `aria-label`,
     `aria-labelledby`, then `placeholder`. Each label is cut to 200 characters.
   - its options and its `maxlength`;
   - a locator key: name, else id, else a position path inside the form. Locator keys must be
     unique within the form; a duplicate refuses.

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
   - Its output is a strict Zod schema: field keys and value keys from enums built from the
     input, integer indexes, and no free strings. Label text can't come back in the answer.
   - The menu never holds a vault secret, a verification code or anything outside the
     candidate's own approved records (ADR-0010). `contact.email` resolves to the application's
     tagged address (NS-248), as the producer does and the Gate accepts.
4. **Code checks every pick** (`checkFieldMap`, plain code):
   - The key must be on the menu.
   - **Code matches the label itself.** For `setting:*` and `answer:*` keys, code runs
     `matchQuestion` / `classifyQuestion` on the field's label. The pick stands only if code's
     match is that key's canonical question. The model may break a tie only among code's own
     candidates, as `confirmQuestion` does. It never overrides code.
   - A label that `isNegatedQuestion` or `isDisguisedLabel` flags is `none`. That catches a label
     like "Do you NOT have work authorization?", or one with a hidden "not".
   - A `contact.*` key goes only to a field whose kind fits it: email to an email or text field,
     phone to a tel or text field.
   - A choice's option index must be in range. The option matches only when its normalized label
     equals the value exactly. Normalized means NFKC, whitespace collapsed and case folded. A
     boolean's value is "Yes" or "No". A country or state may also equal one entry in a fixed
     alias table.
   - Containment never counts. "No, I am authorized to work in the United States" is not a match
     for "United States".
   - An option whose label has `\p{Cf}`, lookalike letters or a negation (`negationSkeleton`) is
     refused. More than one matching option stops.
   - A file field takes only `file:resume`, which is the approved tailored PDF from `stored_file`,
     by its SHA-256. It goes only to a field whose label code matches resume or CV. No other file
     is ever uploaded, so any other required file field stops.
   - A value longer than the field's `maxlength` stops (`needs_human`). It is never cut (ANS-003).
     After filling, the driver reads each value back. A mismatch is a `DriverError` before any
     click.
   - EEO and sensitive fields (APPLY-012) take only an explicit setting. Otherwise an optional one
     stays blank and a required one stops. Today the question canon
     (`packages/domain/src/question-canon.ts`) has no gender, race, veteran or disability
     question, and no setting holds one. Only salary and sponsorship exist. So those fields always
     fail closed. Open question: how code, never the model, recognizes a sensitive field. The
     likely answer is new canon entries with their own settings.
   - A required field with `none`, or with a pick code refuses, makes the package `needs_human`
     with `unmapped_required`. Paul answers it, or it becomes a handoff.
5. **The approval pins what is typed.** Before filing, the worker opens the page once to read it
   (`prepareGenericForm`). It types, uploads and presses nothing. That visit opens an untrusted
   page, so it runs where submissions run and behind the same settings:
   - the `apply-browser` pool, only while `WORKER_APPLY_BROWSER=on`;
   - a new `adapter:generic` kill switch;
   - a per-host breaker. The stored package then holds:
   - the page's field list hash;
   - the checked map;
   - the resolved values.

   `packageContentSha256` covers all three, so Paul approves exactly the values and where they go.
   The field list hash covers, per field in order: the locator key, kind, required flag, cleaned
   label, options and `maxlength`. It also covers the form's `action` host and its method.

   At submit the driver reads the page again. A different field list hash refuses with
   `form_changed`, before anything is typed. It reads the page again right before each Next or
   Submit click (NS-256's rule).

   The Queue shows the apply URL's host on its own line, and each label through `postingText`.
   It says that approving gives these values to that site.
6. **Multi-page forms.** The package holds an ordered list of pages. Only page 1 is known at
   approval. On each later page the driver reads the fields, and the same `form-map` route and
   `checkFieldMap` map them, with code's own label match.
   - **The value set is an explicit list in the hashed package.** The Queue shows it as "May also
     be used on later pages". Values on later pages come only from it.
   - APPLY-012 keys (EEO fields, sponsorship, salary) and `answer:*` keys are in it only when Paul
     ticks each one.
   - Each key fills at most one field per page, and at most one per application unless the list
     says otherwise. A choice field takes only an option equal to the value.
   - Code, not the model, finds the Next and Submit buttons. Each must be the page's one visible,
     non-CAPTCHA submit-type control, under NS-255's rules.
   - The page's own Next is pressed only when every required field on that page mapped.

   Anything else stops:
   - a field that needs a value outside the set;
   - more than 10 pages;
   - a page with no single next or submit button.

   A Next press that lands on a confirmation page is recorded as submitted under the same claim.
   The whole run has a time budget below both the activity timeout and the 15-minute claim lease.
   When it runs out, the driver closes and presses nothing more, so the stale sweep never closes a
   claim whose browser is still running.

   The stop is `needs_human`, and Paul finishes in his own browser (APPLY-006), since the session
   isn't kept. The final submit is pressed once, under the same claim. The proof stores every
   page's field list hash and the values typed (APPLY-008). It also records which key went
   to which locator on each page.
7. **Hosts.** The driver stays on the apply URL's exact host.
   - It refuses an apply URL whose host is any of these:
     - an IP literal, `localhost`, `*.localhost` or a single label;
     - `prohibited` in `packages/sources` `terms.ts`;
     - a host that resolves to a non-public address, by `safeFetch`'s rule. That check runs
       before `goto`, and again on every main-frame navigation in the route handler.
   - The apply URL and its host are in the hashed package.
   - An extra host is allowed only as an exact name derived from the apply URL by a fixed
     per-platform rule. For example, Workday's is the same tenant's
     `<tenant>.wd<N>.myworkdayjobs.com`, never a `*.myworkdayjobs.com` wildcard, since any other
     tenant is a different party.
   - Every other rule of ADR-0028 applies unchanged: main-frame navigation off the hosts is
     aborted, popups are closed, and nothing happens after `close()`.
   - Every request the page makes goes through `page.route`: subresources, fetch and XHR, and
     iframes, not only the main frame. One aimed at a loopback, private or link-local address, or
     at `localhost`, is aborted. Arbitrary hosts run their own script in a Chromium on the same
     machine as the API, Temporal, Postgres and Grafana.
   - Chromium resolves DNS itself, so a check made in Node can be beaten by DNS rebinding.
     Open question: whether to pin the browser's resolution, for example through a resolver rule
     or a proxy that checks the address it connects to. Until that is decided, the rebinding risk
     is recorded here as accepted.
   - A `method="get"` form is never submitted natively. From the click on, any main-frame
     navigation carrying a query string is aborted, since that would put Paul's answers in the URL.
   - Requisition dedupe and pacing need a key without an adapter:
     - the requisition is the job id plus the normalized apply URL (host and path);
     - pacing is one at a time per apply host;
     - APPLY-007's caps apply unchanged.
8. **Challenges and accounts.** Every challenge from `challengeOf` is a handoff (ADR-0003). An
   account wall stays a handoff until account creation exists (ADR-0010, NS-124); this ADR adds no
   sign-in.
9. **Autonomy.** `adapter: "generic"` keeps APPLY-003's floor: `evaluatePolicies` fails the
   `adapter` condition, so a generic form never submits by itself. Paul approves each one. Changing
   that floor needs its own ADR.
   - Today `requestPackageApproval` (`packages/db`, `package-approval.ts`) sets
     `adapter: "known"` for every package. Before any generic package can be filed, it must
     instead derive `adapter` from the stored package's ATS through a fixed list of deterministic
     adapters. Any other value, `generic` included, reads as `generic`, so it fails closed.
   - `formSeenBefore` is always false for a generic package.
   - A test files a generic package under a policy that would approve a known one, and asserts it
     waits for Paul.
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
- − Everything typed is readable by the site's own script, which can send it anywhere through
  its own requests. Approving a generic package therefore means approving giving these values to
  this site, and the Queue says so.
- − Workday-style sites mostly need an account, so until ADR-0010's account creation exists most
  of them end in an `account` handoff.
- Open question: which per-platform extra hosts are needed (Workday's, iCIMS's). Each one is added
  with a recorded page.
