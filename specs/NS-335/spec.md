# NS-335: Emails move a status by themselves only when the company's own domain signed them, with a pause switch

Status: slice 1 in progress (no migration); slice 2 waits for the migration lane
Issue: #636 (agent-filed, Parent: #567)
Requirements: INB-011, INB-004, RES-008, OBS-001
Rules that apply: `.claude/rules/db.md`, `.claude/rules/web.md`, AGENTS.md product rules
("Untrusted text is data", "Code decides, the model drafts", "Fail small")

## Why
NS-321 (#567) lets a verified email move an application's status by itself. Its security review
found two gaps:

1. **Job-site mail counts as verified.** `matchMail` sets `senderVerified` when DKIM or DMARC
   passes for the application's own domains **or** its ATS sender domains (`greenhouse-mail.io`,
   `lever.co`, `myworkday.com`, …). Those domains sign mail for every company on that ATS, so on a
   tag or thread link, mail from another company's ATS account counts as verified.
2. **No pause switch.** The step runs in every inbox run (`funnel inbox` and the worker's
   15-minute reads). Paul can only stop it by pausing Gmail and Calendar reads as a whole.

## Behavior
- `matchMail` says **which** domain vouched for the sender: `company` (one of the company's own
  domains Paul entered), `ats` (only a shared ATS sender domain), or none. `senderVerified` keeps
  its meaning (either), so the Inbox's "sender not verified" and follow-up nudges are unchanged.
- An email moves a status by itself only when the company's own domain vouched for it. One
  vouched for only by a shared ATS domain becomes a proposal for Paul, with the reason
  "only the job site's mail service vouched for the sender" (`sender_is_job_site`).
- A pause switch, `agent:mail-status` ("Moving applications from your email"). While it is off,
  the step reads and writes nothing, and the run's report says it was paused. The Status page
  offers it from the start, with `auto_apply` and `push`, so Paul can pause it before it ever
  acted. No migration: the switch pattern already takes `agent:<name>`.
- Old links stored before slice 2 have no record of which domain vouched. They count as not
  company-verified: their news becomes a proposal, never a move by itself.

## Slices
1. **The switch and the match (no migration).**
   - `packages/inbox`: `matchMail` returns `verifiedBy: "company" | "ats" | null` beside
     `senderVerified`; `linkNewMessage` passes it on to its `record` port (the database ignores it
     until slice 2).
   - `packages/funnel`: `runStatusMoves` asks `agent:mail-status` first, and again before each
     move or proposal; off, it reads and writes nothing more (`paused: true`). `dbStatusDeps` binds it to `isSubsystemOn`.
   - `packages/domain` and `apps/web`: the switch's name in plain words (`ROUTES`, both copies),
     and the Status page always offers it.
2. **Store it and use it (a migration, after the lane is granted).**
   - `mail_link.verified_by` (`company`, `ats` or null; a CHECK ties it to `sender_verified`),
     written by `recordMailLink`. Widen db's `LinkDecision` to carry `verifiedBy`: today
     `inbox-run.ts` casts the inbox decision to it (`as DbLinkDecision`), so the field is dropped
     silently, as are the same casts in `mail-link-step.test.ts` and `mail-poll.test.ts`.
   - `readMailStatusCandidates` gives `verifiedBy`; `mailStatusDecision` applies a move by itself
     only for `company`, and proposes `sender_is_job_site` for `ats`. The Inbox words the new
     reason.

## Acceptance criteria
- [x] Slice 1: `matchMail` says `company` for a DMARC pass on the company's own domain, `ats` for
      a pass only on a shared ATS domain, and null for none (tests in `packages/inbox`).
- [x] Slice 1: with `agent:mail-status` off, `runStatusMoves` reads and writes nothing and says it
      was paused (fakes and PGlite).
- [x] Slice 1: the Status page lists "Moving applications from your email" before it was ever
      flipped.
- [ ] Slice 2: an email verified only by a shared ATS domain files a proposal and moves nothing
      (PGlite).
- [ ] Slice 2: a link stored before the migration never moves a status by itself.

## Out of scope
- Learning company domains from mail (Paul enters them; NS-252).
- Any change to how mail is linked or to the Inbox's "sender not verified" badge.
