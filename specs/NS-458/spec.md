# NS-458 · Suggest likely reposts from local job details

## Issue #1119 follow-up

Compare recent roles with existing applications before scoring. Offer one clear match for user review. Never merge based on the local score. Preserve dismissals and application history across detectors.

### Plan and verification

Migration 0184 separates local suggestions from embedding provenance while maintaining one record per pair across detectors. The candidate-scoped pass caps comparisons and skips crowded employer groups. No additional network requests.

50 synthetic pairs with embeddings off, cross-profession cases, both Jobs actions in offline Chromium against a simulated endpoint, and PGlite checks of both decisions with candidate isolation. See evals/job-embed/local-report.md.
