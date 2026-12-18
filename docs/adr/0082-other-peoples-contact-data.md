# ADR-0082 — Keeping the people Paul knows, and forgetting them for real

**Status:** Accepted (Paul, 2026-12-18: "Accept ADR-0082", and "i approve" in the orchestrator's session; recorded by NS-531, #1328) · **Date:** 2026-12-18

## Context
OUT-003 asks Northstar to suggest a referral before cold outreach when Paul's LinkedIn
connections or contacts include someone at the company. NS-531 (#1328) builds that from his own
LinkedIn `Connections.csv` or a contacts export.

That data is about other people, not Paul. Until now every personal table held Paul's own data
(`profile_contact`, `profile_address`, the vault), and history tables are append-only
(ADR-0012). OUT-008 says to store only professional contact data with its source and date.
NFR-SEC-005 asks for minimal personal data and a delete-all. Nothing yet said how Northstar keeps
someone else's name and employer, or how it lets Paul remove them.

## Decision
1. **Only what a match needs.** `packages/profile`'s `parseNetwork` keeps a person's first and
   last name, company as written, job title, LinkedIn's "Connected On" date, and the domain of a
   work email. It drops a freemail or shared domain (`isSharedDomain`). It never keeps the
   profile URL, the email address, a phone, notes or any other column. A row with no company and no
   work domain is left out and counted.
2. **Two tables, written by one module.** These are `network_import` (one current list per
   candidate and kind, `linkedin` or `contacts`, with the file's SHA-256) and `network_contact`.
   They are written only through `packages/db/src/network-write.ts`. A person's list is a
   same-candidate composite foreign key with `ON DELETE CASCADE`.
3. **Forgetting is a real DELETE.** The tables are not history. A trigger whose function is
   deliberately not `*_reject_change` (`network_refuse_update`) refuses UPDATE and TRUNCATE.
   INSERT and DELETE are the only writes, as with `google_grant` (ADR-0040). `forgetNetwork`
   deletes one person, one list or everyone. A new file of the same kind replaces its list in one
   transaction. Backups and the write-ahead log can still hold deleted rows until they roll over,
   as ADR-0040 notes.
4. **Never outside the tables.** Events, spans, logs and fixtures carry kinds, counts and fixed
   codes, never a name, company, title or domain. `network.imported` holds the kind and counts.
   `network.forgotten` holds the scope and a count. Their `reason`s are numbers and fixed words.
   Names reach the browser only in the session-only warm-path and settings reads.
5. **Plain-code matching, no model.** A person matches a company by `employerKey` (NS-112's
   employer rule, now exported from `packages/profile`) or by a work domain Paul saved for that
   company (`company_domain`). Nothing is fetched about a person, and nothing is sent to anyone.
   Outreach (OUT-004/005) is a later ticket behind the Approval Gate.

## Alternatives considered
- **Append-only with a removal row**, like `growth_work_sample_removal`. Forgetting would then
  leave the name stored, which is not what Paul means by forget.
- **Keeping the full email or profile URL** for later outreach. No ticket needs them yet, and
  OUT-002 is about discovering addresses with verification. Keep less until a ticket needs more.
- **Storing only a hash of each name.** Then the warm-path card can't say who to ask.

## Consequences
- The import is all or nothing and safe to repeat (the same SHA-256 stores nothing).
- The same file again changes nothing, so a forgotten person stays forgotten. A newer file that
  still lists them brings them back; the page says so. Keeping a "never again" list would mean
  storing who was forgotten. Never "fix" the unchanged answer into restoring people Paul deleted.
- Watched boards can't be matched by name (`company_watch` has no company), so job pages match
  any job's company instead.
- A later outreach ticket must add any new field through this record, not around it.
