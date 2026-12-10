# NS-369: Company web and mail addresses in Settings

**Issue:** #781 (agent-filed, Parent: #461) · **Requirements:** CAL-005, INB-011 · **No migration**

## What
A settings page, "Company web addresses" (`/settings/domains`), that does what `jobs domains`
does. It lists each of Paul's companies with the addresses saved for it, and he can add or remove
one. These addresses are the only ones "Read the company's website" (NS-283 3c) reads, and the
only ones mail linking (NS-252) and interview detection trust. A brief with no saved address now
links to this page.

## Rules that apply
- NS-252's security review: only `setCompanyDomain` writes, with its own checks. It takes a
  plain domain, never one another company holds, and never a freemail, job-site, hosting or bare
  public-suffix domain.
- ADR-0018: session only. Every change is Paul's, by `user`, with `company.domain_added` or
  `company.domain_removed` and ids only.
- `.claude/rules/web.md`: plain words, no dead ends, no sideways scroll at 390 or 320.

## Plan
1. API (`apps/api/src/company-domains.ts`):
   - `GET /settings/domains` reads `readCompanyDomains`. Names go through `postingText`.
   - `POST /settings/domains` takes `{ companyId, domain, action }` and calls `setCompanyDomain`.
   - Refusals come back as fixed codes: `invalid_domain`, `shared_domain`, `not_found` and
     `held_by_other`. The address is never sent back.
   - Wired in `bin.ts`.
2. Web:
   - `app/settings/domains/` (the page and a client form per company), with its words in
     `src/company-domains.ts` (`domainWords`).
   - Listed on the Settings index.
   - The brief's `no_domain` refusal links to the page (`refreshLink`).
3. Docs: AGENTS.md, `.claude/rules/web.md`.

## Acceptance criteria
- [x] Lists, adds and removes through the stored write path, all session only (API tests).
- [x] Every refusal is worded without a code or the address (web tests).
- [x] Plain words, readability and phone tests hold. Screenshots are in `shots/`.

## Out of scope
- Suggesting addresses from mail.
- Renaming companies.
- Feeds.
