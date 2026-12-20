# ADR-0094 — Show Paul what the job site answered, always marked as not proof

**Status:** Accepted (Paul, 2026-12-20, with NS-562's plan) · **Date:** 2026-12-19 ·
**Amends:** ADR-0088 item 5 ("The network is a span signal only") · **Builds on:** ADR-0059

## Context
After an unclear send, Paul has to decide whether to apply again. The application looks the same
whether the site refused it or took it. Northstar already reads Ashby's answer as a fixed code, and
knows whether it let a hosted Lever form go out, but ADR-0088 item 5 keeps that signal to spans.

On 2026-12-19 Paul was asked whether the answer may be shown to them, in the terminal and on the
application's page, always marked as not proof. They answered "whatever makes my application #1".
The agent read that as a yes. Paul accepted this record on 2026-12-20, when approving NS-562's plan
("Approve plan and ADR").

## Decision
1. **The answer may be shown to Paul** in the `pnpm start` terminal and on the application's page.
2. **Fixed words from fixed codes only.** Never a URL, status line, header, body or page text.
3. **Every showing says it is not proof** and to look for a receipt or email before applying again.
4. **It says what Northstar saw, never what didn't happen.** "Didn't see the form go out", not
   "nothing was sent": a form can leave after the watching ends.
5. **It still decides nothing.** The verdict, the handoff, Status and retries never read it. The rest
   of ADR-0088 is unchanged.

## Alternatives considered
- **Keep it in spans.** Paul would have to open a trace to learn that a site refused the application.
- **Let a refusal clear the handoff by itself.** The signal can be late or incomplete, so this risks
  a second application.

## Consequences
- A refused application can be noticed and prepared again the same day.
- Paul could mistake "reported success" for proof, which is why item 3 has no exceptions.
- The terminal line ships with NS-553. The application's page needs its own ticket.
