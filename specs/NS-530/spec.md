# NS-530: Scan GitHub, LinkedIn exports and personal sites for profile gaps

Status: done (autonomous lane, seven slices in eleven PRs: #1330, #1336, #1341, #1345, #1364, #1370, #1372, #1374, #1376, #1386, #1387; plus #1369, a test-timing fix)
Parent: #1257 (workstream 5C, part 1) · Issue: #1327
Requirements: PRF-001, PRF-002, PRF-003, PRF-004, PRF-005 (07-profile-optimization), DX-011
Rules that apply:
- ADR-0003 (sourcing boundaries), ADR-0065 (public GitHub evidence), ADR-0077 (nothing loads
  LinkedIn in the background);
- ADR-0012 (append-only), ADR-0016 (lane);
- `.claude/rules/gateways.md`, `.claude/rules/extension.md`, `.claude/rules/db.md`,
  `.claude/rules/ticket-rules.md`.

## Why
Recruiters read a candidate's GitHub, LinkedIn and personal site next to the resume. Gaps there go
unseen today: no profile README, repos with no description, a site with no title or no resume
link, a LinkedIn headline that doesn't match the official record, or keywords the target jobs ask
for that the profiles never mention. This ticket finds them as facts. Grading them is the next
ticket.

## Behavior
Each scanner turns what it read into **findings**. A finding is a fixed code from
`PROFILE_FINDING_CODES` (`packages/domain`), its source (`github`, `linkedin`, `site`,
`consistency`, `keywords`), and at most one short subject: a public repo's name, a keyword, or
the employer a profile names (consistency findings), cleaned by `findingSubject`.
- **Never stored or logged:** page text, READMEs, About text and headlines stay out of events,
  spans and logs.
- **Pure functions:** the scanners are plain code over data a reader hands them, tested offline
  with synthetic fixtures. No test touches the network.
- **Scoping:** every stored row is scoped by `candidate_id`.

Decided in slice 1, before storage fixes the shape:
- **`profile` field.** A finding names `profile` (`resume`, `linkedin`, `site`, `github`) on
  `consistency` and `keywords` findings only, and null on the others, which are already one
  profile. The schema refuses anything else.
- **`site_not_https`.** `safeFetch` refuses `http:` (`not_https`), so slice 6 records a site the
  user entered as `http:` as this finding rather than a refusal. `auditSiteHtml` also reports it
  from the URL the fetcher ended on.

## Slices (about 300 lines each)
1. **Codes and the site check.** The codes, plus `auditSiteHtml` (`packages/sources`,
   `profile-scan/site.ts`), which checks a fetched page:
   - HTTPS;
   - a title, a meta description and Open Graph tags (`og:title`, `og:description`);
   - a schema.org `Person` with `sameAs` links;
   - a resume link and a contact path (a `mailto:`, or a link to a contact page).
2. **The GitHub check.** `auditGitHub` (pure) over the user's public profile, profile README and
   repos:
   - no profile README, no bio;
   - repos with no description, license or topics;
   - stale repos (no push in 12 months);
   - no homepage or demo link.
3. **LinkedIn.** `Profile.csv` (headline, summary) joins the export's reader, and `auditLinkedin`
   checks it (no headline, no About, no Featured, few skills).
4. **Consistency and keywords** (plain code):
   - titles, employers and dates from the resume, LinkedIn and site against the official record
     (`checkEmploymentFacts`); GitHub states no employment, so it has no consistency findings;
   - the profiles' words and tags against the technologies the matched jobs name most (the fixed
     `STACK_TERMS` list, ranked by how many jobs name each). Decision: not `careerDirections`'
     gaps, which are a posting's raw requirement lines, so no posting's words can become a
     finding's subject.
5. **Storage.** One migration: append-only `profile_scan` (one row per run and source) and
   `profile_finding` (codes and subjects only), plus a `profile.scanned` event (counts only).
