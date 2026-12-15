# ADR-0063 — LinkedIn job alerts through read-only Gmail

Proposed for SRC-004–006, SRC-010 and INB-001–002, INB-011.

## Decision

Use the Gmail reader from ADR-0040 and the channel observations from ADR-0060.
The scheduled inbox pass and manual inbox command run a separate search for
the alert sender over the last 30 days. A pass examines up to 20 unseen messages.
This search has its own receipts and leaves the application-mail cursor alone.

Check the exact sender address, Gmail authentication for linkedin.com, delivery
to the connected mailbox, labels and receive time before reading the body. Repeat
these checks on the full message. The ordinary mail linker skips this sender even
if the subject sounds like a status change. Parse the English plain-text cards
locally. Never dereference a link, submit a form or send alert content to a model.

Migration 0172 stores a candidate-scoped SHA-256 digest of each message ID, time
and card count. A negative count marks an ignored delivery and zero means a
verified message had no recognized cards. One transaction records the receipt
and its leads. Store each numeric posting ID once per candidate with its title,
company, location, latest observation and optional employer job reference.
No Gmail body, address, subject, tracking URL or token goes into either table.
The 30 days limit search and reporting. Older records stay in the local database.

## Discovery and matching

Use unresolved employer names to prioritize matching ATS board names already
found in the daily Common Crawl index. No mail-derived network destinations.
The normal switch, breaker, watch history, preferences and caps still apply.
A company absent from that index may require a manually added watch.

Each enabled inbox pass checks unresolved leads against ready, open jobs
observed directly on an employer board. Require a unique normalized company,
role and compatible location. A match adds feed evidence transactionally and
leaves the job, fit score and application untouched. This is a heuristic.
Two otherwise identical openings stay unresolved if both are present. No email
alone can establish employer evidence, change liveness or initiate an application.

## Failure and recovery

Pause job feeds to stop new alert reads and discovery prioritization. Pausing
scheduled Google reads stops the worker's Gmail access. Incomplete imports
retry on later passes. The worker reports failures under the alerts step of
Google reads. Unrecognized cards are skipped. To roll back, revert the code
and retain the additive tables. Historical feed evidence remains.
