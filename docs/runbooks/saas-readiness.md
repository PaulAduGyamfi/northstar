# Hosted pilot decision sheet

**2026-12-18 · Local beta · Owner review pending**

[Phase 1](https://github.com/PaulAduGyamfi/northstar/issues/1191) closed with all nine
children merged. Keep the pilot single-user while designing account isolation. The
[API](../../apps/api/src/bin.ts) resolves the owner through `soleCandidate` and caches
that result. Serving two customers from that process would require a different identity
boundary. A second sign-in alone would leave the same owner selected.

## Decisions before a second account

These are recommendations. A checked item should have a dated decision and evidence
in the relevant issue or ADR. This sheet grants no authority to send, buy or publish.

| Decision | Recommended choice | Evidence to collect |
| --- | --- | --- |
| Account isolation | Bind every session, worker operation, credential, attachment and event to the authenticated account. | Two synthetic accounts cannot read, act on or receive one another's jobs, files, approvals or notifications, including after retry and sign-out. |
| First-use approvals | Start new accounts in Review First. Explain each opt-in and leave existing users' choices intact. | Show the first application, draft and calendar event waiting for a decision. Verify pause, revocation and undo before delivery. |
| Public data | Decide repository visibility and historical cleanup separately. | Review prior commits, releases and public issue text for exposure. A current-tree cleanup leaves those copies intact. Keep any proposed rewrite separate and owner-approved. |
| Model budget | Compare a representative month against $0.05 per submitted application. | Record UTC window, calls, submissions, total and ongoing cost. Require at least 20 submissions for an estimate. |
| Job supply | Test licensed career-site data against the existing feed before purchasing. | Record added fresh, relevant openings and overlap across comparable role and location samples. Recheck current terms and cost. |
| Operations | Choose a telemetry backend and define a pilot rollback procedure. | Stop a subsystem from the UI within 10 seconds and verify its Activity entry (RES-008). Demonstrate a worker alert, backup restore and restart without duplicate actions. |

## What Phase 1 actually supports

- **Application delivery.** Greenhouse, Ashby and hosted Lever can send unattended
  when approvals, site policy and safety checks allow it. [NS-488](../../specs/NS-488/spec.md)
  sends supported SmartRecruiters postings to manual submission without extension fill.
  Other supported handoffs depend on site permissions. An approval or browser click
  alone cannot establish receipt.
- **LinkedIn.** The extension can save the open tab on a click. Authenticated Gmail
  alerts still work. [Manual recovery](beta.md#linkedin-job-alerts) can use validated
  employer links. A listing may remain link-only. No background LinkedIn requests.
- **Cost.** [Status](submission-cost.md) estimates the monthly ratio, including work
  spent on jobs never submitted. [NS-480](../cost-model.md) moved ten routes to lower
  tiers under [ADR-0076](../adr/0076-model-tiers-per-route.md). The cover-letter route
  [moved to the mid tier](../../specs/NS-506/cover-letter-mid.md) after prompt v2
  passed all six cases on both [Opus](../../specs/NS-483/spec.md) and
  [Sonnet](../../evals/cover-letter/baseline.json). An offline replay cannot establish
  the live cost target.
- **Source quality.** The [comparison](../../evals/source-coverage/README.md) ships
  with synthetic data. No provider performance follows from those numbers.
  The [terms review](../job-data-apis-terms.md#recommendation) favors Fantastic.jobs
  career-site endpoints only. Check attribution, removal and rediscovery restrictions.
  Adzuna requires a commercial licence for paid use.

## ADR decisions to record

The [December inventory](../adr/acceptance-batch-2026-12.md) counted 79 files,
including both 0072 and 0072a. With 0079 and 0080, the
[snapshot at `8a8bfdbb`](https://github.com/PaulAduGyamfi/northstar/tree/8a8bfdbb130ef45a8578277cd8886b95849cde75/docs/adr)
has 81 decisions. Of those, 61 are accepted, 16 proposed, three have no status
and one was rejected (0027). The table groups all 19 pending entries and leaves
every status unchanged.

| Group | ADRs | Recommended disposition |
| --- | --- | --- |
| Sending scope | [0078](../adr/0078-headless-sending-on-four-job-sites.md) | Accept with the NS-488 clarification. Require receipt evidence before enabling another unattended path. |
| LinkedIn | [0063](../adr/0063-linkedin-email-alerts.md), [0070](../adr/0070-linkedin-recovery.md), [0077](../adr/0077-no-background-linkedin.md) | Accept email ingestion and the background prohibition together. Retain only employer recovery from 0070. Record that 0077 supersedes 0068 and the background portions of 0069 and 0070. |
| Approval defaults | 0050, 0053 | Decide separately for new accounts. These describe local defaults for profile-only applications and fixed-text work. A Gmail draft still requires the user to send it. |
| School and negated questions | [0079](../adr/0079-general-filler-school-and-negated-questions.md) | Verify that an ambiguous school stays blank and that a negated question uses only the user's answer for that application with unchanged wording and choices. |
| Extension access | 0080 | Decide whether to replace the one-time code. Until then, keep the current grant and verify that an extension token alone cannot read an application package. |
| Existing handoffs and grants | 0049, 0051, 0052, 0061 | Review cover-letter uploads, page-bound filling, scoped write grants and human verification together. Document the current sending boundary alongside them. |
| Interface | 0045, 0058 | Accept Daylight first, then record the superseded visual direction in a new decision. |
| Source observations | 0060 | Confirm the distinction between a feed observation and an employer-board observation of the same job. |
| Missing status | 0066, 0067, 0075 | Confirm selected work samples, explicit answer verification for manual batches and setup rechecks separately. |
| Observability | 0008 | Revisit the deployment plan. [Compose](../../docker-compose.yml) runs Postgres and Temporal. The proposed local telemetry stack is absent. |

Before advancing, link the isolation test results, approval walkthrough, operating
cost sample and recovery drill to the pilot decision. Record any remaining gaps
with an owner and a stop condition.
