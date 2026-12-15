Parent: #794

Expose separate Google read and draft/prep write permissions on Status, Inbox and Interviews. Show unknown, missing, broken and allowed states and waiting approved-work counts; allowed access must not imply a running worker. Use existing grants only and precise Settings links, no prompt on page load. Requirements UX-014, INB-001, INT-001; ADR-0040/0052. Target web shared Google integration and three pages; targeted tests then full repo CI.

## Daily workflow follow-up (UX-014, UX-019, RES-008)

Show approved draft and prep counts alongside the controls for pauses affecting them.
Distinguish write access, the shared background process, and each writer's latest run.
An unreadable or late check cannot establish that work stopped. Keep the existing reason
and approval requirements. Review's unknown badge should explain failures and retry the
read without repeating a decision. Never send exception text or private details to the badge.
