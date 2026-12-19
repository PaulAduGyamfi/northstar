# ADR-0085 — Storing an outreach target's email address

**Status:** Accepted (Paul, 2026-12-18: "Ok I approve" in this session, after "yes, write ADR-0084 with those limits" in the orchestrator's; recorded by NS-538, #1359) · **Date:** 2026-12-18 · **Amends:** ADR-0082 (item 1)

## Context
OUT-004 and OUT-005 (NS-538, #1359) draft a short note to one person at a company Paul applies to,
which his approval puts into Gmail Drafts. A Gmail draft needs a recipient, so Northstar must hold
that person's email address. OUT-002 asks for each address to carry a verification status, and
OUT-008 asks to store only professional contact data with its source and date and to honor
opt-outs.

ADR-0082 keeps the people Paul knows to a name, company, title, connected date and a work email's
domain, and says a later outreach ticket must add any new field through that record. An email
address is such a field, and it is someone else's personal data. Paul set the limits on
2026-12-18 ("yes, write ADR-0084 with those limits", in the orchestrator's session; the ADR took
the next free number, 0085).

## Decision
1. **Only for people Paul picks.** An address is stored only for a person Paul explicitly makes an
   outreach target on an application. Northstar never stores addresses in bulk, and never for an
   imported list: `network_contact` keeps only a work email's domain, as ADR-0082 says.
2. **Always labelled.** Every stored address carries a status: `verified` (Paul typed it, or it
   came from an email the company sent), or `pattern-guess` (built by code from the person's name
   and a domain Paul saved for the company). The label is shown wherever the address is, and
   always before Paul approves a draft to it. No paid lookup service is used.
3. **Deleted with Forget.** Forgetting a person (ADR-0082) deletes their target rows and addresses
   too, for real, in the same transaction.
4. **Never outside its table.** An address never goes into a log, domain event, span or feed line.
   Events carry ids, roles, statuses and counts only. Only the session-only reads for Paul's own
   pages, the stored draft the Gate shows him, and the Gmail draft writer read it.
5. **Opt-out is final.** A person marked opted out never gets another draft. The draft path
   checks it in the same transaction that files the request, so a race can't slip one through.

## Alternatives considered
- **No stored address, Paul types it into Gmail himself.** That loses the verification label and
  the opt-out check, which OUT-002 and OUT-008 ask for.
- **Addresses for the whole imported list.** That stores far more personal data than any draft
  needs; limit 1 forbids it.
- **Guessing without a label.** A wrong guess sent under Paul's name looks careless; limit 2
  requires the label.

## Consequences
- Slice 2 of NS-538 adds the target table with these rules in its CHECKs, triggers and write path,
  and Forget (ADR-0082) deletes targets too.
- Any later use of a stored address (a follow-up, a new outreach kind) must keep all five limits
  or amend this record.
