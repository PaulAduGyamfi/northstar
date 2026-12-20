# ADR-0099 — ADR-0003 is removed

**Status:** Accepted (Paul's instruction, 2026-12-20) · **Date:** 2026-12-20 ·
**Removes:** ADR-0003 (sourcing and automation boundaries: no evasion, human handoff)

## Context
ADR-0003 (accepted 2026-11-24) said three things. Job sourcing uses official APIs and permissive
feeds, with LinkedIn, Indeed and Glassdoor captured only by the user's own click. Applying uses no
CAPTCHA-solving service, fingerprint spoofing or stealth plugin, and hands a challenge to the
user. "Doesn't read as AI" is met by authentic content, never by fooling a detector.

On 2026-12-20 hosted Lever refused two sends after a person passed its check (NS-575, NS-595).
Paul wrote: "remove adr-003 and anything forbidding spoofing". Asked how much to lift, with the
choices "only the stealth ban", "stealth and CAPTCHA solving" and "delete ADR-0003 entirely" (the
last described as removing every limit in it, with the highest risk to Paul's accounts), Paul
chose "Delete ADR-0003 entirely".

## Decision
1. **ADR-0003's file is deleted** and it binds nothing. Its text stays in git history.
2. **The bans it stated are lifted** wherever they were repeated: AGENTS.md's "No evasion" rule,
   the vision's out-of-scope line, NFR-TOS-002, requirements 03's "we do not evade these", and the
   matching lines in `.claude/rules/gateways.md`.
3. **This record builds nothing.** After it the code still solves no check, changes nothing the
   browser reports and crawls no site in the background. Each such feature needs its own ticket,
   spec, tests and review.
4. **What other records and code say still stands** until each is changed on its own: the
   LinkedIn ADRs (0063, 0069, 0070, 0077), each job source's terms status (`packages/sources`,
   NFR-TOS-001), the sites Paul applies to by hand, the checking proxy (ADR-0042), the Approval
   Gate (ADR-0002), and "never log or save a code or puzzle image".
5. **Older citations are history.** Code comments, specs and accepted ADRs that cite ADR-0003 are
   left as written; they describe why the code is the way it is.

## Alternatives considered
- **Lift only the stealth and fingerprint ban.** The agent's recommendation. Not chosen.
- **Lift that and the CAPTCHA-solving ban.** Not chosen.
- **Keep ADR-0003 and have the extension fill while Paul presses Submit.** Still available.

## Consequences
- Nothing in the written rules now stops a ticket that hides automation or solves a check.
- The risks ADR-0003 named are Paul's to weigh on each such ticket: a job site or an employer
  flagging or banning the applicant, breaking a site's terms, and an arms race with the
  companies that make the checks.
- `.claude/agents/security-reviewer.md` still tells the reviewer to flag these as findings. Agents
  don't edit the harness; it changes when Paul edits it.
