# Resolve employer links during Check now

SRC-002, SRC-005, SRC-006, INB-001, UX-014. Extends [live results](../linkedin-live-results/spec.md).

A signed-in Check now click in Jobs or Activity asks the configured Chrome extension to resolve the company's Apply destination for unresolved LinkedIn alerts in the existing 30-day window. Include earlier imports and active LinkedIn jobs saved directly in this window even if Gmail has no new messages. Prefer known open employer matches. Preserve manual captures that precede mail.

- Only a live, user-started run can issue one numeric posting ID at a time. No scheduled LinkedIn access. Stop on interruption, sign-in, verification, a pause or expiry.
- Decode one LinkedIn safety wrapper locally, retain employer parameters and validate the HTTPS destination again on the server. Never click Apply, follow the link, issue an application, or share email text.
- Keep unresolved and Easy Apply listings out of Jobs before pagination. Show progress separately from actionable results and refresh as links arrive.
- Verify in isolated synthetic tests covering browser permissions and the click, API authority, earlier and concurrent imports, hidden rows and interruption.

## Checks and recovery

- Load the rebuilt extension and refresh Northstar. Check a set of synthetic earlier and incoming alerts. The first available company link must appear while Gmail is still running. Check that the full employer job ID survives decoding.
- Confirm an expired posting cannot starve the next one. Leave ambiguous, Easy Apply and interrupted jobs hidden. A new click retries missing links after unseen postings.
- Check interrupted, concurrent and expired requests, wrong posting IDs and tokens, and a sign-out or pause mid-check. The extension must never open a tab during the check.
- Disable the extension to stop LinkedIn visits. Verify that Gmail, board matching and [saved employer checks](../../docs/adr/0070-linkedin-recovery.md) can still run. See [ADR-0068](../../docs/adr/0068-linkedin-company-links.md) and the [setup guide](../../docs/runbooks/beta.md#linkedin-job-alerts).
