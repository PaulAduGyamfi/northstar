# NS-594: Flag a personal site with no link-preview image

Status: in progress (autonomous lane, ADR-0016; parent #1257)
Requirements: PRF-003 (title/meta/OG tags), GRD-001, GRD-002
Rules that apply: `.claude/rules/gateways.md` (Paul's own site: home page only, only
`auditSiteHtml` reads it), NFR-SEC-004 (page text is untrusted data), ADR-0016

## Why
When a recruiter shares Paul's site, a page with Open Graph text but no `og:image` shows as a bare
link card. Today the scan calls that page clean, so the grade misses a real, easy fix.

## Behavior
- `auditSiteHtml` reads one more tag from the home page it already has: `og:image`, through the
  existing `meta()` reader. Nothing is fetched, followed or stored beyond the finding code.
- A page with both `og:title` and `og:description` but no non-empty `og:image` gets a new finding,
  `site_no_og_image`, right after where `site_no_open_graph` would sit.
- A page missing the OG text already gets `site_no_open_graph`, whose fix ("add a link preview
  title and summary") comes first; it does not also get `site_no_og_image`. So the finding lists
  for pages with no OG text are unchanged.
- The grade: the 2 discoverability points for link previews are split, 1 for the text
  (`site_no_open_graph`) and 1 for the image (`site_no_og_image`). Discoverability's caps still
  add up to exactly 25, and the site's total stays 16. A page with no preview text rules the image
  finding out (`RULES_OUT`, as no public repos does for repo findings), so its one fix costs both
  points: no preview never grades above a page with the text and no image (1 point).
- Web words: "Add a link preview image, so shared links show a picture of you or your work."

## Acceptance criteria
- [x] A page with OG text but no `og:image` gives `site_no_og_image` (failing test first).
- [x] A page with `og:image` gives no such finding; an empty `content` counts as missing.
- [x] A page with no OG text gives `site_no_open_graph` only, never both.
- [x] The API's site scan asks the site reader exactly once for such a page (no second fetch).
- [x] A page with no preview text loses 2 points, one with only the text 1 (domain test).
- [x] Discoverability caps still sum to 25 (existing test).
- [x] The web has words for the new code (existing "a new code fails until it has words" test).

## Failure modes
None new: one more read of a string already parsed. A huge or malformed page is cut at
`MAX_HTML` as before; a junk `og:image` value is only checked for presence, never fetched.

## Observability
No new events or spans. `profile.scanned` still carries the source, outcome and count only.

## Out of scope
Checking that the image loads, its size or type (that would fetch a second URL), Twitter card
tags, and any page but the home page.

## Decisions made without Paul
- Fire only when the OG text exists, so an empty page shows one link-preview fix, not two.
- Split the existing 2 points 1/1 rather than take a point from another finding.
- The site test's "every part" fixture gains an `og:image` tag (a fixture change, no assertion
  changes).

## Open questions
None.
