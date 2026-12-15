# NS-450: Continue the first incomplete setup step

Status: implementing
Issue: #1098 (Parent: #794)
Requirements: UX-010, UX-013, UX-018, UX-019
Rules: ADR-0016, ADR-0018, ADR-0058, .claude/rules/web.md

## Why
A pilot tester reports that Finish setting up does nothing. Activity links to
#get-started inside a closed Setup & notifications disclosure. The action should
open the first unfinished form directly, for a professional in any industry.

## Behavior
Use the existing ordered setup checklist as the destination source. Keep the
Reconnect Gmail and Calendar label. Keep required setup help outside collapsed sections so a
note-only step (Claude key) has visible instructions and a reachable fragment.
Server setup facts remain authoritative; saving a form and returning to Activity
advances the action to the next unfinished item. No local completion flags.

## Acceptance criteria
- [ ] Every incomplete page step links to its existing form or Status.
- [ ] Completing resume/contact/answers/preferences advances the next action.
- [ ] Missing Claude key instructions are visible and reachable.
- [ ] Optional, completed, and unreadable setup preserve current priority behavior.
- [ ] Targeted regression tests and a browser click check pass.
- [ ] Full lint, typecheck, test, build, hooks and eval verification pass.

## Plan and scope
Update src/setup.ts and src/today.ts to reuse canonical destinations; update
Activity's setup layout to expose required help. Update the README and web rules to document it. Add focused routing/state
and rendered-page regression tests. No changes to preference form implementation,
API schemas, persistence, approval rules, submission, or credentials.

## Failure modes
Unreadable setup retains the existing retry UI and does not guess completion.
A note-only step stays on Activity with visible instructions. Existing settings
forms own validation and save failures; this change never marks them complete.

## Observability
No writes or new events. Existing setup reads and settings writes are unchanged.

## Open questions
None; parent agent approved the scoped plan under the existing user authorization.
