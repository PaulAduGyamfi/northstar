# NS-588: Rank warm contacts by hiring influence and recency

Status: draft
Requirements: OUT-003 (docs/requirements; the referral-usefulness follow-up from the #1257 "next-tier
#1" analysis)
Parent: #1257
Rules that apply: ADR-0082 (the people Paul knows), ADR-0077 (no background LinkedIn), ADR-0002
(outreach stays approval-gated), ADR-0016, `.claude/rules/db.md`

## Why

A referral from someone Paul knows is one of the strongest real routes to an interview. The reads
that feed the warm-path card and `GET /network/queue` (`readPeopleAtJob`, `readPeopleAtCompanies`)
return the alphabetically-first N of possibly many matches. That hides the recruiter, the hiring
manager or the person he connected with last month behind whoever's surname starts with A.

## Behavior

- **New order for both reads** (read-only ordering over Paul's own imported rows, in SQL, before
  the limit):
  1. **Hiring influence**, from the stored title, highest first, by `CONTACT_ROLE_TIERS`
     (`packages/domain/src/contact-rank.ts`, a fixed, reviewed keyword list matched on whole
     words, case-insensitive; no model):
     - 3: recruiting and hiring (recruiter, recruiting, talent acquisition, talent partner,
       sourcer, hiring manager) and leadership (engineering manager, head of, director, VP, vice
       president, CTO, founder);
     - 2: manager, lead, principal, staff;
     - 1: senior, sr;
     - 0: anything else, or no title.
  2. **`connectedOn`**, newest first, with no date last.
  3. **Name**, as today (last name, first name, id).
- **Matching:** the SQL `CASE` is built from the same list (`contactRoleSql`), each tier one bound
  regex parameter with Postgres word boundaries (`\m…\M`). A parity test holds the database's
  order to `contactRoleWeight`, the plain-code version.
- **Unchanged:** the match rules, the limit, the total, candidate scoping and the fields returned.
  No new column, no migration, no lookup outside the database, no send path.

## Acceptance criteria

- [ ] `contactRoleWeight` gives each tier for its keywords, whole words only (`staffing` is not
      `staff`, `leader` is not `lead`), case-insensitive, and 0 for no title (domain tests).
- [ ] Among matched contacts, a recent hiring manager sorts above an older generic contact, a more
      recent contact above an older one of the same tier, and equal tier and date fall back to name
      (db tests, both reads).
- [ ] The limit still applies to the ranked list, and the total is unchanged (db test).
- [ ] The database's tier for a set of titles equals `contactRoleWeight`'s (db parity test).
- [ ] Existing network tests pass unchanged.

## Failure modes

None new: the same reads, ordered differently. A title the list doesn't know ranks as generic.

## Observability

None new: reads only.

## Out of scope

- Showing why someone is ranked high on the page.
- Any model-based role guess.
- New data.

## Decisions made without Paul

1. **Influence before recency.** A recruiter Paul connected with years ago is still the better
   ask than a recent peer. Recency breaks ties within a tier.
2. **The keyword list lives in packages/domain**, so the page can explain a ranking later without
   a second copy.
