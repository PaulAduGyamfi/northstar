# ADR-0049 — The general form filler may upload Paul's cover letter where a form requires one

**Status:** Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed · **Date:** 2026-12-10

Amends ADR-0034 item 4, for the cover letter only. NS-390 (#816) builds it. Paul, relayed by the
orchestrator on 2026-12-10: "give all agents my yes to everything that needs my approval".

## Context
ADR-0034 item 4 lets a general-filler file field take only `file:resume`: "No other file is ever
uploaded, so any other required file field stops." So a career site's form with a required cover
letter upload stops for good (`cover_letter`), even after Paul added his own letter in Settings
(NS-390 slice 2a).

The Greenhouse path already sends that letter where a form requires one (NS-390 slice 2b-2), from
storage and through the Gate. The orchestrator asked for the general filler to do the same, with the
letter resolved from storage only, so it counts as `new` (2026-12-10).

## Decision
1. A general filler package may name one more file, `coverLetter` (a `PackageFile`: the SHA-256 of
   a stored PDF and a name), with the value key `file:cover_letter`
   (`GenericApplicationPackage`, `packages/domain`). It is present exactly when one first-page field
   takes it, at most one field takes it, and no later-page value may. Absent, a package hashes as
   before.
2. Which file a box asks for is one rule, `isResumeLabel` and `isCoverLetterLabel`
   (`packages/domain`, `file-labels.ts`): each by its own words, and a label naming both
   ("Resume or cover letter") is neither, so it stops. The producer's map (`codePicks`,
   `checkFieldMap`) gives the letter only to a required box whose label names a cover letter; an
   optional one stays empty, as on Greenhouse.
3. The letter is only what `readPackageInputs` gives as `coverLetterSha256`: Paul's current letter,
   else the one Northstar drafted for this application (slice 3). The Gate
   (`deriveGenericPackage`, `packages/db`) takes it only when it is that SHA-256 now and its name
   is `coverLetterFileName(contact)`, and it reads each file box's label itself by the rule in item
   2 (the resume included). Every value stays `new`, so no rule approves such a package.
4. `submitGeneric` (`packages/gateways`) reads the letter by its hash and re-hashes it before the
   claim (`FileChanged: coverLetter`), and uploads it as `coverLetterFileName(contact)`, never the
   package's string.
5. To approve sees it: `packagesWithCoverLetter` and `readPackageCoverLetter` read generic packages
   too, so the card says a letter goes, "Show the cover letter" serves it, and `letter_changed`,
   `approve_alone_letter` and `read_letter_first` hold as for any package.
6. Every other required file field still stops (`file_upload`). The `form-map` route's menu (item
   3) stays resume-only.

## Alternatives considered
- Keep item 4 as it is: a career site that requires a cover letter never gets an application from
  Northstar, even with Paul's letter on file. The orchestrator asked for this not to stay so.
- Upload the letter into any file box the producer picks: refused. The Gate must read the box's
  label itself, so no producer can put Paul's letter into a "Portfolio" or "Transcript" box.
- Send the letter on later pages too: refused. Paul approves the page he sees; a later page's box
  isn't on it.

## Consequences
- Fewer general-filler applications stop at a required cover letter.
- A second file now leaves for an employer's site under the same approval, so the card must say so
  and serve it; it does through the shared letter readers.
- The label rule moved into `packages/domain`; the producer and the Gate must keep using that one
  copy.
- Since #816 a drafted letter covers a general filler form too (`letterWanted` reads its stored
  page by the map's own rule), so such a form stops only when drafting is off or gives up.
