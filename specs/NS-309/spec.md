# NS-309: The last jargon in feed and Health lines

Status: in progress
Issue: #539 (Parent: #493)
Requirements: UX-020 (plain words), OBS-002 (the feed), RES-013 (health)
Rules that apply: `.claude/rules/web.md` (plain words), AGENTS.md

## Why
NS-308 named Northstar's parts in plain words, but a few lines still read as engineering text:
"a Smartrecruiters form", "New jobs from Lever is working again", and Health reasons that say
"Quarantined" or name a terminal command ("put it back with jobs watch retry").

## Behavior
Only words change. Codes, payloads, events and the API's shapes are unchanged.

1. **Job sites in feed lines** (`packages/domain` `feed.ts`). `form()` and `job.ingested` name the
   site through `siteName` (as `board()` does): "a SmartRecruiters form", "an Ashby posting". An
   unknown site reads "a form" / "a posting"; a Hacker News or feed job reads "a Hacker News
   hiring post" / "a job feed". A missing site still reads "a link".
   The push words and the service worker (`push-payload.ts`, `sw.js`) drop the same
   "Smartrecruiters" misspelling, which the push parity test caught.
2. **Breaker lines agree with every part name.** `isPluralPart(code)` (`part-names.ts`) says
   whether a part's name is plural (`push`, `vault`, `gmail_drafts`, `gmail_labels`, every
   `source:` and `ats:` code).
   - `breaker.closed`: "New jobs from Lever are working again", "Your Gmail is working again".
   - `breaker.opened`: "<Name> stopped working after 5 failed tries (RateLimited). Northstar will
     try again soon." No verb to agree, and it no longer reads as if Northstar paused Paul's Gmail.
   - Tests cover every known code.
3. **Health reasons** (`packages/domain` `health.ts`):
   - quarantined board: "Stopped checking this company's job board after 5 tries that didn't
     work. Open Companies to watch to try again."
   - backing-off board: "Checking this company's job board less often after 2 tries that didn't
     work"
   - half-open breaker: "Trying again with one test call"
   - The feed's `source.quarantined` reads "Stopped checking a Workable board after 5 tries that
     didn't work" and `source.retried` "You started checking a Greenhouse board again".
4. **Web Health** (`apps/web/src/health.ts`): `isStoppedBoard` matches the new reason;
   `nameOf`'s dead guard goes (`partName` never returns the spelled-out code since NS-308), and
   the stale comments are corrected.

## Acceptance criteria
- [ ] Exact-string tests for each new line, including every known breaker code.
- [ ] `part-names-parity.test.ts` and the web's plain-words scan pass.
- [ ] No code, payload or API shape changes.

## Out of scope
- "handoff" and "tier" in the web BANNED list (waits for agent 3).
- Today, the Queue, approvals, AppShell (agent 3); docs and runbooks (agent 1).
- The CLI's own `jobs watch` output (a terminal command is right there).
