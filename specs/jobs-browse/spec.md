# Browse jobs

This change covers SRC-005, SRC-013, UX-014 and UX-019. It follows ADR-0060
for employer board coverage and the web rules for accessible controls.

## Why

Long searches need a direct way to reach a specific page. Sorting a single
page would leave better matches hidden further down the list. A separate saved
list repeated jobs on every page and left saves out of search and page counts.

## Behavior

Use the existing 25 rows per page. Offer first, nearby and last numbers, previous
and next links and a numeric field at both ends of the list. Show the current page
with a white number on indigo glass and expose it to screen readers. Animate the
glass and reflection once when the page changes. Keep the digits still, respect
reduced motion and use an outline in forced colors.
Show matches from the loaded jobs on each edit. Group rapid edits into a single
read across the full view. Keep the search field focused, preserve its caret and
replace the current URL so Back restores a search without stepping through letters.
Keep the default recommendation order and the existing role and view constraints.

## Acceptance criteria

- [x] Combine saves, incomplete postings, recent strong matches and usable LinkedIn
  alerts in **For you** before pagination. Count a linked job once. Keep saved
  postings even when old, unscored or closed. Only prepare eligible jobs.
- [x] Label explicit saves **Saved by you** and LinkedIn jobs **LinkedIn**. Allow
  both on one row. Show the fit grade once with its evidence. Keep draft editing,
  removal and links to existing applications in the same list.
- [x] Filter by either source and jump from **See it in Jobs** to the correct page.
  Release that target when the user searches, sorts, filters or changes pages.
- [x] Search titles, companies and locations across the selected view. Apply source,
  work type, score and recency filters before counting and slicing results.
- [x] Narrow results from the first character without submitting the form. Keep
  matching rows visible on backspace and restore the unsearched page when available
  on clear. Preserve the current filters and sort order.
- [x] Supersede older requests, including scan refreshes, and ignore late responses.
  Show an empty result only after the full search finishes.
- [x] Sort by fit, time or company. Use posting time when known, otherwise the
  first sighting or alert time. Preserve choices across pages and scan updates.
- [x] Start at page one after changing a selection. Keep old direct and fresh links.
  Explain the employer-only rule next to the source selector. Exclude the
  Unscored option when a view only shows graded jobs.
- [x] Hide pagination for zero or one page. Offer a way to clear an empty search.
- [x] Allow keyboard navigation and keep controls within the screen on phones
  in both themes. Respect reduced motion.

## Failure modes

An invalid page falls back to page one or the last available page. Invalid filters
are omitted by the web client and rejected by the API. A failed live refresh
keeps visible rows and offers a retry.

## Observability and scope

Reuse the existing jobs read and scan progress. Preserve application priority,
saved preferences, save and removal history and approval rules. Keep the bounded
`added` response for clients that do not request a paginated view.
