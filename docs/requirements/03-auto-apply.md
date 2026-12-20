# 03 — Auto-Apply
Covers user asks **#1** (auto apply based on resume) and **#2** (answers that don't read as AI; reuse saved answers).

## Goal
Minimize clicks for routine applications and explain each request for review. Adapter coverage below is a delivery target. A board can supply jobs before Northstar supports applying there.

**Approval and sending have separate controls.** Change **Account → Sending without asking → Applications made only from your details** to adjust future automatic approvals. To pause execution, open **More → Status → Pause or resume → Sending applications**.

## How "doesn't read as AI" is handled (confirmed by product owner 2026-11-24)
The goal is **answers that don't read as AI-written** (meaning 1 below). "AI detection" has two meanings; we treat them differently on purpose:

1. **Content that reads as AI-written** — *in scope.* Solved by grounding every answer in the user's real stories and their measured writing style (04, VOICE-*), reusing human-approved answers, and learning from the user's edits. Authentic content is the durable fix; a "humanizer" that rewrites text to fool detectors is not, and recruiters increasingly screen for generic content anyway.
2. **Anti-bot / anti-automation controls** (CAPTCHAs, bot fingerprinting, rate limits) — today we submit through ATS-native forms at human pace or the user's own browser session, and hand off to the user when a challenge appears. The rule that forbade evading these controls (ADR-0003) was removed by Paul on 2026-12-20 (ADR-0099); nothing evades them until a ticket builds it. Getting flagged as a bot by an employer's ATS is still worse than a slower apply.

## Requirements

| ID | Pri | Phase | Requirement |
|---|---|---|---|
| APPLY-001 | M | P1 | **Application package.** For each queued job, assemble: tailored resume (02), cover letter if required, answers to all form questions (04), and a field map. Package is a reviewable object before submission. |
| APPLY-002 | M | P1 | **ATS adapters.** Deterministic form-fill adapters for Greenhouse, Lever, Ashby (P1); Workday, SmartRecruiters, iCIMS, Workable (P2+). Adapters detect fields, map to profile/answers, upload files, submit, and capture the confirmation page. |
| APPLY-003 | M | P1 | **Generic forms.** Check field mappings against the actual labels and approved values. User-created rules require a known adapter and a previously seen form. The built-in profile-only rule can cover a new form under [ADR-0050](../adr/0050-send-applications-built-only-from-pauls-own-details.md). |
| APPLY-004 | M | P1 | **Approval policies.** **Your profile only** is on by default for up to 25 eligible applications a day. It covers saved details, personally approved answers and permitted files. Account creation, sign-in, accepting terms, a reworded resume, a drafted letter or a rule-banked answer require review. Packages outside all applicable rules wait in **To approve**. |
| APPLY-005 | M | P1 | **Batch approval.** Approve eligible packages together in **More → To approve**. Keep packages requiring individual review out of the batch. Allow two minutes to undo an approval before execution. |
| APPLY-006 | M | P1 | **Human handoff.** Pause when a challenge, login or unexpected page needs the user. Link to the application and explain what to do. For supported Ashby and hosted Lever checks after Submit, let the signed-in user act in the existing browser session. On supported pages the user can grant the extension one-time access to prefill approved values and complete the submission themselves. |
| APPLY-007 | M | P1 | **Human-paced execution.** Submissions run at realistic pacing, one at a time per ATS domain, with daily caps (configurable; default 25/day) to protect the user's reputation and inboxes. |
| APPLY-008 | M | P1 | **Proof of submission.** Link confirmation evidence to the application, package version and submission time. Show available proof on the timeline. After live Ashby or Lever verification retain only the receipt excerpt in place of page HTML and screenshots to exclude private data ([ADR-0061](../adr/0061-live-ashby-verification.md)). For the general filler, a successful network response alone is insufficient. After pressing Submit without proof, retain the press and hand off as `no_confirmation`. Distinguish `validation_failed` from `unconfirmed` and never retry blindly. See [ADR-0059](../adr/0059-ashby-post-click-diagnostics.md). |
| APPLY-009 | M | P1 | **Idempotency.** Never apply to the same requisition twice; detect duplicates across sources and reposts. |
| APPLY-010 | M | P1 | **Account credentials.** Keep automated sign-in credentials in the encrypted vault. Password-manager mirroring is deferred. See [Accounts and verification](15-accounts-and-verification.md). |
| APPLY-011 | S | P2 | **Kill switch.** One toggle pauses all submissions immediately (ApplyASAP parity). |
| APPLY-012 | S | P2 | **EEO / sensitive fields** (gender, race, veteran, disability, sponsorship, salary expectation) are answered only from explicit user settings, never inferred. |
| APPLY-013 | C | P3 | **Speed mode.** For "dream company" watchlist entries, auto-prepare a package within minutes of a posting appearing and push a high-priority 1-click approval notification. |

## Statuses (application state machine)
`discovered → scored → queued → package_ready → awaiting_approval → submitting → (needs_human) → submitted → confirmed → in_process(screen/onsite/…) → offer | rejected | withdrawn | ghosted`

Three moves sit off this line, each by Paul only (`packages/domain`'s `nextStatus` holds the full
table): `needs_human → queued` after he finished a job site's account step (NS-322), and
`queued → submitted` after a manual submission on a site Northstar never opens (NS-393).
A third (NS-417, Paul's choice on #993) undoes his own "Remove from queue":
`withdrawn → queued`, only while the application's newest move is that removal of his. Withdrawn
stays an ending for everything else.

Every transition emits an event (OBS-001).

## Acceptance criteria (selected)
- **APPLY-005:** Approving a batch records decisions only for eligible items. Each remains undoable for two minutes. Opening a notification never approves a batch.
- **APPLY-006:** Show a supported post-submit Ashby or Lever check to the signed-in user within 10 s. Allow up to two minutes total for the puzzle and, on Ashby, the email code. Require the site receipt for success. Unsupported or unresolved challenges produce a `needs_human` item with the next action. Never repeat Submit to complete verification. Prefilling a supported form requires an explicit grant.
- **APPLY-009:** Re-ingesting a job already applied to never triggers a second submission.
