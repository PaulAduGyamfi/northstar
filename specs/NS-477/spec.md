# NS-477: Send headless only on the four job sites with receipts

Status: draft
Requirements: APPLY-001, APPLY-006, APPLY-009 (#1198, parent #1191, Paul's SaaS Phase 1)
Rules that apply: ADR-0002, ADR-0003, ADR-0034, ADR-0048, ADR-0051, the new freeze ADR (draft,
`docs/adr/0078-headless-sending-on-four-job-sites.md`), `.claude/rules/db.md`

## Why
Directive A on #1198: Northstar sends an application with no one at the screen only where it can
prove a receipt: Greenhouse, Ashby, Lever and SmartRecruiters. Every other site (Workday, Oracle,
Workable, iCIMS, a company's own career site) goes to the extension Copilot: Northstar prepares the
resume and answers, the extension fills the form by label, and the person presses Submit.

## Behavior
- **The rule, in one place.** `packages/domain` gets `headlessSendSite(applyUrl)`: true only for
  Ashby's host and a hosted Lever posting (`hostedAdapter` = `lever`). Greenhouse keeps its own
  deterministic path. SmartRecruiters has no headless path today and stays as it is (out of the
  queue, `cant_prepare`). `headlessSendFrozen()` (true outside tests of the kept code) gates the other sites' code; nothing is
  deleted.
- **Routing.** `copilotUrlOf(sources)` is the page a job would have sent headless on
  (`oracleApplyUrlOf`, else `genericApplyUrlOf`) when that page isn't a headless send site.
  `handApplyUrlOf(sources)` is `byHandUrlOf ?? copilotUrlOf`. `preparableKind` answers `by_hand` for
  a Copilot job (after Greenhouse and the by-hand sites, before Oracle and generic), checked only
  against a terms rule (`allowsVisit`, the caller's `termsFor`): Northstar's browser never opens
  it, so the queue's account-wall and Google-reads checks don't apply.
- **The package step.** `preparePackage` takes the by-hand branch for `handApplyUrlOf`: once
  contact and the tailored resume are ready it stops with `apply_by_hand`. No page is read, no
  package is filed. The Oracle and generic producers stay, unreachable while frozen.
- **The sender.** `submitGeneric` refuses a package whose apply URL isn't a headless send site
  (`HostNotAllowed`) before anything is claimed, for packages approved before this change.
  `genericTarget` is unchanged, so Paul's fill-only command (NS-459…469) keeps working.
- **The fill.** `readByHandTarget` reads `handApplyUrlOf`, and the by-hand read answers `fillAt`
  (the page's host; on Workable's shared host the posting's own path) with `site: "employer"` for a
  Copilot page. The API refuses a Copilot page whose terms are prohibited. The extension sends a
  code from a tab on any other site to the handoff read first and, when that grant is unknown, to
  the by-hand read, and fills only on `fillAt` (`labelFillTarget`).
- **Words.** The application page and Jobs say "You'll press Submit; the extension fills it" for a
  Copilot job; `pipeline-read`'s `byHandUrl` and `GET /jobs` (`pressSubmit`) carry it.

## Acceptance criteria
- [ ] `preparableKind` is `greenhouse`, `generic` (Ashby page, hosted Lever) or `by_hand` (Workday,
  Oracle, hosted Workable, a career site) on synthetic sources; a prohibited Copilot page is null.
- [ ] A Workday, Oracle and career-site job stop with `apply_by_hand` and file nothing.
- [ ] `submitGeneric` refuses a career-site package as `HostNotAllowed` with nothing claimed;
  Ashby and hosted Lever packages still claim.
- [ ] The by-hand grant and read work for a Copilot application and answer its `fillAt`.
- [ ] The extension fills a Copilot tab only on `fillAt`, and falls back from the handoff read.
- [ ] The words above show on the application page and Jobs.

## Failure modes
Nothing new reaches a network. A package approved for a frozen site before this ends as a
`refused_HostNotAllowed` submission letter; Paul turns it down and applies with the extension.

## Observability
Existing spans and events: `package.needs_human` with `apply_by_hand`, `by_hand.prefilled`,
`apply.submit`'s refusal kind. No new event type.

## Out of scope
A SmartRecruiters headless path (its one-click flow shows DataDome's check; never evaded,
ADR-0003). Deleting the frozen code. `packages/gateways/src/apply/browser/` (Paul's session).
AGENTS.md prose (NS-471). Migrations.

## Open questions
- SmartRecruiters jobs could go to the Copilot too; the directive lists it among the four, so it
  stays out of the queue until a headless path with a receipt exists.
