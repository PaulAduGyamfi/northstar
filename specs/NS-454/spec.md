# NS-454 Keep verified resume facts and offer the original file

Issue #1107. CPG-001/002, TLR-001/004/005, UX-014/017. ADR-0004, ADR-0062.

## Goal

A rejected model claim should not make someone reformat a readable file. People
can choose to keep their PDF or DOCX unchanged for applications.

## Plan and acceptance

- In packages/profile, discard the failed extraction. Build a separate candidate
  from supported entries only. Remove ambiguous relationships and check the
  entire result against the untouched text before any write. No empty imports.
  Keep original bytes. In apps/api and apps/web, surface counts of omitted
  details without quoting content. Keep existing retry and review limits.
- Store the signed-in user's choice in packages/db. Enforce original file
  identity during preparation and before sending. In packages/profile skip
  rewording and fitting in original mode. Never change an approved package.
  Explain format limits and show save state in resume settings.
- Test mixed failures, unusable data, no rewrite, file identity, stale versions,
  preference changes, and user feedback. Run targeted checks then workspace CI.
  Use synthetic data and local checks only. No external submissions.
