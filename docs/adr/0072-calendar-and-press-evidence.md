# Distinguish sign-in attempts and preserve cancellation evidence

Accepted (agent, under ADR-0016). NS-429, #1015.

A calendar cancellation can contain only an event identifier. Match it within the candidate
and store a superseding version for each matching role. Reserve a final cancellation version
even after ten changes. The database requires a matching newer cancellation to retire a prep
request through this path. Preserve history and leave previously inserted calendar blocks to
the user. Recheck the latest detection and time immediately before each new block. A missing
calendar appends a tombstone for the current identifier. It does not trigger an immediate retry.

Oracle's email step consumes a pacing slot. Store that attempt separately from the final
submission marker so it cannot prove that a form went out. Keep old records conservative.
Check the last section and persist the final marker before the actual press. A failed write
prevents the click. Neither ledger provides approval or permission to repeat a send.
