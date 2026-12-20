# ADR-0099 — ADR-0003 is removed

**Status:** Proposed (the removal is Paul's instruction of 2026-12-20; this record's wording was
written by the agent from his answers and waits for him to accept it) · **Date:** 2026-12-20 ·
**Removes:** ADR-0003 (sourcing and automation boundaries: no evasion, human handoff)

## Context
ADR-0003 (accepted 2026-11-24) said three things. Job sourcing uses official APIs and permissive
feeds, with LinkedIn, Indeed and Glassdoor captured only by the user's own click. Applying uses no
CAPTCHA-solving service, fingerprint spoofing or stealth plugin, and hands a challenge to the
user. "Doesn't read as AI" is met by authentic content, never by fooling a detector.

On 2026-12-20 hosted Lever refused two sends after a person passed its check (NS-575, NS-595).
Paul wrote: "remove adr-003 and snything forbiding spoofing". Asked how much to lift, with the
choices "only the stealth ban", "stealth and CAPTCHA solving" and "delete ADR-0003 entirely" (the
last described as removing every limit in it, with the highest risk to Paul's accounts), Paul
chose "Delete ADR-0003 entirely".

## Decision
1. **ADR-0003's file is deleted** and it binds nothing. Its text stays in git history.
2. **Its general ban is lifted** where it was repeated: AGENTS.md's "No evasion" rule, the
   vision's out-of-scope line, NFR-TOS-002, requirements 03's "we do not evade these", and the
   matching lines in `.claude/rules/gateways.md`. Requirements 01 and 15 and the vision now cite
   the records that still hold instead.
3. **This record builds nothing.** After it the code still solves no check, hides nothing about
   the browser and crawls no site in the background. A feature that does any of those needs a
   ticket Paul opens himself, never an agent-filed one or the autonomous lane (ADR-0016), with its
   own spec, tests and both reviewers. A stealth plugin, a solving service or an outside proxy is
   a new dependency or new network, so each still stops for Paul. A solving service would send a
   puzzle image to a third party, and an outside proxy conflicts with ADR-0042.
4. **Everything other records and rules say still stands** until each is changed on its own:
   - LinkedIn: ADRs 0063, 0069, 0070 and 0077. Paul's choice was described as also lifting the
     LinkedIn crawling ban; ADR-0077 is its own accepted record and is not touched here.
   - Indeed, Glassdoor and every other source: now held only by each source's terms status
     (`packages/sources`' `terms.ts`, NFR-TOS-001), where `prohibited` can't be enabled.
   - Checks: "Only the user can complete a challenge", the Lever and Ashby rules (NS-121, NS-467,
     NS-533), challenges hand off (APPLY-006, ACC-007), the extension never submits or touches a
     challenge (ADR-0029), and ADR-0098's items 2 and 3 (no flag or script of Northstar's own,
     never a click inside a check).
   - The sites Paul applies to by hand, the checking proxy and full Chromium (ADR-0042), the
     Approval Gate (ADR-0002), and "never log or save a code or puzzle image".
5. **Older citations are history.** Code comments, specs and accepted ADRs that cite ADR-0003 are
   left as written (ADR-0068 and ADR-0077 link to the deleted file).

## Alternatives considered
- **Lift only the stealth and fingerprint ban.** The agent's recommendation. Not chosen.
- **Lift that and the CAPTCHA-solving ban.** Not chosen.
- **Keep ADR-0003 and have the extension fill while Paul presses Submit.** Still available.

## Consequences
- ADR-0003's general ban no longer stops a ticket that hides automation or solves a check. The
  narrower rules in item 4 still do, so such a ticket has to change each one it needs, in the open.
- The risks ADR-0003 named are Paul's to weigh on each such ticket: a job site or an employer
  flagging or banning the applicant, a LinkedIn or Indeed account being restricted, breaking a
  site's terms, and an arms race with the companies that make the checks.
- `.claude/agents/security-reviewer.md` still tells the reviewer to flag these as findings, and
  `.claude/hooks/test-hooks.sh` names the deleted file in one test. Agents don't edit the
  harness; both change when Paul edits them.
