# NS-531: Import connections and suggest warm referrals at companies you're applying to

Status: draft (autonomous lane, ADR-0016; issue #1328, parent #1257)
Requirements: OUT-003 (warm path first), OUT-001 (ex-colleague as a target), OUT-008 (only
professional contact data, with source and date), NFR-SEC-005 (minimize, delete-all)
Rules that apply: ADR-0012 (append-only, and its exceptions), ADR-0016, ADR-0040 (a real delete
precedent), ADR-0082 (other people's data, accepted), `.claude/rules/web.md`, `tests.md`,
`ticket-rules.md`

## Why
Paul applies to companies where someone he knows already works, and finds out too late. OUT-003:
"If the user's LinkedIn connections export / contacts show a mutual or ex-colleague, recommend a
referral ask before cold outreach." This ticket lets him bring his own list of people in, shows
who he knows at each company he is applying to, and lets him forget any of them, or all.

## Behavior
**Import** (Account → Your details → "People you know", `/settings/network`, session only,
scoped by `candidate_id`).
- Paul picks his LinkedIn `Connections.csv` or a contacts CSV (Google or Outlook export). The
  kind is told from the header row: LinkedIn's starts `First Name,Last Name,URL,Email Address,
  Company,Position,Connected On`, after its notes lines; a contacts file has a name column (`First
  Name` + `Last Name`, or `Name`) and a company column (`Company`, `Organization Name`,
  `Organization 1 - Name`). Anything else is refused as `unknown_format`.
- Validated like the tracker import (NS-510): a file with any bad row stores nothing. Problems are
  named by line, column and a fixed code (`bad_date`, `too_long`, `no_rows`, `too_many_rows`,
  `unclosed_quote`, `unknown_format`), never a value. A row with no name, or with no company and
  no work email domain, is not a problem: contacts exports hold many such rows, and they can't be
  shown or matched, so they are left out and counted. A contacts row whose first and last name
  columns are empty uses its Name column.
- Only what a match needs is stored: first and last name, company as written, job title, when
  connected (LinkedIn only), and the work email's domain (never the address; a shared domain such
  as gmail.com is dropped). Never the profile URL, the full email, a phone, notes or anything else.
- One current list per kind. A new file of the same kind replaces that kind's list in one
  transaction; the same file again (same SHA-256) changes nothing. Cap: 30,000 rows (LinkedIn's
  own limit), 6,000,000 characters.

**Matching** (plain code, no model).
- A person matches a company when their company's key equals the company's key, by the
  employment-facts rule (`employerKey`, now exported from `packages/profile`: lower case, accents
  and punctuation dropped, trailing Inc/LLC/Ltd/Corp/Co/PLC dropped), or their work email
  domain is one of the web addresses Paul saved for that company (`company_domain`).
- Ex-colleague: a person whose company is one of Paul's past employers in his official record
  (`employment_fact`, active rows, not his current job): "At companies you worked at" on the
  settings page, and on a job at such a company "You worked at Initech too, so you may know
  people in common".

**Where it shows.**
- The application page (any application that hasn't ended) and the job page show "Ask for a warm
  referral first" when anyone matches the job's company: each person's name, title and how Paul
  knows them ("LinkedIn connection since Mar 2021", "In your contacts", plus the ex-colleague line
  when the company is one of his employers), at most 10 with a count of the rest, and a Forget
  button per person. Nothing shows when nobody matches or the list can't be read.
- `/settings/network` shows the counts per list, "At companies you're applying to" (people at the
  companies of applications that haven't ended, grouped by company), "Former colleagues" (people
  at Paul's past employers), Forget per person, Forget this list (per kind), and Forget everyone.
  Forgetting asks once more. The same file again changes nothing, so someone forgotten stays
  forgotten until a newer file lists them; the page says so.
- No outreach drafting and nothing sent anywhere (OUT-004 is the next ticket).

**Forget is a real delete.** The two tables refuse UPDATE and TRUNCATE by trigger but allow
DELETE (as `google_grant`, ADR-0040), so a forgotten person is gone from the database (backups and
the write-ahead log aside, as ADR-0040 says). ADR-0082 records this.

## Acceptance criteria
- [ ] A LinkedIn export (notes lines, then the header) and a contacts export each import; a file
      with one bad row stores nothing and names the line, column and code, never the value
      (`packages/profile` and `apps/api` tests).
- [ ] The parsed person has no URL, full email, phone or notes, and a shared email domain is
      dropped (profile tests); the table keeps only those columns (schema).
- [ ] The same file twice: the second answer is `unchanged` and nothing is written; a new file of
      the same kind replaces only that kind (db test).
- [ ] Matching by name key and by saved domain, and the ex-colleague line, from synthetic data
      (pure tests).
- [ ] Forget one, forget a list, forget everyone: the rows are gone, and UPDATE and TRUNCATE are
      refused by trigger (db tests on PGlite).
- [ ] Every route is `auth: "session"` (api tests); events carry counts and fixed codes (db
      tests); names only in the warm-path and settings reads (by construction: `shown`).
- [ ] The pages pass the plain-words, readability, no-sources, phone and state tests (web tests).

## Failure modes
- Database down or slow: the import answers 503 and stores nothing; the warm-path card is left
  out (Unreadable on the settings page), never an empty "nobody" claim.
- A garbage file: refused with codes; nothing stored.
- A huge file: refused by size or row cap before parsing all of it.

## Observability
- Events: `network.imported` (`kind`, `people`, `skipped`; only when a list was stored) and
  `network.forgotten` (`scope`: one, list or all, and a `count`; only when someone was
  forgotten). Counts and fixed codes only: never a name, company, title or domain.
- Spans on each endpoint with outcome and counts.

## Out of scope
Drafting or sending outreach (OUT-004/005), contact discovery providers (OUT-002), mutual
connections (the export doesn't have them), reading LinkedIn itself (never: NS-476), a person's
past employers (the export gives the current company only).

## Open questions (decided in the lane; see the PR)
- "A watched board" can't be matched: `company_watch` stores no company name. The job page shows
  warm paths for any job's company, which covers jobs from watched boards; the settings overview
  uses open applications.
- "Ex-colleague by shared past employers": the export gives only a person's current company, so
  an ex-colleague is someone who now works at one of Paul's employers.
