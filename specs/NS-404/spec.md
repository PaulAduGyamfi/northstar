# NS-404: Suggest company web addresses, for Paul to accept

Status: draft
Requirements: INB-004, INB-009, INB-011 (the sender check that lets mail move a status)
Rules that apply: #313 (NS-252) decision, ADR-0002, ADR-0007, ADR-0012, `.claude/rules/db.md`,
`.claude/rules/web.md`

## Why
Paul (relayed 2026-12-10): "I get a confirmation email from the company … without me even doing
anything". A company's email moves an application by itself only when its sender's own domain is
saved for that company (`verified_by = company`, NS-335). Today only Paul enters those domains, so
most confirmations become proposals he has to confirm. #313's decision stands: Paul's entries are
the source of truth, nothing learns a domain on its own, and suggestions are added only on his
acceptance. This ticket offers him the domains, so one tap ahead of time is all it takes.

## Behavior
- **From mail (filed as an event).** The inbox's link step links a message to one application
  by its tag, or by a thread already linked to it, and its link isn't `verified_by = company`. When
  Gmail's own Authentication-Results vouch for the sender (`authenticatedSenderDomains`, the same
  DMARC or aligned-DKIM reading `matchMail` uses), the shortest vouched domain is offered to the
  job's company:
  - `suggestCompanyDomain` (`packages/db`) stores one append-only `company_domain_suggestion`
    row (`suggested`) per company and domain, ever, with a `company.domain_suggested` event by
    `system` that carries ids only (db rules: a domain never goes in an event or span).
  - It never offers a shared ATS, freemail or hosting domain, or a bare public suffix
    (`isSharedDomain`).
  - It never offers a domain any company holds (or one above or below it), one this company ever
    held, or one Paul said no to.
  - A suggestion that fails never fails the link: its error's class goes on the `mail.link` span.
- **From the job's own site (read, not filed).** A job with an open application may have a
  source URL on an https host whose registrable domain's first label equals the company's name
  (letters and digits, a trailing Inc, Corp, LLC, Ltd, Co, Company, Group, Labs or Technologies
  aside), such as `careers.globex.com` for "Globex Inc". That registrable domain is offered too.
  An ATS or job-site host can't pass, because its label is the site's own name.
- **Open suggestions.** `readDomainSuggestions` gives both kinds, minus the same refusals, at most
  20 (newest mail ones first, then site ones).
- **Answers.** `answerDomainSuggestion` takes only an open suggestion.
  - Yes goes through `setCompanyDomain` as Paul's own entry (source `paul`, which re-checks
    shared and claimed domains under the lock).
  - No stores one `dismissed` row, with a `company.domain_suggestion_dismissed` event by `user`
    (ids only).
  - Either way, the suggestion is gone for good.
- **Slice 2 (UI).** The API's `GET /settings/domains` also answers the open suggestions
  (`suggestions`, read apart: null when it can't be read, so the list still shows; the company's
  name through `postingText`; only an address of plain `[a-z0-9.-]` characters, so a punycode name
  stays punycode; a site suggestion's `jobTitle`, cleaned the same way). `POST
  /settings/domains/answer` (session only) answers one through `answerDomainSuggestion`; a refusal
  is `409 not_suggested`, `held_by_other` (another company took it meanwhile) or `not_added` (any
  other refusal of the add), and a failure `503`.
  Settings → "Company web addresses" lists them first under "Is this the company's address?"
  (Unreadable when null), and Activity shows up to 3 after "Your applications", each one line
  ("Is globex.com the web address for Globex?", with why: the email Gmail checked, or the job page)
  with Yes and No (`SuggestionSection`, never `.primary`, always mounted while the list could be
  read so its answer stays after the last one), and a link to the rest on Settings. Words in
  `src/company-domains.ts` (`suggestionQuestion`, `suggestionSource`, `answerWords`). No migration.

## Acceptance criteria
- [ ] A tag-linked message whose sender DMARC-passes as `globex.com` files one suggestion of
  `globex.com` for its company. A second message files nothing.
- [ ] No suggestion for any of #313's wrong-domain cases:
  - an unauthenticated sender;
  - a DKIM pass not aligned with From;
  - freemail;
  - a shared ATS domain;
  - a hosting domain;
  - a lookalike (non-ASCII);
  - a domain another company holds;
  - a sender-step link, or a queued message;
  - a domain Paul dismissed;
  - one the company held before.
- [ ] A site suggestion appears only when the host's label is the company's name.
- [ ] Yes adds the domain as `paul`, and the next confirmation from it links with
  `verified_by = company`. No hides it for good. Neither answers a domain that isn't an open
  suggestion.
- [ ] One migration (0154): the table, its append-only trigger and the app role's grants
  (`app-role.test.ts`). `db:generate` prints "No schema changes" afterwards.

## Failure modes
- The suggestion write fails: the link still records, and the class goes on the span. The next
  message from that sender tries again.
- A race between Yes and another company's add: `setCompanyDomain` refuses `ClaimedByOther`
  under the candidate's lock.

## Observability
- Events: `company.domain_suggested` and `company.domain_suggestion_dismissed`, each with a
  fixed-word feed line. Yes writes the existing `company.domain_added`.
- Spans: `company.domain_suggest` (outcome code), plus `mail.link`'s
  `northstar.mail_link.suggest`.

## Out of scope
- Re-checking mail linked before Paul says yes. That mail stays a proposal he confirms in the
  Inbox; mail after the yes moves by itself.
- Suggestions from Paul's own queue links (the headers aren't stored), and from ATS board
  metadata.

## Decisions made without Paul
(Paul, relayed 2026-12-10: "give all agents my yes to everything that needs my approval".)
- Slice 2: Activity shows at most 3 suggestions, after "Your applications", not in Up next: they
  are a convenience, never the next step. An unreadable list shows nothing there (Settings says it).
- Slice 2: the question reads "Is <address> the web address for <company>?" rather than a
  possessive, which reads badly for names ending in "s".
- Mail suggestions only from tag or thread links. Those are evidence about one application; a
  sender-step link already has the domain.
- The site suggestion needs the company's name as the host's label. A careers page on a vendor
  host (`careers-globex.icims.com`) must never offer `icims.com` as Globex's (#313: "a careers
  page on a vanity host proves nothing about mail").
- Site suggestions are derived at read time, not filed when an application is created, so jobs
  saved before this get them too. They need no hook.
- A schema change (migration 0154), against the orchestrator's "no migration if you can". The db
  rules forbid a company domain in an event or span, so suggestions and Paul's No can't be
  stored as events. One small append-only table holds both.

## From the security review (2026-12-10)
- A tagged address also gets mail from the vendors a company uses (assessments, scheduling,
  signing, HR suites). So every suggestion must be named for the company (`isNamedFor`: the
  registrable label is `siteNameKeys` of its name). `isSharedDomain` now also lists the inbox's
  whole ATS list and those vendors, so the database refuses what the inbox filters.
  Trade-off: a company that mails from a domain unlike its name (Meta from fb.com) is never
  suggested. Paul adds it himself.
- A posting anyone can write (a feed item, an HN comment, pasted text) can claim a real
  company's name. So site suggestions come only from a page Northstar read itself and found
  schema.org data on (a `jsonld` source). Slice 2 shows each suggestion's company and, for a site
  suggestion, the job whose page it is (`jobTitle`, through `postingText`), so Paul can judge it. A
  mail suggestion shows its evidence instead (Gmail checked the sender): its row keeps no
  application, so it names no job.
