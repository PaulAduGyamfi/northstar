# ADR-0063 — LinkedIn job alerts through read-only Gmail

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed for SRC-004–006, SRC-010 and INB-001–002, INB-011.

## Decision

Use the Gmail reader from ADR-0040 and the channel observations from ADR-0060.
The scheduled inbox pass and manual inbox command run a separate search for
the alert sender over the last 30 days. A pass examines up to 20 messages,
giving new deliveries priority over previously missed cards.
This search has its own receipts and leaves the application-mail cursor alone.

Check the exact sender address, Gmail authentication for linkedin.com, delivery
to the connected mailbox, labels and receive time before reading the body. Repeat
these checks on the full message. The ordinary mail linker skips this sender even
if the subject sounds like a status change. Parse the English plain-text cards
locally, allowing recognized hiring badges after the location. The alert reader
accepts Gmail's quoted eight-character base64 signature prefix only as the final
`header.b` property of a DKIM pass. It still rejects quoted envelope addresses
and requires an authenticated domain. Never dereference a link, submit a form
or send alert content to a model.

Migration 0172 stores a candidate-scoped SHA-256 digest of each message ID, time
and card count. A negative count marks an ignored delivery and zero means a
verified message had no recognized cards. One transaction records the receipt
and its leads. Store each numeric posting ID once per candidate with its title,
company, location, latest observation and optional employer job reference.
No Gmail body, address, subject, tracking URL or token goes into either table.
The 30 days limit search and reporting. Older records stay in the local database.

The current reader hashes the original digest again with a version prefix.
Within the same 30-day search, it rechecks each old receipt once, including
ignored deliveries and partially parsed messages. Both header and full-message
checks apply again. The transaction replaces the previous digest in place and
records recovered cards without counting a message twice or changing the
original observation time. A failed transaction leaves the old receipt available
for the next pass.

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

## Live results and employer links

The manual scan checks each newly saved card against an index of open employer
jobs and reconciles again at the end. The existing two-second status check
includes a count of the owner's saved 30-day listings. The signed-in Recent
view reads its current page on progress. It interleaves alerts in order of
receipt with ranked employer jobs before pagination. A linked job appears
once. Email-only rows have no application action or grade. The direct-only
and scored views keep their existing filters.

A user can save a destination with **Add company link** or capture it with
**Save this job**. Migration 0177 adds a nullable `employer_url` for this
explicit input. The mail writer selects only the four normalized card fields.
A user-pasted destination is a bookmark. Only a successful job capture or a
unique employer match can link an alert to a job.

Use the visible, unambiguous **Apply on company website** action on the selected
posting. Decode the destination of a LinkedIn safety link once and discard the
wrapper. Validate the HTTPS destination in the extension and API. Never load
a LinkedIn page automatically. Ordinary capture rules still govern public
job-site reads. For historical LinkedIn jobs, one unambiguous company source
can replace the displayed link while preserving the original stored identity.

## Failure and recovery

Pause job feeds to stop new alert reads and discovery prioritization. Pausing
scheduled Google reads stops the worker's Gmail access. Incomplete imports
retry on later passes. The worker reports failures under the alerts step of
Google reads. Unrecognized cards are skipped. For a rollback, pause job feeds
before reverting the reader. A reader that only knows the old digests could
count the same messages again. Historical feed evidence remains.
