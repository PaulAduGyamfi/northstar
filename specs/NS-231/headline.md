# NS-231: The approved thesis as Paul's LinkedIn headline

Status: in progress
Requirements: DX-009, GRD-003, PRF-004, VIS-003
Rules that apply: ADR-0003 (no LinkedIn writes), ADR-0004 (no fabrication), issue #245

## Why

DX-009 says the positioning thesis drives the resume summary, the LinkedIn headline, the screen
pitch and outreach. The resume summary uses it since #690. The headline is next: the same sentence
belongs at the top of Paul's LinkedIn profile, so his resume and LinkedIn tell one story (PRF-004).
Northstar never writes to LinkedIn (ADR-0003, GRD-003): Paul copies it by hand, as he already
does for `profile work linkedin`.

## Behavior

- `linkedinHeadline(thesis, profile, asOf)` (`packages/profile`, `thesis-headline.ts`, plain code,
  no model) gives the headline only when the saved thesis still passes `thesisProblems` against the
  current resume import and month, holds no control or hidden character (`INVISIBLE_IN_WORK`), and
  fits LinkedIn's headline limit (`LINKEDIN_HEADLINE_MAX`, 220 characters). The text is the
  approved sentence verbatim: never reworded, cut or added to. Otherwise it says why:
  `unbacked` (a cited line left the resume, or a number or name lost its backing), `hidden` or
  `too_long`.
- The API's `GET /profile/thesis` adds `headline`: `{ status: "ready", text }`,
  `{ status: "stale" }` for any refusal, or `null` with no saved thesis. Never the failing word.
- "Your one-line summary" (`/settings/thesis`) shows a "Your LinkedIn headline" card: the sentence,
  a Copy button, and that Northstar never changes LinkedIn, so Paul pastes it himself. A stale one
  says the summary no longer matches the resume and to save a new one.
- `profile thesis linkedin` prints the same headline for the terminal, or why there is none.

## Acceptance criteria

- [ ] A saved thesis the current resume backs is the headline, word for word.
- [ ] A thesis whose cited line left the resume, or whose number lost its backing, is no headline.
- [ ] A thesis over 220 characters or holding a hidden character is no headline.
- [ ] The page offers Copy only for a ready headline and says nothing is sent to LinkedIn.

## Failure modes

A failed read is the page's existing "can't be read right now". Nothing is stored or sent, so
there is nothing to retry.

## Observability

Nothing new happens: no event (nothing changes), and the thesis never goes into a span.

## Out of scope

The screen pitch and outreach (later parts of #245), headline variants (VIS-003), any LinkedIn
write, and A/B tests of headlines (DX-006).

## Open questions

None.