6. **Readers and API.**
   - GitHub: the NS-448 client gains a profile read (`/users/{u}`, public repos, the profile
     README), under its budget, cache and refusals.
   - Site: a site URL the user enters, read through `safeFetch` behind robots.txt and terms, as
     `readCompanySite` does.
   - LinkedIn: from an app upload of the export.
   - Session endpoints run a scan and list the findings.
   Built as four PRs of about 300 lines:
   - **6a, GitHub.** The NS-448 client's guarded request moves into `github-public.ts`, one
     instance shared with the profile read (`github-profile-read.ts`), so both spend one hourly
     budget. `POST /profile/scan/github` stores the scan whatever the outcome. Decision: no
     cache on the profile read; a scan is a click, and the shared budget bounds it.
   - **6b, site.** `POST /profile/scan/site` with the URL in the request (the open question
     below: no stored setting yet).
   - **6c, LinkedIn and consistency.** `POST /profile/scan/linkedin` takes `Profile.csv` (and
     `Skills.csv`) as text, as the network import does (NS-531), parsed in memory and dropped. An
     unreadable export is stored and answered as `invalid` only: the importer's problems can
     name a file's headers, and a fixed code is all a scan keeps. A file wider or longer than an
     export (`MAX_CSV_COLUMNS`, `MAX_CSV_ROWS`) is unreadable.
     `POST /profile/scan/consistency` compares the official record with every stored profile's
     roles (resume, LinkedIn, site imports); with nothing to compare it stores `no_record` or
     `no_profiles`, never an empty `ok`. `GET /profile/scans` lists each source's newest scan.
   - **6d, keywords.** `POST /profile/scan/keywords` takes the newest 50 ready jobs whose
     latest score is in the queue band (`listJobs`, `readScorableJobs`: requirements and
     description) and the stored profiles' own words (the resume's atoms with its skills as
     tags, the LinkedIn and site imports' atoms; GitHub's text isn't stored). Held in memory for
     the scan; only `STACK_TERMS` names become subjects. Each profile's tags are the skills it
     lists itself (`readSourceSkills`), never Growth's course skills, which no profile document
     shows. LinkedIn's headline and About aren't stored (the export scan drops them), so a term
     only there still reads as missing. Closed jobs are dropped before the cap, and each
     description is cut to 20,000 characters. The two job reads load every ready job (fine at
     Paul's scale); a reader that picks the newest open queue-band ids in SQL can follow. With nothing to compare it stores
     `no_jobs`, `no_profiles` or `no_keywords`, never an empty `ok`.
   Outcomes come from the fixed `PROFILE_SCAN_OUTCOMES` (`packages/domain`), which
   `saveProfileScan` enforces: each reader adds its refusal codes there.
7. **Extension.** On the user's click only, the popup reads their own open LinkedIn profile tab
   through `activeTab` (headline, About, Featured present). It sends findings, never the page's
   text. `no-background-linkedin.test.ts` keeps passing, and no host permission is added.
   Built as two PRs:
   - **7a, the API.** `POST /extension/profile-tab` (`auth: "extension"`) takes only three
     booleans (headline, About, Featured shown; a strict schema, so no text can be sent), turns
     them into the LinkedIn check's findings with the skills count unknown, and stores the
     scan. Decision: the extension key may store a scan, as it saves a job, because the endpoint
     reads none of Paul's data and answers only codes derived from what it was sent. Its
     `profile.scanned` event is by `agent:extension`, so the feed tells it from his own scans;
     its body limit is 1 KB (ADR-0019). Like the extension's other writes it has no rate limit
     on a valid key: a stolen key could only add LinkedIn scans, and older ones stay stored.
     Decision: the newest LinkedIn scan wins on the Profile page, and each says only what its
     source can tell: a tab scan can't count skills (no `linkedin_few_skills`), an export
     scan can't see Featured (no `linkedin_no_featured`). Merging the two is left for later.
   - **7b, the extension.** The popup's button on a `https://www.linkedin.com/in/…` tab, the
     injected reader and the request, in separate files so `no-background-linkedin.test.ts`
     holds. The extension can't prove the profile is Paul's own: his click is the consent.
     Built: `src/profile-tab.ts` reads the tab (no request; it names LinkedIn) and
     `src/profile-tab-send.ts` builds the request (it never names LinkedIn); the popup only wires
     them. As a best-effort check the reader also requires LinkedIn's owner-only "Add profile
     section" button among the top card's buttons and answers `not_own` without it, so another
     person's gaps aren't stored as Paul's. It also stops when the headline line or the Experience
     anchor is missing: if LinkedIn changes its layout, the check stops working rather than
     storing a wrong scan.

## Acceptance criteria
- [x] Each scanner's findings come from fixed codes, and a test fails on any other.
- [x] No page text reaches events, spans or logs (tested on the storage and API slices).
- [x] All tests are offline with synthetic fixtures (`example.com` and invented names).
- [x] `no-background-linkedin.test.ts` passes, and the manifest gains no host permission.
- [x] Reviewer and security-reviewer on each PR.

## Failure modes
- **GitHub.** No answer, a rate limit or a private profile gives a `github` scan ending in the
  client's refusal code, with no findings and nothing retried blindly.
- **Site.** A site that refuses (robots.txt, terms, unreachable) is the refusal code itself,
  stored as the site scan's outcome. An `http:` address is the `site_not_https` finding instead.
- **LinkedIn export.** An unreadable export is refused by field, as the importer does.

## Observability
- `profile.scanned` per run: the source, the outcome code and finding counts.
- A `profile.scan` span with the same, never text.

## Out of scope
A grade or score (next ticket), Lighthouse or performance checks, scheduled re-scans (PRF-006),
recommendations and contribution-graph gaps.

## Open questions
None blocking. Slice 6 decides where the user enters the site URL (a profile setting).
