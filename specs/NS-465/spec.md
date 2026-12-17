# NS-465: Save job links whose posting sits after a list of other jobs, or on any Oracle site

Parent: #794 (fill-only round of NS-459, #1169). Issue: #1181.

## Why

Saving a link answered `not_a_job` for two kinds of page, so nothing was prepared:

1. **A posting after a list of other jobs.** Google's careers posting page has no JobPosting
   data. Its text starts with "Jobs search results, 2,801 jobs matched" and 20 other jobs, so the
   `job-extract` model reads a list of jobs. The page's `<title>` and `og:title` name the job, and
   its heading repeats that name once, with the posting after it.
2. **Oracle sites Northstar doesn't know by name.** Oracle's Candidate Experience page is an
   empty script shell. The posting is in Oracle's public job-detail data, which Northstar read only
   for two listed boards, because that data names no employer (its employer fields are empty).

## What changes

1. `postingFocus` (`packages/sources/src/focus.ts`): the model reads the page's text from the last
   line exactly equal to one of the page's own names (`og:title`, `<title>`, the title without its
   site part, each at least 8 characters) that has at least `MIN_TEXT_AFTER_HEADING` (500)
   characters after it, with the page's title first. No such line: the text as before. Only the
   page's own lines and title are used, found by forward scans of the page's first 256 KiB. The
   cut text is also what is stored as the job's description and what the provenance check reads,
   so text above the heading (a list of other jobs, navigation) is no longer kept. A company named
   only there and not in the title leaves the job a draft.
2. `oracleDetails` reads any Oracle Candidate Experience posting from the public details. A listed
   board keeps its company; any other is saved with no company (a draft). Paul names it through
   Jobs' "Add its title and company", or the existing draft-completion pass (NS-374 item 32)
   fills it with a name the posting's own text states, checked by `checkJobProvenance`. Never a
   guessed employer, never a caller's.

## Not in scope

- Google careers postings stay `by_hand` (NS-393): this only lets their links be saved.
- Oracle's email step is still never pressed by fill-only.

## Tests

- `focus.test.ts`: the cut, a footer repeat ignored, no title, a short title, the site part.
- `ingest.test.ts`: the model gets the cut text; another Oracle site is read with no company.
  Both fail on the old code.
