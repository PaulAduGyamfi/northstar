# NS-306: Build Career DNA after a resume is added in the app

Status: approved (autonomous lane, ADR-0016; parent #493, issue #533)
Requirements: DNA-008 (report history), CPG-001 (resume import), UX-001 (first run)
Rules that apply: `.claude/rules/web.md`, `.claude/rules/tests.md`, ADR-0007

## Why
A resume added in the app (NS-299) is imported the same way as `profile import-resume`, but only
the command rebuilds the Career DNA report afterwards. A beta user who adds a resume in the app
gets no Career DNA.

## Behavior
- `@northstar/profile` exports `refreshCareerDna` and `CareerDnaStorePorts`, the same function the
  CLI's `refreshAfterChange` runs.
- `POST /profile/resume` takes an optional `refreshCareerDna` port. After an `added` import it runs
  it once:
  - The report is rebuilt and saved, or found unchanged, or there is no profile to rebuild: the
    answer is `added` as before.
  - The refresh is refused (its check failed, or saving failed) or throws: the answer is still
    `added`, with `careerDnaLater: true`. The error's class only goes on the span; nothing else.
  - An `unchanged` upload (the same resume again) refreshes too, with the same answer rules, so
    adding the resume again brings back a report an earlier rebuild missed (the reviewer's catch:
    the page tells the person to do exactly that). A rebuild that finds nothing new stores nothing.
    `unreadable` and `not_matched` uploads don't refresh.
- `bin.ts` binds the port to `refreshCareerDna` over the same `packages/db` readers as the CLI
  (resume import, thesis profile, stories, LinkedIn and site atoms, report history, save).
- The web app adds one line to "Added: …" when `careerDnaLater` is set: "Your Career DNA will
  update the next time you add your resume." (`resumeResultWords`).

## Acceptance criteria
- [ ] API: an added resume runs the refresh once and answers without `careerDnaLater`; the test
      fails without the call.
- [ ] API: a refresh that throws, or is refused, still answers `added` with `careerDnaLater: true`,
      and no error text.
- [ ] API: the same resume again refreshes too (and says later when that fails); an unreadable or
      unmatched one doesn't.
- [ ] Web: the extra line's words, and none of #494's banned words.

## Failure modes
A refresh that fails leaves the import stored (it already is) and the old report in place; the
next added resume, `profile dna` or an approved story rebuilds it.

## Observability
The report's existing `career_dna_report` version and feed line ("Updated your Career DNA
report"); `northstar.resume.career_dna` on the request span (`updated`, `later`).

## Out of scope
Refreshing after other in-app changes (LinkedIn, site, stories in the app don't exist yet).
