# ADR acceptance batch, December 2026

For Paul, so he can accept shipped decisions in one pass (NS-474, #1195; updated by NS-500, #1258). No ADR's status was
changed for this list. An accepted ADR needs Paul's own word (ADR-0016), so each status line stays
as it is until he answers.

Counted on `main` on 2026-12-18 from each file's status line.

## The count

79 ADR files in `docs/adr/`, not counting this list (0072 has two files, `0072-` and `0072a-`).

| Status | Count |
|---|---|
| Accepted | 61 |
| Proposed | 14 |
| Rejected | 1 (0027, Gmail labels) |
| No status line | 3 |
| **Total** | **79** |

The status line is written five ways:

| Format | Files |
|---|---|
| `**Status:** Accepted · **Date:** …` | 55 |
| `Status: …` (plain, such as `Status: Accepted`) | 8 |
| A first line that starts with the status (`Accepted for NS-431.`) | 12 |
| `Status — Proposed` | 1 (0061) |
| No status line | 3 (0066, 0067, 0075) |

## Ready to accept: the code is merged

Each of these reads Proposed, or has no status line, but its decision is built and on `main`.

| ADR | Decision | Status line now | Merged in | Where it lives |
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

## Needs a decision, not just a yes

| ADR | Decision | What is built | What to decide |
|---|---|---|---|
| 0008 | Observability stack, OpenTelemetry first | Partly. The local Grafana LGTM container (`docker-compose.yml`) and in-process spans through `@opentelemetry/api` across the apps. | Not built: no exporter or SDK sends the spans to that container, no Temporal OpenTelemetry interceptors, no error tracker, and no `ops/` folder of dashboards or alerts. Accept it as the direction, or narrow it to what is built. |
| 0045 | Obsidian dark look and three-tab dock | Partly, and partly replaced. Tailwind on the tokens, bundled Inter, `src/ui.tsx` and `src/segmented.tsx` remain. Its PR was #757 (NS-366); on `main` its files arrived with #768. | ADR-0058 (Daylight, #1066) replaced its visual decisions, and the navigation is now five tabs. Mark it superseded by 0058 rather than accepted, once 0058 itself is accepted. |

## Notes

- The three files with no status line (0066, 0067, 0075) are built. When Paul accepts them, adding a
  `**Status:** Accepted` line brings them in line with the rest.
- 0068 and 0069 still read Accepted. When Paul accepts 0077, 0068 is superseded by it, and so are
  the parts of 0069 and 0070 that used its background request; their status lines say so only once
  he does.
- 0076 (model tiers) was accepted by Paul on 2026-12-17, so it isn't listed.
- Two files share number 0072 (`0072-calendar-and-press-evidence.md` and
  `0072a-web-browser-tests.md`). Both are Accepted, so nothing to decide here.
