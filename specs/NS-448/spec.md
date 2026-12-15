# NS-448 — Public GitHub evidence from the extension

Parent: #794. Issue: #1093. DNA-001/004, GRW-005/009.

Add an explicit Sync GitHub project button for the active public GitHub tab. The user supplies their GitHub name once (kept only in extension local settings). This avoids widening the extension token's access to private Northstar profile data. No new Chrome permissions, background GitHub sync, GitHub token, private-page DOM capture, or submission action.

The local API fetches public repository metadata and languages, then at most two recent commits GitHub attributes to the supplied username. Only recognized source-file extensions with additions in those commits supply language evidence. Preserve repo/commit URLs and the supplied identity. Repository popularity, language mix, ownership and forks never imply proficiency; forks are stats-only. The current metadata and attribution result appear on Career DNA, and attributed evidence enters its real evidence reader and refresh path. No source patches, commit messages, names or emails are stored or logged.

Reads stay on api.github.com with bounded response sizes, short deadlines, an hourly request cap, small caches and no credential forwarding. Errors and rate limits are visible. Existing user project removal blocks late sync. Generic GitHub page percentages never become project completion.

Migration 0175 follows NS-444's 0174. Append-only snapshots retain provenance; the active project id supplies stable evidence citation identity. Targeted domain/network/DB/HTTP/extension/UI tests precede full workspace verification, hooks, eval replay and independent code/security review before pinned merge.

The existing versioned DNA rubric stays unchanged: language activity is available as a cited atom
and to role/skill matching, but does not automatically add engineering points or prove proficiency.
Manual project evidence is preserved/merged. A failed report refresh returns `careerDnaLater` after
a durable save; the extension states that the report has not updated. An interrupted response
says the save is uncertain and directs the user to Career DNA before retrying.

## User-selected work samples (DNA-001, GRW-005, GRW-009)

- Offer a session-only way to select an exact GitHub commit or pull request, including one outside the recent sync window. Accept portfolios, case studies, writing and other work samples with the same contribution and skill fields. A description without a link supports private work.
- Treat every entry as self-reported. Never fetch the URL or read private repositories. Keep links out of report text. Existing public GitHub attribution remains a separate source.
- Add or retire a sample through append-only candidate-scoped storage. Prevent duplicate active links, keep stable citation IDs and refresh the report after changes. Preserve prior reports. Never promote samples into resume facts or approvals.
