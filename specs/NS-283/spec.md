# NS-283: Research Service (company snapshots) and interview prep briefs

Status: approved (autonomous lane, ADR-0016; parent #121, issue #461)
Requirements: CAL-005 (prep brief), CAL-003/004 (prep blocks and reminders link to it), MAT-002
Rules that apply: ADR-0003 (no scraping against terms), ADR-0004 (no fabrication: every line
cites), ADR-0006, NFR-SEC-004 (untrusted text is data), `.claude/rules/db.md`, `tests.md`.

## Why
Prep blocks reach Paul's calendar (NS-241), but there is nothing to prepare with. The
architecture's Research Service (cached company snapshots) and the Prep Coach's briefs don't
exist. A brief must only say what a stored source or Paul's own profile backs.

## Behavior (by slice)

### Slice 1: plain-code snapshot and brief, with their checks (`packages/domain`)
- `buildCompanySnapshot(input)` (`company-snapshot.ts`) takes stored sources only: the company's
  name and its saved jobs (id, title, description, requirements, posting time, closed flag). It
  gives:
  - **about**: up to 2 sentences from a posting's description that name the company, verbatim,
    each citing that job (`job:<id>`);
  - **open roles**: the open jobs' titles, freshest first, at most 10, each citing its job;
  - **stack**: technologies from a fixed list (`STACK_TERMS`) named as whole words in the
    postings' requirements or descriptions, most-named first, at most 15, each citing the jobs
    that name it.
  Posting text is untrusted: it is only ever quoted, never read as an instruction, and a sentence
  with control, invisible-formatting or blank-looking characters is skipped. Each quote is at
  most 300 characters.
- `checkSnapshot(snapshot, sources)` refuses any line whose citation names no given source, or
  whose quoted text isn't verbatim in the cited job.
- `buildInterviewBrief(input)` (`interview-brief.ts`) for one interview combines the snapshot,
  the job's must-haves matched to atoms (the caller passes `matchRequirements`' result) with the
  evidence the caller selected per must-have (`selectEvidence`'s items: story and atom ids), and
  the unmatched must-haves as gaps to prepare. Every line carries at least one citation:
  `job:<id>`, `atom:<id>` or `story:<id>`. A gap line cites the job that asks for it.
- `checkInterviewBrief(brief, known)` refuses an uncited line, a citation to an unknown source,
  atom or story, and a gap line that cites an atom or story (a gap has no proof by definition).

### Later slices (each its own PR)
2. Storage (`packages/db`, migrations 0116–0117):
   - Append-only `company_snapshot`: one row per change per company (version 1, 2, …; the newest is
     current), holding the about, roles and stack lines with their cites (`job` or `site` only),
     the content's SHA-256 (an unchanged snapshot stores nothing), and, when a site page was read,
     its URL and the SHA-256 of its text. The page text itself is not stored (decision: the
     smallest option; the quoted sentences are in the lines, the hash says which page they came
     from).
   - `readSnapshotJobs(db, candidateId, companyId)`: the company's name and its ready jobs as
     `SnapshotJob`s (title, description, requirements, `coalesce(posted_at, first_seen_at)`,
     closed by posting liveness' two-closed rule), freshest first, at most 200.
   - `saveCompanySnapshot`: under the company's row lock it reads those jobs itself, refuses a
     snapshot whose company isn't the stored name, a site page whose host isn't one of the
     company's domains Paul entered (or its `www.` name), and any `checkSnapshot` problem; then
     writes the row and `company.snapshot_saved` (ids, version and counts only; feed "Updated a
     company snapshot") in one transaction.
   - `readCompanySnapshot`: the newest stored snapshot for a company, or null.
   - No caller yet (slice 3). The site text is trusted from the caller (only its hash is stored),
     so slice 3 must pass `readCompanySite`'s page straight through and test it (security review
     of slice 2).
3. The brief on `/interviews`, in three PRs. Nothing is sent anywhere.
   - 3a, the API: `GET /interviews/brief?detectionId=` (session only, read-only,
     `apps/api/src/interview-brief.ts`). Only for a current detection Paul confirmed (else
     `not_found` or `not_confirmed`; a job no longer ready or with no company answers `no_job`). It reads the application's job and company
     (`readBriefTarget`, `packages/db`), the company's ready jobs (`readSnapshotJobs`), the current
     resume import's atoms (`readScoringProfile`) and Paul's approved stories (`readStories`). It
     builds the snapshot in memory from stored jobs (no site, nothing saved on a GET), matches the
     job's requirements with `matchRequirements`, and takes as proof the matched atom plus up to 2
     approved stories that `selectEvidence` finds for that requirement. Unmatched requirements are
     gaps. A requirement `quotable` refuses (a soft hyphen, over 300 characters) is left out and
     counted (`leftOut`) instead of refusing the whole brief (decided in review: fail small).
     Stories are picked by their four parts, never their title (NS-265). `buildInterviewBrief`
     builds the brief and `checkInterviewBrief` checks it: a brief with any problem is never shown
     (`503 brief_unchecked`). Each line answers its section, its text (shown whole: the check held
     it to `quotable`) and its sources as words through `postingText`: a posting by its job's title,
     a resume line by the atom's text, a story by its title. Never a job, atom or story id.
   - 3b, the web page words it under each confirmed interview (`/interviews`,
     `app/interviews/brief-preview.tsx`, words in `apps/web/src/interview-brief.ts`):
     - "Show the brief" appears only on a confirmed interview (`hasBrief`), and the brief is fetched
       only when Paul asks. It is read-only and shown as plain text, never HTML.
     - First, one line saying it was built from stored postings and his own resume and stories,
       with nothing looked up online (`briefIntro`). A line follows when nothing on the resume
       matches, and one counts the must-haves left out (`leftOut`).
     - Then the parts in reading order (`briefSections`): the job, about the company, what he can
       point to, what to get ready for, other open jobs, tools their postings name. A part with no
       lines is left out.
     - Sources show only where they add something: an about line's posting (or "the company's own
       website", never its address) and each match's resume line and story titles
       (`sourceWords`). Roles, tools and gaps all come from postings.
     - Every refusal is worded by `briefProblem`, never the server's code.
     - On the NS-366 design (2026-12-09): an inset panel, each line a tile with its sources
       under it; other open jobs and tools are chips side by side (`chips`).
   - 3c (built, `specs/NS-283/site-refresh.md`), a "Read the company's website" action: `readCompanySite` for the company's domain,
     then `saveCompanySnapshot` with that page passed through unchanged (security review of
     slice 2), and the brief built with that page.
4. Company site read (done before slice 2, which waits for the migration lane; PR after #481):
   - `readCompanySite(deps, domain)` (`packages/sources`, `research/site.ts`) reads one company's
     home page, `https://<domain>/`, from a domain Paul entered (`jobs domains`), never one taken
     from a posting or mail. The caller passes the stored domain; the reader checks it again
     (`normalizeDomain`, `isSharedDomain`).
   - Its terms status is declared before any read (`companySiteTerms`: a prohibited site or an
     ATS host is refused; a company's own site is `public-feed`, source `company-site`).
   - It asks `robots.txt` first: a site-wide `Disallow: /` for `*`, a 5xx or a 429 stops it before the
     page is read; no robots.txt (4xx) means no rules.
   - Both reads go through `safeFetch`. The page must end on the domain or its `www.` name (whose
     own robots.txt is asked too; a page redirected anywhere else is dropped, never quoted), answer
     200 and be HTML. A robots.txt that redirected to another host counts as no rules.
   - `htmlText` (`research/html-text.ts`) turns it into visible text in one linear pass: scripts,
     styles, templates and the page title dropped whole, blocks as lines, a few entities decoded, at
     most 50,000 characters.
   - Every failure is a reason (`SiteRefusal`), never a throw; one `research.site_read` span
     carries the domain and the outcome only.
   - In `packages/domain`, a `site` citation (the page's URL) joins `job`: the snapshot's about
     lines quote the site's sentences that name the company before the postings', and
     `checkSnapshot` and `checkInterviewBrief` check a site quote against the page's text. Only an
     about line may cite the site; roles, stack, match and gap lines cite postings.
   - No caller and no storage yet: slice 2 stores the snapshot (with the site quotes), slice 3
     reads the site when Paul opens a brief.
5. Optional model summary: a new route, off by default, with an eval set, whose every claim must
   quote a stored source (provenance check), until Paul records it.

## Acceptance criteria (slice 1)
- [ ] A synthetic company with three jobs gives a snapshot whose every line cites a job, and
      `checkSnapshot` accepts it.
- [ ] A synthetic interview gives a brief with matched must-haves citing atoms or stories, gaps
      citing the job, and snapshot lines; `checkInterviewBrief` accepts it.
- [ ] An uncited brief line, an unknown id and a gap citing an atom are each refused (tests).
- [ ] A sentence holding an instruction-like text is only quoted, and one holding U+202E is
      skipped (tests).
- [ ] `pnpm turbo run lint typecheck test build --filter=@northstar/domain` passes.
- [ ] AGENTS.md describes it.

## Failure modes
Pure code: a job with no description gives no about line; a company with no open jobs gives an
empty roles list. Nothing is fetched or stored in slice 1.

## Observability
None in slice 1 (no I/O). Slice 2 adds `company.snapshot_saved` (ids and counts only).

## Out of scope
Funding, news, eng blog and interviewer backgrounds (CAL-005 lists them; they need web research
beyond Paul's own domains and a later decision); likely question types; practice mode.

## Open questions
Paul's own company notes (#461 lists them) have no store yet; they wait for a later slice.
