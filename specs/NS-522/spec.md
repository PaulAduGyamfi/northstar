# NS-522: Arm one application for the extension and fill it in one click

Status: slice 1 merged (#1324); slice 2 (clients) done
Requirements: APPLY-006, ACC-007, NFR-SEC-004, OBS-001, RES-005
Rules that apply: ADR-0080 (Accepted, option 1: the armed window), ADR-0019, ADR-0029, ADR-0030,
ADR-0048, ADR-0051, ADR-0078, `.claude/rules/extension.md`, `.claude/rules/gateways.md`

## Why
Since NS-477 nearly every application goes to the Copilot, so Paul copies a one-time code from the
web app and pastes it into the extension on almost every job. ADR-0080 (accepted, option 1) replaces
the paste with an arm: his click in the web app arms one application for 10 minutes, and the
extension then fills it with one click. Outside an arm the extension token alone reads nothing.

## Behavior
Slice 1 (server):
- `POST /applications/fill-arm` (session; `{ handoffId }` or `{ applicationId }`) arms one
  application for 10 minutes after the same checks a grant gets today (`readHandoffFill`, or
  `checkTarget`). One arm at a time: a new arm replaces the old one. Arms live in memory. Each arm
  writes `extension.fill_armed` by `user`. Refused while the one-click switch is off.
- `GET /applications/fill-arm?applicationId=` (session) says the arm's state: armed (until when),
  used (when), expired or none.
- `POST /extension/handoff-match` (`auth: "extension"`, `{ url }`, 4 KB) serves the armed
  application's fill only when the tab's page passes the code flow's page rule for it (a server
  copy, held to the extension's by parity tests):
  - a handoff's deterministic package: an adapter host and the exact host and path of its apply URL;
  - a handoff's label fill or a Copilot page: its `fillAt` (host, path under the prefix);
  - a by-hand site: `byHandSite` of the tab names the application's site.
  The arm is used up at the first request whose page passes, before the later checks. The values
  are exactly what `/handoffs/package` or `/applications/by-hand-values` serve, never a file,
  password or unapproved draft. Every miss (no arm, wrong page, used, expired, switch off, over a
  limit, a check that no longer holds) answers `404 no_match`; the reason is the span's outcome
  only. With no arm the same reads run on a stand-in.
- Limits in memory: 6 requests a minute, 30 an hour; 5 misses within 10 minutes lock matching for
  10 minutes, writing one `extension.match_throttled` (actor `system`, counts only) per lockout.
- A request whose page passes for an arm already used writes `extension.arm_reused` and an
  `extension.fill` dead letter (`arm_reused`), so Status's "Needs your attention" warns Paul.
- A served match writes `handoff.prefilled` or `by_hand.prefilled` with `method: "match"`, actor
  `agent:extension`, keyed by the arm's id. If it can't be written, nothing is served.
- The arm ends when Paul marks the application applied ("I applied", or "I submitted it" or "I
  gave up" on a handoff) or asks for a pasted code for it.
- The one-click switch `agent:one-click-fill` starts off: no stored row reads as off, off is not a
  problem on Status, and Status shows its real state so Paul can turn it on.

Slice 2 (clients): the web app's "Fill with the extension" arms instead of showing a code and shows
the arm's state; the popup's primary "Fill this application" tries the match, then offers the code
under More actions; `.claude/rules/extension.md` is rewritten for ADR-0080.

## Acceptance criteria
- [x] Domain: the page rule and its parity with the extension's `prefillPlan`/`fillTarget`,
  `labelFillTarget` and `byHandSite`; the switch reads off with no row and isn't a problem.
- [x] API: arm refuses without a session, when the switch is off and when the checks fail; one arm
  at a time; the match serves only the armed application on a fitting page, once; every miss is
  `no_match`; limits and lockout; reuse writes the event and the letter; the event is written
  before anything is served and a failed write serves nothing; "I applied" and a pasted-code grant
  end the arm.
- [x] Web: Status lists the switch with its real state (parity with the domain copy).
- [x] `/verify` passes in every package touched (slice 1; browser tests need Chromium, run in CI).
- [x] Slice 2, web: "Fill with the extension" arms on the click only, shows the arm's state from
  the server (polled only while armed) and counts down from its end time; a refusal is never hidden;
  the one-time code stays under "Use a one-time code instead" (`fill-arm.test.ts`).
- [x] Slice 2, extension: "Fill this application" sends the tab's address only from the popup's
  click handler, with a time limit, and fills through the pasted code's own steps; the code stays
  under More actions; no new permission (`one-click.test.ts`, `manifest.test.ts`,
  `no-background-linkedin.test.ts`).
- [x] Slice 2, API: the match answer names the armed job (title and company), read after the fill
  was served, within 2 s, or left out (`fill-match.test.ts`).

## Failure modes
- Database down at arm time: the arm is refused (503), nothing armed.
- Database down during a match, before the page can be checked: `no_match`, counted as a miss, and
  the arm stays (the page wasn't shown to pass). After the page passed: `no_match`, and the arm is
  used up, so Paul arms again or uses the code.
- API restart: arms and limits are forgotten; Paul arms again.

## Observability
Events: `extension.fill_armed`, `extension.match_throttled`, `extension.arm_reused`,
`*.prefilled` with `method: "match"`; dead letter `extension.fill`. Span outcome codes only: never
an address, host, path or value.

## Out of scope
Moving the extension token out of `storage.local` (ADR-0080's later-code note): a follow-up issue.
Multi-page fill and "Mark as submitted" (#1313, #1314).

## Decisions made without Paul (recorded in the PR)
- The issue says "host and path match its canonical application page"; ADR-0080 (accepted) uses
  the code flow's page rule for option 1, which also covers forms on another path. The ADR wins.
- ADR-0080 says the switch's name needs a migration; `agent:` names already pass the CHECK, so
  "starts paused" is done in code with no schema change.
- Split into two PRs on this ticket (server, then clients).
- Slice 2: the popup's "Fill this application" is a plain button, not the `.primary` the issue
  asks for: ADR-0080 sends no request before the click, so the popup can't know the tab matches,
  and "Save this job" stays the main button on job pages. The web's code button reads "Get a code".
- Slice 2 adds `about` (the armed job's title and company) to the match answer, beyond "exactly
  what the pasted-code reads serve": read only after the fill was served, so whoever holds the arm
  already has far more; `.claude/rules/extension.md` says so.
- Slice 1 runs well over ~300 lines (about 460 changed and 1,200 new, most of it tests): the
  arm, the match, its limits and its audit can't be shipped apart without an endpoint that serves
  with only part of ADR-0080's rules.
