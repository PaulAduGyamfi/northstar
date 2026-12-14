# Roadmap

The phases below describe product goals. Work has landed across several phases. A phase's exit criteria still need separate evidence. See [GitHub Issues](https://github.com/PaulAduGyamfi/northstar/issues) for outstanding work and the [runbook](runbooks/beta.md) for features you can use now.

## Current beta

- **Setup and infrastructure.** The TypeScript workspace, CI, LLM gateway, event feed and local launcher are in place. Compose defines Postgres with pgvector, Temporal, SeaweedFS and Grafana LGTM.
- **Interface.** [Daylight](../DESIGN.md) replaced the [earlier concepts](design/README.md). Activity highlights decisions and fresh matches. Jobs hosts the scan controls. Applications tracks work and outcomes.
- **Applications.** The Approval Gate supports review and automatic rules. Submission support varies by site. A site that supplies jobs may still require a manual application.
- **Inbox and interviews.** Optional Google grants enable scheduled reads, approved Gmail drafts and interview prep on Northstar's calendar. The user sends email.
- **Career DNA and Grow.** The private report compares levels over time and shows job requirements and evidence gaps. The user can turn a suggestion into a growth track, plan a week and record progress.

## P0 — Foundations
- [x] Requirements, architecture and decision records
- [x] Original clickable prototypes and a UX-002 test protocol
- [x] Web design guide, tokens and component rules
- [x] Monorepo scaffold, local services, CI, model gateway and event feed
- [ ] Review remaining [open questions](open-questions.md) before expanding access or adding paid services

## P1 — Core loop: "paste a link, get an application"
- Candidate Profile Graph import + guided story interview (CPG-*)
- Resume audit (AUD-001/002)
- Link ingest + extension capture (SRC-001/002); ATS board polling for a starter watchlist (SRC-003)
- Scoring with evidence (MAT-001..003)
- Tailoring with provenance + diff + pre-send score (TLR-*)
- Answer bank + voice profile v1 (ANS-001..008)
- Apply Gateway: Greenhouse, Lever, Ashby adapters + human handoff (APPLY-001..010)
- Approval queue + activity feed + run inspector (APR-*, OBS-*)
- Gmail read + pipeline linking with origin attribution: tagged applicant address, deterministic matching, origin labels in Gmail (INB-001 read, INB-002, INB-004 link, INB-007…012, VER-007)
- **Exit:** 20 real applications submitted with ≤ 1 click each; every one traceable end-to-end, and every reply lands on the right application marked "Started by Northstar".

## P2 — Inbox, pipeline, interviews, growth
- Gmail triage, type labels, status updates from email, recruiter grading, reply drafts, unified inbox view (INB-003, INB-004 status, INB-005, INB-006, RPL-*, REC-*)
- Applications dashboard and Activity (DSH-*)
- Calendar + interview workflow + prep briefs (CAL-*)
- Growth tracker with weekly planner and balance rules (GRW-001..007)
- Workday + SmartRecruiters adapters; liveness checks
- **Exit:** you stop opening Gmail to manage the search; weekly plan lands on your calendar.

## P3 — Reach
- Outreach: people + contact discovery, warm-path, drafts, sequencing (OUT-*)
- Profile scanner, grade, fix drafts, footprint checklist (PRF-*, GRD-*, VIS-*)
- Skill-gap loop + proof-of-work flywheel (GRW-008/009)
- Private Career DNA report and history (DNA-001…006, DNA-008). Public sharing (DNA-007) remains deferred.
- **Exit:** profile grade baseline → +20; first inbound recruiter attributable to changes.

## P4 — Compounding
- Outcome analytics and variant recommendations; score calibration
- Speed mode for dream companies; hidden-job signals
- Broader ATS coverage; mobile polish; optional multi-tenant
- Free public Career DNA launch and introductions (DNA-009/010, needs Q-02)
