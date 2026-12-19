# NS-554: Profile grade and the findings page

Status: done (autonomous lane, three slices: #1422, #1431, #1434)
Parent: #1327 (NS-530, the scanners) → #1257 (workstream 5C) · Issue: #1415
Requirements: GRD-001, GRD-002 (07-profile-optimization); builds on PRF-001…005 (NS-530)
Rules that apply:
- AGENTS.md "Code decides, the model drafts": no model anywhere in the grade;
- ADR-0004 (no fabrication: every lost point is a stored finding or a missing scan);
- ADR-0016 (lane), ADR-0058 (Daylight);
- `.claude/rules/api.md`, `.claude/rules/ticket-rules.md`, NS-484/486 (`no-sources.test.ts`).

## Why
NS-530 stores what Paul's GitHub, LinkedIn and personal site are missing, as fixed codes. Nothing
turns them into one number or shows them. Paul wants to see how strong his profiles look to a
recruiter, and what to fix first for the most gain.

## Behavior
**The grade (GRD-001)** is plain code in `packages/domain` (`profile-grade.ts`): a pure function
of each source's newest scan (`readLatestProfileScans`, already candidate-scoped). It gives a
score from 0 to 100, a letter, and five dimensions with their visible weights:

| Dimension | Weight | Points lost to |
|---|---|---|
| Discoverability | 25 | site title, description, Open Graph, `Person` schema, profile links, https, contact; GitHub bio, profile README, repo topics; LinkedIn headline, skills |
| Credibility | 25 | no public repos, repos without a description or license, no demo links; LinkedIn About and Featured; no resume link on the site |
| Consistency | 20 | employer, title and date mismatches with the official record |
| Freshness | 10 | stale public repos |
| Target-role alignment | 20 | keywords the matched jobs ask for that a profile never mentions |

Each finding code has a fixed cost in one dimension, per finding (a repo, a keyword, a mismatch)
and capped per code. Each dimension's caps add up to exactly its weight, so a dimension never
goes below 0 and nothing is scaled. Letters: A from 90, B from 80, C from 70, D from 60, else F.

**A source with no good scan** (never run, or its newest scan was refused: `not_public`,
`no_record` and so on) can't show what it would find. It loses every point its codes could cost,
as one fix: "check it". So the grade is never high just because nothing was checked, and running
every check and fixing every finding always reaches 100.

**Fixes (GRD-002).** Every lost point belongs to exactly one fix:
- one fix per finding code, with its count, its subjects (repo names, keywords) and, for
  consistency and keywords, the profiles;
- one per unchecked source.

A fix's impact is the points it costs, so the impacts always add up to `100 - score`. For a
finding fix this holds the requirement's check exactly (all fixes applied and re-scanned → the
grade rises by their sum, ± 5). A check fix's impact is the most it can win back: running the
check may find gaps of its own, so the page words it "up to +N". The fixes are sorted by impact.
Their words live in the web app.

A finding can rule others out. With no public repos, no repo can lack a description, a license or
topics, or be stale. So "no public repos" also takes every point those codes could cost, in their
own dimensions, inside the same fix. An empty account never grades above one whose public work
needs polish.

**The page.** A Profile grade page in `apps/web`, linked next to Paul's profile settings, shows:
- the score and letter;
- each dimension with its weight and points;
- the fixes, largest first, worded plainly;
- each source's newest scan time and outcome;
- forms to run each check: GitHub name, site address, LinkedIn export upload, and the
  consistency and keyword checks.

The extension's popup points to it again once it exists.

**API.** `GET /profile/grade` (`auth: "session"`) reads the newest scans through the existing
`latest` port and answers the domain's grade. It is read-only and stores nothing.

## Slices (about 300 lines each)
1. **Grade.** `profile-grade.ts` with its tables and tests, plus `GET /profile/grade`.
2. **Page.** The grade page: score, dimensions and fixes.
3. **Checks.** The page's forms for the five checks, each source's newest scan time and outcome
   beside its form, and the popup's pointer to the page.

## Acceptance criteria
- [x] Each dimension's caps add up to its weight, and the weights add up to 100 (a test).
- [x] Fix impacts add up to `100 - score` for any set of scans (a test over many cases).
- [x] All checks run with no findings gives 100 and A; no scans gives 0 and five "check" fixes.
- [x] No model, network or write in the grade path; `GET /profile/grade` is session-only.
- [x] The page passes `no-sources.test.ts` and plain words; tests offline and synthetic.
- [x] Reviewer and security-reviewer on each PR.

## Failure modes
- **Postgres down:** `GET /profile/grade` answers a bare 503 and the page says Northstar couldn't
  load the grade.
- **A failed check:** its form shows the scan's outcome in plain words; the grade counts that
  source as unchecked.
- **An unknown stored code** (a newer scanner's code read by older code): the grade leaves it out
  rather than guess; a test pins that every code in `PROFILE_FINDING_CODES` has a cost.

## Observability
Reading the grade writes no event: it changes nothing, and the scans already have
`profile.scanned`. The API's request span carries the route and status, as for every endpoint.

## Out of scope (follow-ups filed)
- GRD-003: drafted replacement headline, About and README text, a model route with an eval set
  (#1417, NS-555).
- GRD-004: grade history and its chart (#1418, NS-556).
- VIS-*: the footprint checklist (#1419, NS-557).
- A weekly re-scan (PRF-006).

## Decisions
- **Unchecked sources lose their points**, rather than the grade being taken over the checked
  ones only. A partial grade would read as strong when most of the profile is unknown.
- **Repo-level codes cost per repo, capped.** One stale repo costs 2, but five or more cost the
  full 10, so a large account isn't punished without limit.
- **LinkedIn tab and export scans** each see only part of the LinkedIn checks (NS-530). The
  newest one counts, so a tab scan can't lose `linkedin_few_skills` points, and an export scan
  can't lose `linkedin_no_featured` points. Switching between the two kinds of scan can move the
  grade by up to 4 points with nothing changed on the profile. That is accepted until the two are
  merged.
