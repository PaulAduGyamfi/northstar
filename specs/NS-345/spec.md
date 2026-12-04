# NS-345: The Inbox's sender badge and follow-up nudges trust only the company's own domain

Status: in progress
Issue: #675 (agent-filed, Parent chain back to #567 through NS-335)
Requirements: INB-011, RPL-004, INB-006
Rules that apply: `.claude/rules/db.md`, `.claude/rules/web.md`, AGENTS.md product rules
("Untrusted text is data", "Code decides, the model drafts")

## Why
NS-335 (#670) records which domain vouched for a linked sender (`mail_link.verified_by`:
`company`, `ats` or null) and lets only `company` move a status by itself. Two other readers still
trust the old yes/no `sender_verified`, which a shared job-site mail domain (`greenhouse-mail.io`,
`myworkday.com`, …) also sets for every company on it:

1. **The Inbox** shows no warning on a thread whose only vouching came from a job site's mail.
2. **Follow-up nudges** take the newest such message as the one to reply to and as the one that
   resets the silence. Mail from another company's account on the same job site could pick the
   recipient or hold nudges off.

## Behavior
- `readInboxThreads` gives each thread `vouchedBy`: `company` when any message's sender passed on
  the company's own domain, else `ats` when one passed only on a job site's mail domain, else null
  (no one, or a link stored before migration 0131). It replaces `senderVerified`.
- `GET /inbox` passes `vouchedBy` on (a Zod enum). The Inbox shows no warning for `company`;
  for `ats` "It came through the job site's mail, so Northstar can't be sure who sent it"; for
  null "Northstar couldn't confirm who sent it", as before.
- `readNudgeCandidates` counts only mail with `verified_by = 'company'`. A link stored before
  migration 0131 has none, so it no longer counts (no nudge replies to it or is held off by it),
  matching how status moves treat it.
- No migration. `sender_verified` stays stored and unchanged.

## Out of scope
- Backfilling `verified_by` for links stored before 0131 (their headers aren't kept).
- Anything that sends mail: nudges still only wait in the Queue.
- The `mail.linked` feed line still words only the yes/no flag its event carries, so a link only a
  job site's mail vouched for reads without "(sender not verified)". Wording only (a link by sender
  needs the company's own domain); a follow-up adds `verifiedBy` to the event.
- The Inbox's warning is per thread: one company-vouched message clears it for the thread, as the
  old any-message rule did. Status moves and nudges decide per message.

## Plan
1. `packages/db`: `inbox-read.ts` (`vouchedBy` by `bool_or` over `verified_by`), `nudge-read.ts`
   (`verified_by = 'company'`), tests for a job-site-only thread and a pre-0131 link.
2. `apps/api`: `GET /inbox`'s thread schema and mapping.
3. `apps/web`: the schema and `threadRows`' warning in three cases, with a test.
4. Docs: AGENTS.md and `.claude/rules/db.md`.

## Tasks
- [x] Inbox reader says who vouched; a job site's pass alone reads `ats`, a pre-0131 link null.
- [x] Nudge reader ignores job-site-only and pre-0131 mail.
- [x] API and web carry and word it; plain-words and readability tests pass.
- [x] Docs.
