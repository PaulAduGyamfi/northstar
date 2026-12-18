# ADR acceptance batch, December 2026

Prepared for Paul so he could accept shipped decisions in one pass (NS-474, #1195; updated by
NS-500, #1258). **Done on 2026-12-18 (NS-535, #1352):** Paul approved the batch ("i aprove
allll", confirmed by him in the agent's session). Every ADR under "Accepted in this batch" now
reads Accepted, ADR-0045 reads Superseded by ADR-0058, and ADR-0008 stays Proposed (below).

Counted on `main` on 2026-12-18 from each file's status line, after the batch and NS-539.

## The count

84 ADR files in `docs/adr/`, not counting this list (0072 has two files, `0072-` and `0072a-`).

| Status | Count |
|---|---|
| Accepted | 80 (0069 and 0070 partly superseded by 0077) |
| Proposed | 1 (0008) |
| Superseded | 2 (0045 by 0058; 0068 by 0077) |
| Rejected | 1 (0027, Gmail labels) |
| **Total** | **84** |

## Accepted in this batch

Each of these read Proposed, or had no status line, while its decision was built and on `main`.
Its status line now starts "Accepted by Paul on 2026-12-18" and keeps the old wording after it.

| ADR | Decision | Status line before | Merged in | Where it lives |
|---|---|---|---|---|
| 0049 | The general filler may upload Paul's cover letter | Proposed | #912, #925 (NS-390) | `packages/domain/src/file-labels.ts`, `packages/db/src/generic-package-approval.ts` |
| 0050 | Send applications built only from Paul's own details | Proposed (decided by Paul) | #973 (NS-407), #990 (NS-416) | `PROFILE_RULE_NAME` in `packages/domain/src/approval.ts` |
| 0051 | Pre-fill a general filler handoff by label | Proposed | #989 (NS-411) | `apps/api/src/prefill.ts`, `readHandoffFill` in `packages/db` |
| 0052 | Stored Google write grant for approved drafts and prep blocks | Proposed (decided by Paul) | #998 (NS-415 slice 1), then its connect and worker slices | `packages/gateways/src/google/writes.ts`, `apps/worker/src/workflows/google-writes.ts` |
| 0053 | Fixed-text queue kinds approved by default | Proposed (decided by Paul) | #1000 (NS-408) | `packages/db/migrations/0158_builtin_kind_rules.sql`, `BUILT_IN_KIND_RULES` in `packages/domain` |
| 0058 | Daylight web interface | Proposed (first line) | #1066 (NS-440) | `apps/web/app/globals.css`, `apps/web/app/workspace.css` |
| 0060 | Job channel: employer board or feed | `Status: proposed` | #1071 (SRC-005) | `packages/db/migrations/0170_job_channel.sql`, `packages/db/src/fit-write.ts` |
| 0061 | Live Ashby human verification | `Status — Proposed` | #1069 (NS-121 follow-up) | `packages/gateways/src/verification.ts`, `apps/api/src/verification.ts`, `apps/web/src/live-verification.tsx` |
| 0063 | LinkedIn job alerts through read-only Gmail | Proposed (first line) | #1076, #1129, #1136 (SRC-005) | `packages/db/migrations/0172_linkedin_alerts.sql`, `packages/db/src/linkedin-alerts.ts` |
| 0066 | Work samples selected by the user | none | #1118 (NS-448, a combined PR) | `apps/api/src/work-samples.ts` |
| 0067 | Explicit verification of reusable answers for manual batches | none | #1118 (a combined PR) | `packages/db/src/answer-locks.ts`, `apps/web/app/approvals/batch-lock.tsx` |
| 0070 | Recover details for existing LinkedIn imports | Proposed (first line) | #1147 (SRC-005) | `apps/api/src/linkedin-recovery.ts`, `apps/api/src/alert-link-scan.ts` |
| 0075 | Guide setup on Activity and recheck jobs after confirmation | none | #1168 (ANS-001, ANS-005, UX-001) | `packages/db/migrations/0185_country_sponsorship.sql`, `apps/api/src/common-answers.ts` |
| 0077 | Nothing loads LinkedIn in the background (supersedes 0068, and the parts of 0069 and 0070 that used its request) | Proposed (first line) | #1210, #1215 (NS-476), #1218 (NS-481) | `apps/api/src/manual-scan.ts`; the extension asks for no `www.linkedin.com` access since 0.6.0 |
| 0078 | Send headless only on job sites with a provable receipt | `Status: Proposed` | #1221 (NS-477), amended by #1234 (NS-488) | `headlessSendSite` in `packages/domain/src/preparable.ts`, `submitGeneric` in `packages/gateways` |

## Not accepted

Paul's approval covered these as the list proposed: 0045 superseded, 0008 left as it is.

| ADR | Decision | What is built | What to decide |
|---|---|---|---|
| 0008 | Observability stack, OpenTelemetry first | Partly. The local Grafana LGTM container (`docker-compose.yml`) and in-process spans through `@opentelemetry/api` across the apps. | Not built: no exporter or SDK sends the spans to that container, no Temporal OpenTelemetry interceptors, no error tracker, and no `ops/` folder of dashboards or alerts. **Left Proposed**, since it is only partly built. Accept it as the direction later, or narrow it to what is built. |
| 0045 | Obsidian dark look and three-tab dock | Partly, and partly replaced. Tailwind on the tokens, bundled Inter, `src/ui.tsx` and `src/segmented.tsx` remain. Its PR was #757 (NS-366); on `main` its files arrived with #768. | ADR-0058 (Daylight, #1066) replaced its visual decisions, and the navigation is now five tabs. **Marked Superseded by ADR-0058** in this batch. |

## Notes

- 0066, 0067 and 0075 had no status line. Each now has a `**Status:** Accepted …` line under its
  title.
- Follow-up NS-539 (#1361), with Paul's yes in the agent's session on 2026-12-18:
  - 0068 reads Superseded by 0077.
  - 0069 and 0070 read partly superseded by 0077, for the parts that used 0068's background
    request.
- 0076 (model tiers) was accepted by Paul on 2026-12-17, so it wasn't listed.
- 0079 and the label-fill ADR were written after this batch was prepared. Paul confirmed in the
  agent's session that his yes covers them ("Yes, accept both"), and NS-539 marked both Accepted.
- Two files shared number 0080. NS-539 renumbered the label-fill one to
  `0086-label-fill-ticks-picks-and-fills-job-dates.md` (first 0084, moved to 0086 because 0084 and 0085 were reserved for other ADRs); `0080-one-click-extension-fill.md` keeps
  0080. There is no 0082: it was renumbered to 0083, and 0083's own text quotes that number.
- Two files share number 0072 (`0072-calendar-and-press-evidence.md` and
  `0072a-web-browser-tests.md`). Both are Accepted.
