# NS-438 — Removed projects stay removed

Issue #1055. Requirements GRW-001, GRW-005.

Persist a removal marker keyed by candidate and normalized project URL. Automatic snapshots must refuse a removed URL without recreating its project or linked track. Explicit session Add may clear the marker. Serialize all project mutations per candidate inside one transaction, including linked track and check-in writes, so a removal and late sync cannot interleave. Keep historical check-ins. Test normalized URLs, explicit restore, unrelated sync, and both race orderings with synthetic data.
