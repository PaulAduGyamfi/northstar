# NS-316: Apply on any career site

Status: in progress (slice 1 in #563; slice 2 in #579 and #584; slice 3 in #597; slice 4: the generic package's shape)
Requirements: APPLY-001, APPLY-002, APPLY-003, APPLY-004, APPLY-006, APPLY-008, APPLY-012;
issue #560, parent #493
Rules that apply: ADR-0002 (Gate and gateways), ADR-0003 (no evasion, handoffs), ADR-0028 (the
form driver), ADR-0034 (Proposed: the general form filler), ADR-0042 (Proposed: the checking
proxy, amending ADR-0034 item 7), `.claude/rules/` for gateways

## Why
Paul: Northstar must actually apply, on any career site, hands-free for strong matches. Today,
in practice, nothing submits:
- The worker's job pipeline is off by default.
- Only Greenhouse questions are read.
- The browser driver refuses Greenhouse's current board. Its fields carry ids and no names, and
  its dropdowns are react-select comboboxes.
- Ashby's page has no form element.
- SmartRecruiters answers headless Chromium with a bot check.
- Lever's only submit is tied to an hCaptcha, which stays a handoff (ADR-0003).

## Behavior
### Slice 1: spec and ADR-0034 (Proposed)
ADR-0034 decides how a general form filler may work on any site:
- The model only picks which approved value goes in which field. It never writes a value.
- Code checks every pick.
- A required field Northstar has no approved value for stops for Paul.
- The approval pins what is typed.
- Challenges stay handoffs.

Nothing in the ADR is built until Paul accepts it.

### Slice 2: Greenhouse's current board, no ADR needed
The Playwright driver fills a field by its id when the field has no name. That is how Greenhouse's
current board writes its fields (`first_name`, `question_<id>`). The gateway's field names stay
the same, and each field is found by name or by id, never both, so the target can't be ambiguous.

It fills a react-select combobox:
1. It focuses the input and types the approved option's label.
2. It clicks the one option in that combobox's own list whose text is exactly that label.
3. It checks the combobox now shows that label.

No exact match, or more than one, is a `DriverError`, so the gateway hands off and nothing is
pressed.

These rules hold for every combobox:
- The approved label must be one of the stored form's choices for that question. The producer
  checks this (`pickChoice`, `not_a_choice` in `packages/pipeline`). The Gate doesn't. The driver
  adds its own check: it clicks only an option the live page shows with exactly that text.
- The option list is the one element the combobox's `aria-controls` names. It may sit outside the
  form, but it must have `role="listbox"`.
- Exactly one `role="option"` in it must have text equal to the label. A "Create …" option or
  leftover typed text is no match.
- A combobox given several values (multi-select) is refused.
- After the click, the driver checks that the combobox shows the label. It checks again in the
  re-read just before submit (NS-256), since a script can reset it.

An id is used only when it is that control's alone in the form. Two controls with the same id, or
an id equal to another control's name, refuses the form (`ambiguous_ids`). A radio or checkbox is
never found by id. A field found by id is located inside its form with an escaped `[id="…"]`
selector, and must match exactly one element. Uploads find their field the same way.

react-select puts a required stand-in input after a required combobox. It is recognized as that
combobox's stand-in, not as an unknown unnamed field, only when it meets all of these:
- it has no name, id or type;
- it is marked `tabindex="-1"` or `aria-hidden="true"`, as react-select's `RequiredInput` is;
- it follows a required combobox, with only `type="button"` buttons between them (react-select's
  own clear and indicator buttons);
- it is the only stand-in for that combobox.

The first recording (2026-11-27) kept only tag, type, name, id, role and the required flag, so that
form, exactly as recorded, is still refused as `unnamed_fields`.

Paul approved one more recording on 2026-12-02: one public posting he chose, GETs to
job-boards.greenhouse.io only. It kept both marks, and showed react-select's `type="button"` between
each required dropdown and its stand-in. That recording (`greenhouseBoard2026`, synthetic ids, no
labels or company) opens as a form. The page's script hosts were refused, so no dropdown list was
opened. The option list's markup is still react-select's documented one, not a recorded one.

A `method="get"` form is never submitted natively, since that would put Paul's answers in the URL.
From the click on, the route handler aborts any main-frame navigation that carries a query string.
Greenhouse's own script sends the form instead.

Known risk: if Greenhouse's own confirmation URL carries a query string, that redirect is aborted
too. The run then finds no confirmation and becomes a handoff, which fails small. It needs one
check against a real confirmation URL.

A submit button with its own `formmethod`, `formaction`, `formtarget` or `formenctype` would change
how the form is sent, so the form is refused (`submit_overrides`).

The option the driver clicks must be a plain `div`, `li` or `span` with no `form` attribute, and
not inside a button, link, label, `summary` or form control. A click there could submit or leave
the page before the driver's own checks. Such an option is a `DriverError`, and nothing is clicked.

The list's id must belong to exactly one element in the whole page.

The recorded form may still be refused by an NS-255 submit rule. That is a handoff, not a reason to
loosen the rule. Every other unnamed answerable field is
still refused (`unnamed_fields`). Every refusal from NS-255 stays: a hidden submit, a CAPTCHA
submit, several submits and no submit.

All of this runs behind the existing switches (`auto_apply`, `adapter:greenhouse`, the
`ats:greenhouse` breaker, `WORKER_APPLY_BROWSER`).

### Slice 1 also: the report
How "submit by itself for strong matches" works with the stored approval policies
(`setApprovalPolicies`), and what's missing. Written to `specs/NS-316/auto-policy.md`.

### Slice 3: the Gate derives `adapter` from the package's ATS (ADR-0034 item 9)
ADR-0034 is accepted (#577). Before any generic package can exist, the Gate stops assuming every
package has a deterministic adapter:
- `adapterKindOf(ats)` (`packages/domain`, `apply-package.ts`) reads an ATS on
  `DETERMINISTIC_ADAPTER_ATS` as `known` and anything else as `generic`: an unknown ATS, the
  general filler's packages, and names like `__proto__` or `Greenhouse` that aren't on the list
  exactly.
- `DETERMINISTIC_ADAPTER_ATS` is its own literal, not `APPLY_ATS`, so widening the package schema
  for a new ATS never makes it `known` by accident. A test pins it to the four names, and a parity
  test in `packages/gateways` checks it equals the ATSs the gateway has an adapter for
  (`ADAPTER_ATS`).
- `derivePackage` (`packages/db`, `package-approval.ts`) sets `adapter: adapterKindOf(pkg.ats)` in
  place of the fixed `"known"`, and so does the producer's `assemblePackage` (`packages/pipeline`),
  whose facts the Gate never takes. `evaluatePolicies` already fails `generic` on `adapter`, so a
  generic package never goes by policy.

Today every stored package's ATS is on `APPLY_ATS`, so nothing changes at run time. ADR-0034 item
9's test, filing a generic package under a policy that would approve a known one, comes with the
slice that widens the package schema.

### Slice 4: the generic package's shape (ADR-0034 items 1–6)
Plain data in `packages/domain` (`generic-package.ts`), with no caller yet:
- `GenericApplicationPackage`: `ats` is the literal `generic` (so a deterministic adapter's name
  can't ride along), an https apply URL, Paul's contact, the tailored resume by its SHA-256, the
  first page **in full** with its map, and the later-page values he allows. The page is in the
  package, so the approval's hash covers every label and option the Queue shows.
- `GenericFormPage` and `fieldListSha256`: per field in page order its locator (printable ASCII),
  kind, required flag, label (at most 200 characters; refused with a hidden character, so the
  reader gives null), options (at most 100, same rule) and max length, plus the form's action host
  (a lowercase host name) and method. The page is parsed before it is hashed.
- A value key is structured, never an encoded string: `contact` (a field name), `setting` (a
  `FACTUAL_FIELDS` name and the stored qualifier exactly as `parseQualifier` keeps it, or null),
  `answer` (a `CANONICAL_QUESTIONS` id) or `file` (`resume`). No free text.
- `mapProblems(page, map)`, the one place the map-to-page rule lives (the Gate, the Queue and the
  driver will all call it): every mapped locator is on the page and mapped once; a choice field's
  value is exactly `options[optionIndex]`; a free-text field has no index; the resume goes only to
  a file field and a file field takes only the resume; no value is longer than its field allows
  (never cut, ANS-003). `parseGenericPackage` refuses a package with any problem.
- A value refuses invisible formatting and control characters, keeping line breaks and tabs.
- A later-page value names its `maxUses` (1–10): how many fields in the application it may fill,
  1 unless Paul's list says otherwise. Each key appears once.
- `genericPackageSha256` hashes the parsed package with the same `canonicalJson` as
  `packageSha256` (moved to `canonical-json.ts`, unchanged).

**How it meets ADR-0034 item 1.** The item says the package schema widens past `APPLY_ATS` and the
generic package uses the same `submitApplication` path. Here the generic shape is its own schema,
discriminated by `ats`. The slice that wires the Apply Gateway joins the two as one union parsed by
`ats`, so `submitApplication` takes either. Until then the deterministic path (the Gate's checks,
the gateway, handoffs, push payloads, the extension) is untouched.

### Slice 5: filing a generic package with the Gate (ADR-0034 items 5 and 9)
`requestGenericPackageApproval` (`packages/db`, `generic-package-approval.ts`) is the Gate's entry
point for a generic package, built like `requestPackageApproval`; no caller yet:
- It parses the package (so `mapProblems` runs on the page in the package) and reads the
  application's inputs with `readPackageInputs` (the candidate's own application only).
- The apply URL must be https on the host of one of the job's own stored sources: a package can't
  send Paul's details to a site the job never named. Every source on that host must have no ATS: a
  host an ATS source is on belongs to the deterministic path, and on a shared board host
  (`boards.greenhouse.io`) a URL may name another company's board. The URL may carry no port or
  credentials. That host must be a dotted name, never an IP
  literal, `localhost`, a `.localhost` name or a single label, and the first page's form must post
  to that same host (`actionHost`). The prohibited-site list and the address check stay the
  driver's (ADR-0034 item 7): `packages/db` can't depend on `packages/sources`. The contact must be Paul's stored details
  (the email may carry this application's own tag, NS-248), and the resume the newest tailored PDF.
- Every value, on the first page and in the later-page list, is resolved again from storage and
  must be exactly the package's: a `contact` key gives the checked contact's field (a phone only
  when one is stored); a `setting` key gives the stored setting for that field and qualifier
  (qualifier case aside; a keyed field needs one and an unkeyed one takes none), compared with the
  value case and spacing aside (`yes` is the option `Yes`, `onsite` never fits `On-site`); an
  `answer` key gives the newest banked answer to that canonical question, long or short, with only
  `{company}` filled by an `isSafeCompany` name; a `file` key gives the resume's own file name.
  A `setting` or `answer` key on the first page also needs its field to have a label with no "not"
  and nothing that could hide one (`isNegatedQuestion`, `isDisguisedLabel`): the sponsorship
  setting on "Do you NOT need sponsorship?" would answer the opposite. Which question a label asks
  stays the producer's `checkFieldMap`; every value is `new`, so Paul reads each one.
  A refusal names the value by its position (`package.firstPage.fields.2`,
  `package.laterPageValues.0`), never a locator, label or value.
- Facts: the stored fit, `adapter` through `adapterKindOf` (so `generic`), `formSeenBefore` false,
  and every value `new` with its word count (0 for a choice or a file). So no policy ever approves
  one (item 9).
- It files kind `application_package`, subject `application_package:<packageId>`, through
  `requestApprovalWithFacts` with the package's application, and stores the package in the same
  transaction in its own append-only table, `generic_application_package` (migrations 0125–0126;
  the same foreign key to
  the request's id, candidate, kind and hash as `application_package`; a CHECK that its `ats` is
  `generic`). A replay stores nothing.

**Why its own table.** The deterministic package's readers (`readPackageAnswers`, `editPackage`,
`readPackageResume`, `readHandoffPackage`, `readDecisionPackage`, `readPipelineWork`,
`readPackageSignals`) all parse `application_package` rows as `ApplicationPackage`. A generic row
there would make the Queue answer 500, the resume preview a misleading 503, and the starter and
relay start submission runs that can only fail. In its own table, a generic request has no stored
package to them: the Queue's answers and resume views answer 404, editing refuses it, and no
submission run starts. Nothing files one until the Queue's own view of it exists.

One reader does look across both tables: the Gate's `applicationDeclinedBefore` (NS-293). A round
Paul rejected, undid or withdrew on either path keeps every later round of that application, on
either path, waiting for him.

**Before anything files a generic package** (the security review's list, for the slices that add
a caller):
- the Queue refuses to approve an `application_package` request with neither stored row
  (`missing_package`), and approves a generic one only alone, after its own view;
- `withdrawClosedApplications` closes a generic round too (its producer writes the same
  `package_ready` move key, or the reader looks in both tables);
- `readPipelineWork`, `requeueTurnedDown` and `canPrepareAgain` read the newest round across both
  tables;
- the gateway names the uploaded file itself (`<first>-<last>-resume.pdf`), never from the
  package's `resume.fileName`. Each reader learns the generic shape in the slice that needs it (the Queue's view, the
gateway).

### Slice 6: the Apply Gateway takes a generic package (ADR-0034 items 5, 7 and 9)
`submitApplication` (`packages/gateways`) takes either package, told apart by `ats`. The
deterministic path is unchanged. A generic package goes through `submitGeneric`, in this order,
which mirrors the deterministic one:
- It parses the package (`parseGenericPackage`, so `mapProblems` runs again). The apply URL must be
  https on a public, dotted host with no port or credentials (`genericHost`, `packages/domain`), and
  the first page's form must post to that same host; otherwise `HostNotAllowed`.
- The Gate, at the moment it acts: `verifyApproval` for `application_package:<packageId>` and
  `genericPackageSha256`. `ContentChanged` withdraws the approval and throws, as for a deterministic
  package (NS-211); any other refusal throws `NotApprovedError`.
- The resume is the stored file its SHA-256 names, re-hashed (`FileChanged`); the uploaded name is
  `<first>-<last>-resume.pdf` from the package's contact, never the package's `resume.fileName`.
- A closed posting is `PostingClosed`, nothing claimed.
- The `auto_apply` and `adapter:generic` switches, then the breaker `ats:generic:<hash>` (the first 16 hex of the host's SHA-256: a punycode host's `--` breaks the name rule, and the site's name stays out of the table) (one per
  apply host); held back is `HeldBack`, nothing claimed.
- The claim: `claimSubmission` with `ats: "generic"` and the apply URL's host and path
  (`genericRequisitionTarget`). Inside the claim's transaction the database reads the
  application's job and makes the requisition `generic:<jobId>:<host><path>` (APPLY-009), so the
  same job's same form is never sent twice while two jobs sharing one `/apply` page stay apart.
  Pacing is the existing per-ATS rule, so one generic submission at a time across every host
  (stricter than item 7's per-host rule; safe). Migration: `apply_submission.ats` takes `generic`.
- The browser, through a `GenericFormDriver` port bound to the apply host alone (`openGenericDriver`,
  optional: unbound, a generic package is `HeldBack` by `adapter:generic`, nothing claimed). It
  opens the apply URL; a challenge is that challenge's handoff. The form it reads must be on the
  apply host and hash to the approved first page's `fieldListSha256`, or `form_changed` before
  anything is typed (item 5). It fills exactly the approved map (a choice by its option index, the
  resume by its field's locator) and presses submit once.
- After submit, a challenge is its handoff. This slice recognizes no confirmation page: any other
  page, another form (a later page) included, is `no_confirmation`, and Paul checks it and finishes
  by hand. Recognizing a confirmation and filling later pages (item 6) come with the real driver,
  from recorded pages. A browser error or timeout is `driver_error`, as for deterministic packages.

Nothing calls it with a generic package yet: the worker's submission activity reads only
`application_package` (`readDecisionPackage`), and the real in-page reader is a later slice.

For the slice that wires a caller: Status words an open `ats:generic:<hash>` breaker as a job
site's application pages (`partName` already names an unknown site plainly); the worker's
`NOT_APPROVED_REASONS` gains `PolicyNotAllowed` (the gateway refuses a policy's approval of a
generic package); and a generic handoff's "Pre-fill" reads nothing (`readHandoffPackage` answers
`NoPackage`), so that card should not offer it. (The last two are done in the safety slice below.)

### Safety slice: the readers that must not miss a generic package
Done before anything files one, from the lists above. No migration.
- The Queue: `POST /approvals/decide` never approves an `application_package` request with no
  stored deterministic package (`missing_package`, through `missingPackages`, `packages/db`). A
  generic request has none, so it can only be turned down until its own view exists. The page
  says "N applications can't be shown here yet, so they weren't approved."
- Posting closure: `withdrawClosedApplications` also closes the open request of each
  `generic_application_package` row whose application it withdrew. The row names its
  application, so no `package_ready` key is needed.
- The starter's open rounds (`readPipelineWork`) take the newest stored package across both
  tables, and skip the application when it is generic. An older deterministic round behind it is
  never started. `requeueTurnedDown` and `canPrepareAgain` read the newest across both tables too.
- The worker's `NOT_APPROVED_REASONS` has `PolicyNotAllowed`.
- "Needs your hands" offers no Pre-fill on a job site the general filler opened (`prefill: false`).

Still for the slice that wires a caller:
- `readPipelineState` finds a round's package only in `application_package`. A generic producer
  must give its rounds' hash there too, or a crashed generic round reads as unfiled.
- The Queue's generic view, approved only alone.
- Status words for the `ats:generic:<hash>` breaker.

### Slice 7: the real generic driver (ADR-0034 items 2, 5 and 7)
Three PRs, each its own reviewable step. Nothing calls the driver until 7c, and 7c binds it only
in the `apply-browser` pool, behind the same settings as every submission.

**7a: reading a page.** `collectGenericPage` (`src/apply/browser/generic-collect.ts`), a
self-contained in-page function like `collectPage`, written against the stand-in DOM, reads the
page's largest form. Per visible answerable control:
- its kind (text, email, tel, textarea, select, radio group, checkbox group, file);
- whether it is required;
- its label, in this order: its `<label>`, `aria-label`, `aria-labelledby`, then `placeholder`;
- its options (a select's option labels, a group's labels) and its `maxlength`;
- its locator: the name, else the id, else a position path inside the form.

It also reads the form's `action` host and method, and the page's challenge signals.
`checkGenericCollected` (plain code, Node) holds the answer to an exact shape and limits. It
refuses duplicate locators (`duplicate_locator`). It turns the form into a `GenericFormPage`
(`packages/domain`), and that page must parse. A label `isDisguisedLabel` flags, or one with
`\p{Cf}`, is read as no label (`null`). Labels are cut to 200 characters. A relative action is
resolved against the page URL, and an action that isn't https refuses the form
(`insecure_action`). An option the filler can't show refuses the whole form
(`unreadable_option`), since options are picked by place. A radio or checkbox with no name, a
multi-select, or an input of a kind it doesn't type into refuses it too (`unreachable_field`).
Comboboxes, submit buttons and challenge signals stay `collectPage`'s, read from the same form, so
`formProblem` and `challengeOf` decide them for both drivers (the driver, 7b, asks both).

After review, 7a also:
- reads a label longer than 200 characters as none, never a cut one;
- refuses a form with an option that is too long, alike another, or has lookalike letters;
- refuses a form whose radios or checkboxes are hidden, or that mixes a radio and a checkbox
  under one name;
- refuses a non-get, non-post method (`bad_method`) and an IP or one-word action host;
- caps the whole answer (`too_large`);
- leaves out disabled options, disabled or read-only fields, and an optional hidden text field.

A name is a locator only when it is one element's alone, and an id only when it is one element's
alone and nobody's name. Otherwise the control is found by its place (`@<index>`). No name or id
starting with `@` is used.

Rules 7b must keep:
- It reads the same form index as `checkGenericCollected` chose, and judges that form with
  `collectPage`'s `facts[index]` (`formProblem`) and `signals` (`challengeOf`). It never calls
  `pickForm`.
- `unnamed_fields` and `ambiguous_ids` don't apply to it, since place locators cover them.
- It resolves a locator the reader's way: `@` means place, else exactly one element by name, else
  exactly one by id. Anything else is a `DriverError`.
- A select's option index counts only non-placeholder, enabled options in order. A group's index
  counts its members in order.

Known limits:
- Email, phone, link, number and date inputs are all kind `text` (the domain has no `email` or
  `tel` kind), so ADR-0034 item 4's contact-kind rule can only check for `text` until the domain
  adds them.
- Labels come from `textContent`. A page can hide words in a label or show words through CSS that
  `textContent` doesn't hold, so the label Paul approves may differ from what the page shows.

**7b: the driver.** `createGenericDriver` (`src/apply/browser/generic-driver.ts`) implements
`GenericFormDriver` over the same `DriverPage` port:
- `open` checks the apply URL's host with `genericHost`, then that it isn't `prohibited`
  (`termsFor`, a port), then that it resolves to public addresses only (a `lookup` port, by
  `safeFetch`'s rule). Each check runs before `goto` and again on every main-frame navigation.
- Every request the page makes goes through `page.route`. One to an IP literal that isn't
  public, or to `localhost` or `*.localhost`, is aborted, whatever its frame. Main-frame
  navigation off the apply host is aborted.
- `fillAndSubmit` reads the page again and refuses unless it hashes to the page it opened. It
  fills each approved locator: a choice by its option index, the resume by its file field. It
  reads each value back, and a mismatch is a `DriverError`. It reads again right before the click
  (NS-256), then presses the form's one submit. A `method="get"` form's native submit is aborted.
- After the click it reports the page as it is (a challenge, a form or another page). No
  confirmation is recognized yet.
- DNS rebinding stays the accepted risk of ADR-0034 item 7.

After review, 7b also:
- **Guards the whole browser context** (a required `GuardContext` port), not the page alone, so
  popups are covered from their first request. WebSockets get their own guard
  (`routeWebSocket`).
- **Checks every request's host name** by what it resolves to, once per name for the session.
  So a public name that points at a private address (a wildcard DNS name) is blocked too, from
  any frame.
- **Blocks a GET form's native submit** from the first value typed.
- **Refuses any combobox** in the form, since it can't fill one.
- **Re-reads the page**, comparing the form count of both reads.
- **Checks a group's size** before clicking.
- **Caps locators** in error messages to 40 characters.

**Known gaps, Paul's decision before 7c binds the driver:**
- `page.route` and `context.route` never see a server's redirect hops. A page can load a public
  URL that answers with a 302 or 307 to `http://127.0.0.1:<port>/`, and that request goes out
  unchecked.
- Chromium resolves names itself, so DNS rebinding beats a check made in Node (ADR-0034 item 7's
  accepted risk).

Only a proxy that checks the address it actually connects to, or a Chromium host-resolver rule,
closes both. Paul chose the proxy on 2026-12-03 (ADR-0042, amending ADR-0034 item 7).

**The checking proxy (built before 7c):** `startCheckingProxy`
(`src/apply/browser/checking-proxy.ts`, Node built-ins only), on `127.0.0.1` with a port the OS
picks, one per session.
- It takes only `CONNECT host:443`.
- It resolves the name once through c-ares (A and AAAA) and requires every answer to be public,
  by an `isPublicAddress` port.
- It refuses `localhost`, `*.localhost` and private literals.
- It dials the checked addresses in order, never the name again.
- It gives 403 to everything else and 502 to a connect that fails.
- Limits: 64 tunnels, 500 names, 10 s to resolve and to connect, 60 s idle.
- Its `apply.proxy` span holds counts and codes only.
- Its tests run on local sockets with a fake lookup.

7c launches Chromium through it with `<-loopback>` in the bypass list and
`--webrtc-ip-handling-policy=disable_non_proxied_udp`, since WebRTC ignores the proxy. A 302
hop to loopback and a direct loopback request are tested through the browser there, and the real
`isPublicAddress` is bound with a test.

**As built, 7c:**
- `launchGenericBrowser` starts the proxy first, then Chromium through it. It names `<-loopback>`
  itself (`GENERIC_PROXY_BYPASS`), since Playwright's own entry can be switched off by an
  environment variable. It also passes the WebRTC switch (`GENERIC_BROWSER_ARGS`), turns downloads
  off and blocks service workers. A failed start leaves neither the browser nor the proxy running.
- **Measured in review:** the `--force-` spelling ADR-0042 first named sent STUN packets to
  loopback in both binaries. `--webrtc-ip-handling-policy` stops them in full Chromium but not in
  Playwright's headless shell. So each session runs `webRtcHeld` before any site is opened: the
  page gathers ICE candidates against a STUN server on a local UDP port. One packet closes the
  session with `UnsafeBrowser` (a `driver_error` handoff, since `deferredGenericDriver` keeps only
  the class name). `WORKER_CHROMIUM_PATH` must name full Chromium for the general filler.
- Launch options take only a test's `lookup` and `connect` for the proxy (`proxyPorts`), never a
  replacement proxy. Only the package-internal `launchSession` takes one, for ordering tests.
- Closing waits at most 10 s for the browser, then closes the proxy whatever happened.
- `launchGenericDriver` puts the 7b driver on that session; the driver's `isPublicAddress` is the
  proxy's rule too.
- `deferredGenericDriver` starts both only on the first open.
- The worker's `browserPorts` binds `openGenericDriver` with `genericAddressChecks`:
  `isPublicAddress`, `safeFetch`'s rule for names within `DNS_TIMEOUT_MS`, and `termsFor`'s
  prohibited sites. A test covers mapped IPv6, `::1`, `0.0.0.0`, `169.254.169.254` and a public
  address.
- `generic-browser-e2e.test.ts` (worker) runs a real Chromium behind a proxy that resolves and
  dials nothing. Local listeners count every connection or UDP packet at the socket, and each case
  must meet its own refusal code at the proxy:
  - a direct request (http and https to `127.0.0.1`, `localhost`, `[::1]` where the machine has
    it, and `169.254.169.254`);
  - a route-answered 302 or 307 hop to loopback;
  - a page's WebRTC against a local STUN server;
  - and, where a headless shell is installed, the launch refused with `UnsafeBrowser`.

  With the bypass list changed to send loopback around the proxy, the request and hop tests fail;
  with the old flag, the WebRTC one did.
- Still unreachable: nothing files a generic package, and the Queue refuses to approve one
  (`missing_package`) until agent 5's view lands.

The guard asks what a name resolves to once per name per session (at most 500 names, then it
blocks), and `open` asks for the apply host itself. 7c must also:
- keep the context's `serviceWorkers: "block"`, as `launch.ts` does, since `context.route`
  doesn't see a service worker's fetches;
- bind `AddressChecks` to `packages/sources`' real `isPublicAddress` and `safeFetch` resolution,
  with a test over mapped IPv6, `[::1]`, `0.0.0.0` and `169.254.169.254`.

As built, 7b is `createGenericDriver` (`src/apply/browser/generic-browser.ts`):
- **Address checks** are required ports (`AddressChecks`: `isPublicAddress`, `resolvesPublic`,
  `prohibited`). `packages/gateways` doesn't depend on `packages/sources`, so the worker binds them
  to its rules in 7c.
- **Place locators:** a form whose fields need one is reported as another page (`unnamed_fields`).
  Filling by place is a later slice, so the reader's `@<index>` path stays unused for now.
- **Reading values:** two self-contained in-page helpers read what a control holds
  (`genericValueOf`) and pick a group member by place (`genericChoose`). After filling, the form
  is read again and every value read back, right before the click.
- **After submit** the page is reported as it is: a challenge, or another page.

**7c: the worker binds it.** `openGenericDriver` in the `apply-browser` pool, launched only on
first open, as `deferredFormDriver` does. Nothing files a generic package yet, so it is still
unreachable from the Queue.

**Slice 8: the producer.** A job Paul added by link on a site with no deterministic adapter today
stops at "needs you" with nothing to do (`no_ats_source`). Slice 8 makes the job pipeline read its
apply page with the generic reader, build the package from stored values and file it with
`requestGenericPackageApproval`, so it waits in To approve.
- **8a (plain code, `packages/pipeline/src/generic.ts`):** `codePicks`, `checkFieldMap` and
  `buildGenericPackage`, described under "As built, 8a" below. No caller.
- **8b (worker):** a read-only `prepareGenericForm` step on the `apply-browser` pool while sending
  is on, and the pipeline's branch for a job with no deterministic source: read, map, build, file,
  or stop with a code (`no_apply_page`, `browser_off`, `page_challenge`, `not_a_form`, or 8a's).
- **8c:** the starter starts generic rounds' submission runs, with a test that no policy approves
  one.
- **8d:** the `form-map` route and its eval, off by default until Paul's recordings.

As built, 8a:
- A contact field is matched by its whole label after NFKC, lowercasing and dropping `*`, `:`,
  "(required)" and a leading "your", "legal" or "preferred". Only a text field takes one.
- The resume goes only to a file field whose label says resume, résumé, CV or curriculum vitae and
  not "cover letter".
- A setting stands only when `answerFactual` on the label used exactly that setting (field and
  qualifier), every word of the label is the canonical wording's, a filler word or the setting's
  whole qualifier (`isKnownWording`), and its rendered answer equals the stored value as the Gate
  compares them.
- A contact label may lose one leading "your", "legal" or "preferred"; "Your legal first name"
  matches nothing and fails closed.
- A required cover letter, as a file or a text box, is `cover_letter`.
- A banked answer stands only in a text field whose label `matchQuestion` matches to that narrative
  question (never a model's pick) with every word known, through `adaptAnswer` (the `{company}`
  slot, never cut).
- A choice option must equal the value both after NFKC and as the Gate compares (no NFKC there),
  so a full-width "Ｙｅｓ" is never picked.
- Optional fields Paul's records answer are filled too (contact, settings): Paul's decision
  ("Fill them", relayed 2026-12-03). He reviews every value in To approve.
- The approval view (#651) must show each field's label next to its value: it is Paul's check that
  a label asks what code read it as.
- The value of a choice is the picked option's own text, so the driver picks it by place and Paul
  sees what the page shows.
- No later-page values yet: a form with a second page stops there as a handoff.
- Country aliases and EEO fields aren't handled: they fail closed (ADR-0034 item 4's open question).

As built, 8b:
- `readGenericPage` (`packages/gateways`) is ADR-0034 item 5's `prepareGenericForm`: one open and
  a close in the checked browser, behind `auto_apply`, `adapter:generic` and the host's breaker.
  Reading also stops while sending is paused, since it opens an untrusted page.
- The apply page is the job's own posting URL (its first non-ATS source). A posting whose form sits
  behind an "Apply" link reads as `not_a_form`; following that link is a later slice.
- A page whose map takes neither the resume nor Paul's first name, last name and email is no
  application (`isApplicationShaped`): `not_a_form`, and the package schema refuses it (review).
- A careers page that sends the browser to another site (the guard aborts it) reads as
  `not_a_form`, never a retry (review).
- Open from the reviews: the first source is picked without the terms check (the driver still
  refuses a prohibited site, as `no_apply_page`); a transient driver refusal (a DNS failure, a page
  changing while read) also reads as `no_apply_page` until the next day's run.
- `prepareGenericPackage` (`packages/pipeline`) shares `fileRound` with the deterministic producer,
  so round ids, the two moves and a crashed round's resume are the same code.
- The worker's `preparePackage` activity answers `generic` and the workflow runs
  `prepareGenericPackage` on the `apply-browser` queue (4 minutes, 30 minutes to start, 7
  attempts). While no browser can run, the `pipeline` pool records `browser_off` itself.
- A filed generic round started no submission run until 8c. The codes are worded by NS-339 (#660);
  until it lands the API leaves the unknown codes out of a needs-you step.

As built, 8c:
- The job pipeline starts a filed generic round's submission run, behind
  `patched("ns-316-generic-submit")`; `generic_filed` carries the round's hash for it. A run from
  before the patch, or a recorded result with no hash, leaves the start to the starter.
- `readPipelineWork`, `readMissedRounds` and `readPackageSignals` count generic rounds, and
  `readDecisionPackage` loads a generic package (checked by `genericPackageSha256` and its
  application), so an approved generic round reaches `submitGeneric` like any round.
- A test files a generic package under a rule that would approve anything: it waits for Paul.
- From the security review, outside the plan: `submitGeneric` refuses a package with an account
  step right after the Gate (`AccountStepNotBuilt`, allowlisted in the worker's ending reasons),
  a second guard behind the Queue's `missingPackages`, until ADR-0039's flow is built.
- On the first starter pass after deploy, a generic round Paul approved under 8b more than an
  hour and under a week before becomes one `pipeline.round` letter (`round_never_started`), like
  any missed round: it is never started late.
- 8b's four "not yet" tests (no run started, no package for the submission reader, the starter
  skipping a generic round) now assert the started run and the loaded package.

### Later slices
- Later pages (item 6): each later-page key used at most `maxUses` times and once a page; at most
  `MAX_GENERIC_PAGES` pages. A confirmation recognizer from recorded pages.
- The general filler: the in-page reader, the `form-map` route and its eval, `checkFieldMap`.
  Notes from slice 4's reviews, for these slices:
  - The reader reads a label with lookalike letters as null (`isDisguisedLabel`); the schema
    catches only hidden characters.
  - A required field with no mapping is `needs_human` (`unmapped_required`, ADR-0034 item 4), in
    `checkFieldMap`; `mapProblems` checks only what is mapped.
  - A react-select combobox lists its options only after typing, so the reader must read them, or
    every combobox fails `option_mismatch` (safe, but then none can be mapped).
  - A `checkbox_group` takes one option today; ticking several needs its own rule.
  - `mapProblems` strings carry the employer's locator: callers put only the code on a span, event
    or feed line (item 10).
  - A `setting` key's qualifier should match whether its field is keyed; the filing slice's
    re-resolve catches a mismatch.
- Lever and Ashby questions read from the rendered page.
- Multi-page forms.

## Acceptance criteria
- [x] ADR-0034 is written with status Proposed, and linked from here and from the PR (#563).
- [x] The driver fills id-only fields of the recorded Greenhouse form by id. Tests run on the
  recorded structure (`test/recorded.ts`) through `collectPage` and the fake page.
- [x] A combobox is filled only with an exactly matching option and checked afterwards. Tests cover
  no match, two matches, and a page that shows another value after the click.
- [x] The recorded Greenhouse structure, with react-select's stand-in attributes, opens as a form.
  The recording exactly as kept still refuses. A form with an unnamed field that isn't a stand-in
  still gets `unnamed_fields`, and an id-less combobox still gets `combobox`. No NS-255 refusal is
  loosened.
- [x] A `method="get"` form's native submit (a navigation with a query string) is aborted.
- [x] The approval-policy report lists the gaps.
- [x] Slice 3: `adapterKindOf` reads only `DETERMINISTIC_ADAPTER_ATS` as `known`, pinned to the
  four names (`apply-package.test.ts`) and to the gateway's adapters (`adapters.test.ts`), and the
  Gate's facts use it (the existing `package-approval.test.ts` keeps a Greenhouse package `known`).
- [x] Slice 4: `parseGenericPackage` accepts a package whose map fits its page and refuses, by field
  name only: another ATS, a non-https URL, a key outside the menu, a non-canonical answer code, a
  padded qualifier, a field not on the page, an option index that doesn't pick the shown value, an
  over-long value, the resume on a non-file field (and the reverse), hidden characters in labels,
  options and values, a repeated later-page key, `maxUses` over 10 and unknown keys.
  `fieldListSha256` changes with each part it covers, field order included, and
  `genericPackageSha256` with the URL, a label, a key, a value and a later-page value
  (`generic-package.test.ts`).
- [ ] Slice 5: `requestGenericPackageApproval` files a package whose every value resolves from
  storage with `adapter: generic`, `formSeenBefore: false` and every answer `new`; under a policy
  whose own conditions pass it waits for Paul (failing `adapter`, `form_seen_before`,
  `answers_reused`); it stores the package behind its request once, and the submission reader
  finds none; it refuses, by position only, another host, contact or resume, a contact value that
  isn't the contact, a phone Paul didn't store, a setting value he didn't store or keyed wrongly,
  an answer that isn't the newest banked text, a file name that isn't the resume's, a map that
  doesn't fit its page, another candidate's application, a deterministic shape, a form posting to
  another host, and an apply URL on an IP, `localhost` or one-label host; and a generic round Paul
  rejected keeps a later deterministic round of that application waiting for him
  (`generic-package-approval.test.ts`).

- [ ] Slice 6: `submitApplication` takes a generic package (`generic.test.ts`): it checks the
  form's field-list hash and fills exactly the approved map (choices by index, the resume by its
  bytes as `resumeFileName`), hands off as `no_confirmation` after submit, `form_changed` before
  typing on a changed form or another host, and a challenge as its own; it throws
  `NotApprovedError` without an approval for exactly this package; it refuses an IP, ported or
  elsewhere-posting host before the Gate; it holds back with nothing claimed while no generic
  browser is bound or `adapter:generic` is off; a repeat replays the first ending; a step timeout
  is reported to `ats:generic:<hash>`. The claim stores `generic:<jobId>:<host><path>` and keeps
  two jobs sharing an apply page apart (`apply.test.ts`). `genericHost` and
  `genericRequisitionTarget` (`generic-package.test.ts`), the generic handoff push's words and the
  service worker's copy (`push-payload.test.ts`, `push-sw-parity.test.ts`) and the "Job site
  form" handoff card (`handoffs.test.ts`).

## Failure modes
Each of these is a `DriverError` (a `driver_error` handoff) or a refusal at `open`
(`form_changed`), and nothing is pressed:
- an option list that never opens;
- no exact option;
- two exact options;
- a combobox that shows another value after the click;
- an id that matches more than one element;
- a field found both by a name and by an id.

## Observability
No new event. On the `apply.submit` span, `northstar.apply.form_problem` gains two span-only codes:
`ambiguous_ids` and `submit_overrides`. The handoff's reason code stays `form_changed`, so no
migration is needed.

## Out of scope
- The general filler and multi-page forms (until ADR-0034 is accepted).
- Solving any CAPTCHA (never).
- Account creation.
- Changing the Gate's policy floor.

## Open questions
- Whether real Greenhouse boards show a visible reCAPTCHA (ADR-0028's open question). If they do,
  every Greenhouse submission becomes a `captcha` handoff.
- The react-select option markup (`role="option"` inside the list named by `aria-controls`) is
  react-select's documented accessibility markup. It isn't recorded from Greenhouse's live page:
  recording an open list needs a click on a real posting.
