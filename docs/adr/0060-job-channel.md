# ADR-0060 — Record employer and feed observations separately from links

Status: Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed for SRC-005, SRC-006 and SRC-010

A job can appear in an employer listing and a feed with exactly the same URL.
The existing unique URL and posting ID constraints correctly save it once. Counting
links cannot answer which channels published it.

Migration 0170 records the first observation of each job in each channel. The poller
batches observations per board, including known links. A failed write fails the poll
and can be retried on the next read. There is no historical backfill from URLs.
Hacker News and configured feeds count as feed observations. Direct-only search
requires a watched ATS observation and excludes any job with a feed observation.
This is a historical signal across configured sources. Removing a watch does not
erase the observation. Manual captures alone provide no channel evidence.

Structured feeds provide expiry dates when available. Use the earlier of validThrough
and 90 days after publication. Among dated copies keep the latest deadline so one
old copy cannot shorten an extension. A date without a time runs through UTC day end.
An undated row with no deadline adds no expiry. Expiry removes feed-only matches from
scoring and active search without writing a closure to the application history.
Employer evidence leaves closure to the existing ATS checks. A feed disappearing
or dropping an item is never proof of closure.

Keep Northstar's one-board-at-a-time lease and shared deduplication index. The two
channels use the same scheduler. A multi-tenant web-scale index would need different
storage and scheduling. No new service or subscription is enabled.
