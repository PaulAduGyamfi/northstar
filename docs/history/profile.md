# History: packages/profile and Paul's profile

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.

- `packages/profile/` (NS-110): resume (TXT/MD/DOCX/PDF) → profile graph via the
  `profile-extract` route, with a deterministic provenance check (every atom quotes the resume
  verbatim; no invented numbers, employers, titles or dates). `packages/db` holds the profile
  tables; roles' and education's facts are locked by a trigger (CPG-004).
  Since NS-299 also from the app: `resumeBytesToText` (`text.ts`) reads a resume from bytes the
  same way `fileToText` reads a file (which now calls it), and the API's `POST /profile/resume`
  (session only, `apps/api/src/resume-upload.ts`) takes `{ fileName, contentBase64 }`, refuses a
  wrong type, a renamed file (its first bytes), an empty one or one over 5 MiB before anything
  reads it, then runs `importResume` through the API's gateway (the `agent:profile-extract`
  switch, the `anthropic` breaker and the spend cap; held back is `503 paused`). It answers a
  fixed outcome (`added` with jobs and lines, `unchanged`, `unreadable`, `not_matched`) and
  never text, the file's name or an id; the file is never stored as a file. The web app's
  Account → Your resume (`/settings/resume`, `src/resume.ts`) sends it and words the answer.
  Since NS-306 an added resume also rebuilds the Career DNA report, as the CLI does: the endpoint's
  optional `refreshCareerDna` port runs `refreshCareerDna` (now exported by `@northstar/profile`)
  over the same stored readers, after an `added` or `unchanged` upload (so adding the same resume
  again brings back a missed report); a refused or failed rebuild never fails the upload (the same
  outcome with `careerDnaLater: true`, the error's class on the span), and the page says it will
  update next time.
  Since NS-134 a two-column PDF page reads one column at a time (`pdf-layout.ts`, plain code
  over pdf.js positions); any other page reads exactly as before.
  Since NS-133 also Paul's LinkedIn data export (`linkedin.ts`, plain code, no model): his
  unzipped `Positions.csv` (with `Education.csv`, `Skills.csv`) is read by column name into roles,
  one atom per Description line verbatim, education and skills, and stored as its own
  `profile_source` of kind `linkedin` beside the resume (it supersedes only an earlier export).
  Resume readers ignore it; `profile facts check` compares its positions with the official
  record too.
  Since NS-209 also Paul's personal site, from a file he saves himself (`site.ts`, plain code, no
  fetch): `## Project` headings, an optional `Link: https://…` line, and one atom per other line,
  verbatim, with no role and the link as evidence, stored as its own `profile_source` of kind
  `site`. Resume readers ignore it too. No GitHub profile-source import or reconciling across sources. NS-448 adds separate public GitHub growth evidence below.
  Since NS-111 also the guided story interview: a fixed STAR script per atom, the `story-draft`
  route, and a provenance check that every story part quotes Paul's answers verbatim (whole words
  and whole numbers, `quotedIn`, NS-184/NS-200), with its numbers, number words and capitalised
  names backed by its quotes, the answers or the resume line. Since NS-202 the name rule
  (`names.ts`, shared with answer drafting) also catches mixed-case, digit-start and joined names
  ("iOS", "2FA", "ex-Globex", "l'Oréal"); a capitalised word is still backed whole. All-lowercase
  names are not caught. Since NS-216 a number with a listed unit ("1M", "5GB", "200kW") is a
  quantity, not a name; its digits face the number rule and its scale must be in the same quotes
  ("5 thousand" doesn't back "5B"). Since NS-201 only quotes that pass back a part's
  digit numbers. Stories
  are stored only when Paul approves them, then locked by a trigger (`packages/db`,
  `story-schema.ts`).
  Since NS-324 (slice 4a) also in the API: `GET /profile/interview` and `POST
  /profile/interview/start|answer|draft|approve|skip` (session only, `apps/api/src/story-interview.ts`),
  one step of `profile interview` per request. A stored question is always the server's (the
  script, or the model's follow-up held on the server), never the browser's. A draft is one round of
  `draftStoryOnce` (`interview.ts`, now shared with `runInterview`: the `story-draft` route through the
  API's gateway, behind `agent:story-draft`, the `anthropic` breaker and the spend cap, then
  `validateStoryDraft`), recorded by `recordDraftOutcome`; a refused draft names its failed parts
  only. Only the checked draft the server holds (in memory, an hour) can be approved
  (`saveApprovedStory`), then Career DNA is rebuilt as the command does. `readInterview` and
  `readOpenInterviewFor` (`packages/db`, read-only). Since slice 4b the web app's "Your stories"
  (`/settings/stories`, `src/stories.ts`), listed on `/settings`.
  Since NS-112 also the employment-facts check (DX-011): Paul's official HR record
  (`employment_fact`, set from a file in `data/`) and `checkEmploymentFacts`, plain code that
  compares the resume (later LinkedIn, the site and application forms) against it.
  Since NS-324 (slice 2b) also in the app: the API's `GET` and `POST /profile/facts` (session only,
  `apps/api/src/employment-facts.ts`) read and save the record the command's way: refused if an
  employer or title holds `|`, a line break or a control character, or an employer starts with `#`
  (`unwritablePosition`: the parser would skip that line as a comment), then written in the record
  file's format (`formatOfficialRecord`) and read back by `parseOfficialRecord`; only what it
  accepts is stored (`setEmploymentFacts`), and a refusal names the job by its place only
  (`invalid_position:<n>`). The web app's "Your past jobs" (`/settings/facts`,
  `src/facts-settings.ts`), listed on `/settings`; a stored day stays until Paul picks another month.
  Since NS-118 also the question canon (ANS-001/002): a fixed catalog of canonical application
  questions (`question-canon.ts`) and `matchQuestion`/`classifyQuestion`, plain code that maps a
  form question to one of them with a confidence score (factual, reusable narrative or
  company-specific), or to "new". No model, no database yet; the answer bank builds on it.
  Since NS-249 (slice 2) the canon and matcher live in `packages/domain` (`question-canon.ts`,
  `question-match.ts`, with the text `normalize` in `text-normalize.ts`) so the Gate can match a
  form label too; `packages/profile` re-exports them under the same names and paths.
  Since NS-137 also `confirmQuestion` (`question-confirm.ts`), with no embedding provider
  (decided on #62): for a question the matcher left new because it scored low or tied, the
  `question-confirm` route picks one of up to three close narrative or company-specific catalog
  questions by index, or none, and code checks the index. Never for factual or negated questions.
  Its matches carry `confirmedBy: "model"` and must never count as reuse for the Gate's policy.
  Real recordings since NS-266. Since NS-374 item 10 (slice 1) its caller is `preparePackage`
  (`packages/pipeline`, `confirm.ts`): before assembly, `confirmedFor` asks it about each required
  free-text question code left new (`below_threshold` or `ambiguous`, never negated or disguised)
  when a question `confirmCandidates` offers has a banked answer (`worthConfirming`), at most
  `MAX_CONFIRMS_PER_PREPARE` (3) a package, once a run so both builds of the round agree. A call
  that throws keeps code's match (the package stops for Paul as before). The worker binds it only
  with a Claude key (`confirmPorts`, `wiring.ts`: a drafting gateway behind `agent:question-confirm`,
  the `anthropic` breaker and the spend cap, at most `MAX_CONFIRM_CALLS_PER_DAY` (30) a UTC day by
  `countRouteCallsToday`, one `pipeline.confirm` span a call with its outcome only). A pick still
  counts `new` for the Gate. It asks only when the picks could let the package go to Paul: no other
  reason stops it and every unanswered question is `not_matched` and worth confirming (`picksFor`).
  A crash resume asks again, so a different answer stops that round as `inputs_changed`, visibly.
  Since GH-59 also answer reuse (ANS-003): `adaptAnswer` fills a banked answer's `{company}`
  slot and picks the variant that fits the form's limit (never cuts it), `reuseNote` and
  `narrativeKindOf`.
  Since NS-117 also resume tailoring (`tailor/`, TLR-001…004), plain code with no model or
  database yet: `tailorResume` selects and orders the master's atoms for a job (verbatim lines,
  skills the job asks for first, a `not claimed` note for requirements nothing proves),
  `validateTailoredResume` blocks any line without atom provenance, `diffResume` and
  `applySkillToggles` for the diff view, and `preSendScore` (title match, keyword coverage, ATS
  re-parse check) over the plain-text render.
  Since NS-144 also the `resume-tailor` route (`tailor/route.ts`). `tailorWithModel` lets the
  model reword the deterministic resume's lines and write a summary. It uses the result only if
  `checkModelResume` passes:
  - `validateTailoredResume`;
  - the deterministic tailor's sections, line order, atoms per line, skills and not-claimed
    notes;
  - in the model's text, every capitalised word and number word comes from the cited atoms,
    their roles or the skills, never from the job.

  Otherwise it falls back to the deterministic resume. Prompt v2 from real recordings since NS-268.
  Since NS-187 (#149, slice 1) also `unbackedWords`: every letters-only word of a model-written
  line comes from its cited atoms, their roles or the skills, or a fixed list of connecting words,
  so a lowercase claim a posting plants ("holds a security clearance") falls back too;
  `tailorWithModel` and the eval's grader run it. `tailorForJob` takes an optional `reword` port
  (the worker's `tailorRewordPort`, behind `agent:resume-tailor`, the breaker and the spend cap).
  It keeps the reworded page only when every check passes again and its PDF takes no more pages,
  and it falls back after `REWORD_TIMEOUT_MS` (60 s) or a throw (`reword` on the run).
  Since slice 2 (Paul, 2026-12-10: "Turn them all on by default", relayed on #149) the job
  pipeline binds it whenever the worker has a Claude key and no application auto-approve rule is
  saved (a rule could send a reworded resume Paul never saw; with one, the deterministic resume
  goes out and no stored rewording is reused): on by default, paused by `agent:resume-tailor`
  (offered on Status from the start; paused, no stored rewording is reused either), at most
  `MAX_TAILOR_REWORDS_PER_DAY` (20) calls a UTC day (`countRouteCallsToday`; `capped` makes no
  call). A reworded version is stored with `rewordedFrom`, the SHA-256 of the deterministic page
  it came from, and a rerun whose page is the same checks the stored rewording again and reuses it
  with no call (`reused`; `readLatest`), so a stuck application's daily rerun stores nothing new.
  Its `resume.tailored` carries `reworded: true` and its feed line ends ", reworded by Claude and
  checked". So every reworded resume waits for Paul's own OK in To approve. Since #794's audit the
  Gate holds that too: a package whose resume PDF is a reworded version of its job
  (`resumeIsReworded`, `packages/db`: `rewordedFrom` on the stored version) is never rule-approved
  (`reworded_resume`), even one reworded before Paul saved the rule.
  Since NS-422 (#1008, from Paul's audit) rewording is also off while the built-in "Your profile
  only" rule is on (`agent:profile-send` unpaused, the default), since the Gate never lets that rule
  send a reworded resume: rewording is opt-in, by pausing that rule. A waiting package that sends a
  reworded resume says so in To approve (`reworded_resume`, "Claude reworded your resume", medium;
  `rewordedPackageRequests`, `packages/db`, read-only).
  Since NS-145 also PDF and DOCX resumes from the same lines as the text render
  (`renderResumePdf` with pdf-lib, `renderResumeDocx` with docx; ADR-0020). `tailorToPages`
  keeps the most lines that fit the page budget, measured on the PDF (1 page by default), and
  `preSendScoreFromPdf` runs the ATS check on what `pdfToText` reads back from the PDF.
  Since NS-333 every render starts with Paul's name, then his email and phone (`contactLines`),
  when the master has his stored contact (`MasterResume.contact`, TypeScript type only, read by
  `tailorForJob`'s `readContact` port from `readContact` in `packages/db`). The name is bold in the
  PDF and DOCX, the block counts toward the page budget and the ATS check, no atom cites it (it is
  his own data, not a claim), and `resumeTailorInput` never sends it to the model.
  Since NS-334 the PDF and DOCX are titled "<First> <Last> resume" (`resumeTitle`, "Resume" with
  no stored contact; never a company or job), and the PDF asks viewers to show that title.
  Since NS-146 also storage and a command: `tailorForJob` (`tailor/run.ts`) reads the current
  resume import and a ready job (`readTailorInput`, `packages/db`), fits one page, applies Paul's
  `--drop` toggles (added skills only), validates, scores on the PDF and diffs, then stores a
  version per job in append-only `tailored_resume` (`tailor-write.ts`: `saveTailoredResume`,
  `readTailoredResumes`; the same content stores nothing). Its `resume.tailored` event carries
  ids, counts and flags only. Since NS-227 (slice 2) each new version also stores the PDF it
  scored in append-only `stored_file` (`packages/db`, `file-write.ts`: one row per candidate and
  SHA-256, the database checks the hash is the bytes' own, PDF only, at most 5 MiB) and names it
  in `tailored_resume.pdf_sha256`; an unchanged save keeps the first PDF. `readStoredFile` is the
  Apply Gateway's `readFile` port, for the worker to bind (#230).
  Since NS-374 R10 a page that fails `validateTailoredResume` is never scored or saved (`invalid`
  with its failures): `profile tailor` prints them and exits 1, and the worker's tailor answers
  `refused` (`invalid_resume`), so the package step stops with `no_resume_file` when the job has no
  stored version. Since NS-403 (#934) a job's resume is only its usable version
  (`readUsableTailoredResume`, `packages/db`, `tailor-usable.ts`): the newest from the current resume
  import that passed its stored check and has a PDF, read by `readPackageInputs` (so the package step
  and the Gate) and the by-hand download. The worker's tailor records a refused page once
  (`recordTailorRefused`: `resume.tailor_refused` on the job by `system`, ids and counts only, keyed
  by the newest version and the page's SHA-256), and while that refusal is newer than every usable
  version the package stops with `invalid_resume` (`resumeRefused`, `resumeStop`), never an older page.
  Since NS-424 (#1010, slice 1) a page that would reach an employer broken is refused the same
  way (`invalid`, recorded by `recordTailorRefused`, nothing saved; `renderFailures`, `run.ts`):
  a character the PDF's font can't show (`RenderedPdf.lost`, counted by `unencodable`, which
  would print as "?"), more pages than `RESUME_MAX_PAGES` (1), or a PDF the re-parse check
  fails (`ats.pass`). The one-page trim also drops lines by tier (`tailorResume`): lines past
  each role's top two (`RESERVED_PER_ROLE`), then each role's second line, then its first, a
  past role's before the current one's, and Paul's kept lines last, so no role is left a bare
  title while another shows three.
  Since slice 3 a reworded line must also keep what its cited atoms say about Paul's part
  (`meaningChanges`, `tailor/meaning.ts`, plain code): each atom's leading verb on a role line (by a
  rough `stem`), every word saying the work was shared (assisted, helped, supported, contributed,
  participated, collaborated, a `co-` word), any negation, and each "from N to M" pair whenever the
  line names either number. `tailorWithModel`, `acceptReworded` and the `resume-tailor` eval's
  grader run it, and a failing page keeps the deterministic resume. It checks markers, not meaning,
  so To approve's badge reads "Reworded by Claude: facts and numbers checked, so read its meaning
  yourself".
  Since slice 2 the resume PDF prints Noto Sans, regular and bold, embedded as a subset
  (`@pdf-lib/fontkit` 1.1.1; `tailor/fonts.ts`), not Helvetica, so a name like "Łukasz
  Nowak-Żółć" prints as written. The fonts are `@fontsource/noto-sans@5.3.0`'s latin and
  latin-ext WOFF files, committed in `packages/profile/fonts/` with their license and the
  tarball's SHA-256 (`fonts/README.md`). Each line is drawn in runs, each in the first file
  that has its characters; latin-ext is embedded only when the page needs it. A character no
  file has (a CJK name, say) still counts in `lost` and refuses the page. Cover letters still
  use Helvetica.
  Since NS-159 also the resume audit (`audit/`, AUD-001/002), plain code with no model or
  database yet:
  - `auditResume(master, targets)` scores impact, verbs, ATS re-parse, length, keyword coverage
    and consistency (0–100 each), with line-level suggestions keyed `<kind>:<target>`.
  - A bullet with no number becomes a question, never a proposed metric (AUD-003). A missing date
    points to `profile facts`, because dates are locked.
  - `applySuggestion` swaps in Paul's own new line for that one atom. It refuses anything else:
    a role, a term, a multi-line text, or another role's employer, title or year.
  Since NS-190 also storage and a command (AUD-002): `runAudit`, `acceptSuggestion` and
  `rejectSuggestion` (`audit/run.ts`) over append-only `resume_audit`, its suggestions, Paul's
  decisions and `atom_line_edit` (`packages/db`, `audit-write.ts`). A rejected suggestion stays
  out of later runs on the same import. An accepted line is checked by `applySuggestion`, then
  becomes the atom's newest edit: `readTailorInput` and the audit use it, the atom's imported
  quote never changes, and scoring, stories and the thesis still cite the imported quote.

- The positioning thesis check (NS-127, DX-009): `checkThesis` in `packages/profile`
  (`thesis.ts`, plain code: one sentence, cites atoms, every number and capitalised name backed by
  the cited quotes, roles or skills, a plain "N years" by the roles' locked dates). Since NS-155
  its approved versions are stored in `packages/db` (`thesis-schema.ts`, `thesis-write.ts`:
  `saveApprovedThesis`, `readCurrentThesis`, `readThesisHistory`; append-only, each version
  cites atoms of the current resume import). Since NS-152 also the guided draft and the CLI:
  `readThesisProfile` (`packages/db`) and `thesis-draft.ts` (`packages/profile`): the
  `positioning-thesis` route drafts up to three theses citing atoms, and `draftTheses` keeps only
  those `thesisProblems` passes (`checkThesis` plus unknown atom ids). Real recordings since
  NS-266, and on since NS-195 (#166, Paul's "Turn them all on by default"); nothing is saved until
  Paul runs `profile thesis set`.
  Since NS-324 (slice 2c) also in the app: the API's `GET` and `POST /profile/thesis` (session only,
  `apps/api/src/thesis.ts`) give the current resume's lines and the newest thesis with the lines it
  cites, and save one sentence the command's way: `thesisProblems` with the current month, then
  `saveApprovedThesis` (only lines of the current import). A refusal names the kinds only
  (`invalid:unbacked_number,…`), never the word that failed; `resume_changed` when a cited line left
  the import. Since NS-195 also `POST /profile/thesis/draft` (session only, only on Paul's press,
  one at a time, `409 busy`): `draftTheses` through the API's gateway (`agent:positioning-thesis`,
  the `anthropic` breaker and the spend cap; held back is `503 paused`), answering only drafts that
  pass `thesisProblems` again, with their lines (`drafted`, `none` with no resume lines, `failed`);
  nothing is saved. The page's "Draft it for me" lists them with "Use this one", which fills the
  sentence and ticks its lines (`draftWords`); Paul still saves it himself. The web app's "Your one-line summary" (`/settings/thesis`,
  `src/thesis-settings.ts`), listed on `/settings`: Paul writes the sentence and ticks the lines.
  Since NS-231, the CLI and worker tailor use an approved thesis verbatim for the resume summary
  when its atom citations and wording pass the current master resume's thesis and resume checks.
  The summary counts against the PDF page budget. If it cannot fit, the tailor fits the resume
  without it.
  Since its headline slice it is also Paul's LinkedIn headline. `thesisHeadline`
  (`packages/profile`, `thesis-headline.ts`) gives the saved thesis word for word only while
  `thesisProblems` passes against the current resume and month, it holds no hidden character, and
  it fits in `HEADLINE_MAX_CHARS` (220). Otherwise it gives a reason (`unbacked`, `hidden`,
  `too_long`). `GET /profile/thesis` answers it as `headline` (`ready` with the text, `stale`, or
  null with none saved). "Your one-line summary" shows it with a Copy button
  (`app/settings/thesis/headline-card.tsx`), and `profile thesis linkedin` prints it. Nothing
  writes to LinkedIn (ADR-0003); Paul pastes it himself.

- Gap-to-proof (NS-196, DX-010), plain code, no model: Paul's independent work since his last role
  from his own file (`independent-work.ts`: `parseIndependentWork`, one `Title | YYYY-MM | YYYY-MM
  or present [| https link]` header and 1–6 `- ` lines per entry; any bad line stores nothing,
  and since NS-231 slice 3 a title, line or link with an invisible formatting character such as
  U+202E or U+200B (`\p{Cf}`), a line or paragraph separator, or a blank-looking character (Hangul
  fillers, the braille blank, the grapheme joiner, variation selectors) is a bad line; since
  slice 5 the database refuses them too, by CHECKs listing each code point),
  `independentWorkSection` (the "Projects / Independent work" lines, verbatim) and
  `twentySecondAnswer` (at most 55 words from the entries and the official record's last employer,
  with its sources). Stored in `packages/db` (`independent-work-schema.ts`,
  `independent-work-write.ts`: `setIndependentWork`, `readIndependentWork`; append-only, a
  version per file). Since NS-130 slice 12 the package entry also exports `INVISIBLE_IN_WORK`,
  which the API's `postingText` reuses. Since NS-231 (slice 1) every tailored resume carries it:
  - `tailorForJob` reads the newest version (`readWork`).
  - `tailorResume` adds every entry and line verbatim as `independentWork`, each citing its stored
    entry and line.
  - The section renders under `PROJECTS` in the text, PDF and DOCX, and counts toward the page
    budget (atom lines give way first).
  - `validateTailoredResume` refuses any line that isn't the stored line it cites.
  - Since slice 4 `resume.tailored` also counts the section's entries and lines (`workEntries`,
    `workLines`; 0 and 0 without one), never its text.

  The `resume-tailor` route never sees or writes it: it is on the TypeScript type only, not the
  route's Zod schema. Since NS-231 slice 2 also LinkedIn "Projects" copy: `linkedinProjects`
  gives each entry's name, dates, link and its lines verbatim as `• ` lines. A description over
  LinkedIn's 2,000 characters is flagged, never cut. `profile work linkedin` prints them for Paul
  to paste; nothing writes to LinkedIn (ADR-0003).
  Since NS-324 (slice 2a) also in the app: the API's `GET` and `POST /profile/work` (session only,
  `apps/api/src/independent-work.ts`) read the entries with the 20-second answer and save a list
  the command's way: refused if a title or link holds `|` or any text a line break or control
  character (`unwritableWork`), then written in the work file's format (`formatIndependentWork`,
  `packages/profile`) and read back by `parseIndependentWork`; only what it accepts is stored
  (`setIndependentWork`), and a refusal names the entry by its place only (`invalid_entry:<n>`).
  The web app's "Work since your last job" (`/settings/work`, `src/work-settings.ts`), listed on
  `/settings`.

- Paul's contact details (NS-227 slice 3, APPLY-001), for an application package's `contact`:
  append-only `profile_contact` in `packages/db` (`contact-schema.ts`, `contact-write.ts`:
  `setContact`, `readContact`; newest wins, the same details store nothing), checked with the
  package's own `ContactDetails` schema (`packages/domain`), and `profile contact set|show`
  (`contact-cli.ts`). Since NS-298 (slice 1) also in the app: the API's `GET` and
  `POST /settings/contact` (session only, `apps/api/src/contact.ts`, through `setContact`; a refusal
  is `400 invalid:<fields>`, field names only) and the web app's `/settings/contact`
  (`src/contact-settings.ts`, linked from Activity's setup checklist), which says what to fix for each refused field.
  `profile.contact_set` carries a phone flag only. It is read by
  `preparePackage` (slice 6, through `readPackageInputs`; no caller yet, #230) and by the Gate's
  `requestPackageApproval`, which checks a package's contact against it.
  Since NS-391 (Paul's decision 5 on #817, migration 0145) also his postal address, which Oracle
  Recruiting Cloud's form requires: append-only `profile_address` (`address-schema.ts`,
  `address-write.ts`: `setAddress`, `readAddress`; newest wins, the same address stores nothing),
  checked with `PostalAddress` (`packages/domain`: country, two street lines, city, state, postal
  code and an optional county, each trimmed, bounded and free of hidden characters; a refusal
  names fields only). It is kept apart from `ContactDetails`, so packages and their hashes are
  unchanged. `profile.address_set` carries the row id only. The API's `GET` and
  `POST /settings/address` (session only, `apps/api/src/address.ts`) and a second card on
  `/settings/contact` (`src/address-settings.ts`). No producer reads it yet (NS-391 slice 4).

- Career DNA (NS-130, DNA-001…003) scores evidence in `packages/profile/src/career-dna/`.
  The slice 1 rubric runs without a model. Later slices store reports and serve them to the web app.
  - `CAREER_DNA_RUBRIC` (version 1, software engineering): six dimensions (engineering,
    architecture, infrastructure, leadership, communication, problem-solving), each with
    whole-word terms and the story competencies that count toward it.
  - `scoreDimensions`: 1 point per matching atom and 2 per approved story, each counted once per
    dimension. Under 3 items the dimension is `not_enough` and shows no score; 3–5 is low, 6–9
    medium and 10+ high.
  - `archetypeOf`: a fixed label for the top one or two scored dimensions (ties by rubric order),
    with their evidence.
  - `buildCareerDna` gives the report's label, strength and gap lines. `checkCareerDna` refuses an
    uncited strength or label line, an unknown atom or story id, and a gap line with a score.

  Since slice 2 also career directions (DNA-004): `careerDirections` (`packages/sources`,
  `fit/directions.ts`, plain code) groups ready jobs into role families by title (seniority words
  and qualifiers dropped; at least 2 jobs), ranks them by how much of their must-haves Paul's atoms
  cover through the Fit Score's `matchRequirements`, and lists each one's matched atoms, its 5
  most frequent unmatched must-haves and its jobs posted in the last 7 days. Its caller is the
  Career DNA page's `GET /career-dna/directions` (slice 9).

  Since slice 3 also evidence gaps (DNA-006): `evidenceGaps` (`career-dna/gaps.ts`, plain code)
  suggests "Build proof for …" for each low or thin dimension and each must-have gap that 2+ jobs
  and a 25 %+ share of a direction ask for (once each, from its largest share), skipping any an
  active or backlogged growth track names. Generating a suggestion never creates a track.
  Only Paul's explicit action on the page can add one from these suggestions (slice 14).

  Since slice 4 also history (DNA-008): `careerDnaSnapshot` (`career-dna/history.ts`) turns a
  report into a snapshot of each dimension's band, points, count and cited atom and story ids (never
  text), stored as versions in append-only `career_dna_report` (`packages/db`,
  `career-dna-write.ts`: `saveCareerDnaReport`, a new version only when it differs from the newest,
  feed "Updated your Career DNA report"; `readCareerDnaHistory`, newest 20). `diffCareerDna` and
  `changeLines` say in fixed sentences what changed: band crossings, points within a band, the label,
  and evidence gained and lost. Since slice 5 `refreshCareerDna` (`career-dna/store.ts`) builds the
  report from the current resume import's atoms (what, how and imported quote) and Paul's approved
  stories, saves it, and returns `changeLines` against the previous version; `profile dna` runs it.
  Since slice 6 `profile import-resume` (a new import) and `profile interview` (an approved story)
  also run it afterwards (`refreshAfterChange`, `dna-cli.ts`) and print the version and what
  changed; a failed refresh prints one retry line and never fails the import or the story.
  Since slice 7 Paul's LinkedIn export and site lines count too (DNA-001): `readSourceAtoms`
  (`packages/db`, the current import of one non-resume kind) feeds `refreshCareerDna` after the
  resume's atoms, a line already in (case and spacing aside) counts once with the first atom cited,
  and `profile import-linkedin` and `profile import-site` rebuild the report after a new import.
  The report still needs a resume import.

  Since slice 8 the API's read-only `GET /career-dna` (session only,
  `apps/api/src/career-dna.ts`, wording in `career-dna-wording.ts`; `@northstar/api` depends on
  `@northstar/profile` for `diffCareerDna`, `careerDnaChangeLines` and `CAREER_DNA_RUBRIC`) serves the newest stored
  version's label and each dimension's band, points and evidence count, field by field (never an
  atom or story id), and what changed since the version before it; the web app's `/career-dna`
  (`src/career-dna.ts`) says it in words; since NS-292 it is in the nav's "More" menu.
  Since slice 13 `GET /career-dna` also returns the prior date and bands (`previous`, no ids or
  points). The report in `apps/web/app/career-dna/page.tsx` pairs the label and illustrated orb
  with the interactive SVG radar (`dna-chart.tsx`, `radar` in `src/career-dna-chart.ts`). Keep
  `not_enough` at the centre. Strength labels link to the matching "Strength breakdown" rows
  (`rowId`). "Your last report" toggles the previous outline when available. "What changed"
  opens the dated comparison (`sinceLine`). No share control.
  "Job requirements" uses a separate `GET /jobs` read. `jobBars` (`src/dna-requirements.ts`)
  skips missing or invalid `why.mustHave` counts. The mirrored bars in `requirements.tsx`
  show each job's matched and missing requirements on one scale. Keep the keyboard slider,
  previous and next buttons, company mark and link to the selected job. A failed jobs read
  leaves the strengths visible.
  Since slice 9 also directions and evidence gaps there: the API's `GET /career-dna/directions`
  (session only, `apps/api/src/career-directions.ts`, wired in `bin.ts`) runs `careerDirections`
  over ready, open jobs (dated by posting, else first seen) and the current resume import, then
  `evidenceGaps` over the newest report's dimensions, those directions and Paul's growth tracks.
  It answers counts, coverage and gap words only (never an atom or job id); posting text passes
  `postingText` (control, formatting and blank-looking characters removed, at most 200
  characters). "Top roles" shows up to four directions (`topDirections`). Open a role for
  details and the jobs that fit it. "Next steps" includes "What to build next"
  (`src/career-directions.ts`).
  Since slice 14 each "What to build next" row has "Make it a growth track"
  (`app/career-dna/make-track.tsx`, `trackFromGap`, `addTrackWords`): on Paul's click only, the
  API's `POST /growth/tracks/add` (session only, `apps/api/src/growth-tracks.ts`) adds the row's
  own words ("Build proof for Kafka"; `project` for a strength, `skill` for a job's ask) as a
  backlogged track with a fresh key, through `checkTracks` and the same `setTracks` port as the
  whole list; a name already there stores nothing (`already`), a 51st is `too_many`, and a name
  over 120 characters gets no button. `evidenceGaps` then leaves that suggestion out. No migration.
  Since slice 15 (DNA-005, detection only) "Next steps" also includes "Strengths missing from
  your resume".
  `overlookedStrengths` (`career-dna/overlooked.ts`, plain code; `lineKey` now shared in
  `line-key.ts`) counts, per dimension of the newest report with a band, the cited LinkedIn and
  site atoms whose line (case and spacing aside) isn't on the current resume; stories never count.
  The API's `GET /career-dna/overlooked` (session only, read-only, `apps/api/src/career-overlooked.ts`)
  answers each one's label, band and the two counts, never an atom id or line (503 on a failed
  read), and the page words it in its own section (`src/career-overlooked.ts`), read apart so it
  fails alone, linking to "Your resume". No Profile Grade (GRD-001/002, Paul's design) and no
  LinkedIn headline import yet.
  Since slice 10 also a jobs page: the API's `GET /jobs` (session only, `apps/api/src/jobs.ts`,
  read-only) answers ready jobs whose posting isn't known closed (`readScorableJobs`), in the
  queue's freshness × fit order (`queueScore`, at most 100), each with its title, company and place
  through `postingText`, remote kind, age in hours, newest fit score, band, reason code and stretch
  flag, and its link only when https (`listJobs` now gives `url`). `?role=` keeps one role family
  (`roleFamily`, the directions' own grouping). The web app's `/jobs` (`src/jobs.ts`) words each
  job (`jobRow`, the reason through `reasonWords`; an unknown code is left out) with the posting's
  link through `safeHref`, and each direction on `/career-dna` links to `/jobs?role=<role>`.
  Jobs now has its own tab (formerly under More, NS-292).
  Since slice 11 each scored job also has a `why` (UX-014): `readFitWhy` (`packages/db`,
  `fit-why-read.ts`, read-only) gives the listed jobs' newest score evidence, and
  `jobWhy` (`apps/api/src/jobs.ts`) keeps the title, pay and place check codes, the must-haves
  matched of total, at most 5 unmatched must-haves (the posting's words, through `postingText`)
  and a dealbreaker flag, never an atom id or text, a matched requirement or Paul's dealbreaker
  words. A failed evidence read leaves every `why` null. The page words it under each job
  (`whyLines`, `src/jobs.ts`; an unknown code is left out).
  Since NS-405 (slice 1, #965) each job has its own page, `/jobs/<id>`
  (`app/jobs/[id]/page.tsx`, words in `src/job-page.ts`).
  - **The API.** `GET /jobs/detail?id=` (session only, read-only, `apps/api/src/jobs.ts`) reads
    `readJobDetail` (`packages/db`, `job-detail-read.ts`): the candidate's own job, its newest fit
    score, whether its posting is known closed, and its one application.
    - Every posting field passes `postingText`. The description is split into lines, each through
      `unhiddenText`, at most 200 lines of 2,000 characters (`descriptionLines`), never HTML.
    - Pay leaves only as positive numbers, a three-letter currency and a period (`statedPay`).
    - The application's status leaves as a plain code.
  - **The page** shows the pay the posting states (`payWords`) or that it states none, the fit and
    its why, a closed or draft posting in words, the application's status in `STATUS_WORDS`, and
    "Prepare an application" on a ready job with none. It also has the posting's link through
    `safeHref` and the description as plain lines.
  - **Links to it** come from Jobs' titles, Activity's new matches and the peek drawer's "See the
    job". `listApplications` and the timeline now give `jobId` for that.
  Since slice 2 Paul can trim and star his queue: `removeFromQueue` and `setKept` (`packages/db`,
  `queue-actions-write.ts`), only for an application not yet sent (`IN_QUEUE`: queued, being
  prepared, waiting for his OK).
  - **Remove from queue** moves it to `withdrawn` by `user` (reason code `removed_by_you`), then
    closes its open package requests and this job's own answers through `withdrawApproval` by
    `user`. The finder `openPackageRequestIds` is shared with the posting-closed sweep. The job is
    never queued again by itself (its one application stays), and its company is free (NS-417).
  - **Keep** is a `queue.kept` / `queue.unkept` event by `user`, the newest current (`readKept`).
    The starter prepares starred applications first (`readPipelineWork`, `isKept`).
  - The API's `POST /applications/remove` and `POST /applications/keep` (session only) serve
    them, and `GET /applications` and the timeline give `kept`. The application and job pages
    share `QueueActions` (`app/queue-actions.tsx`). Use a labelled star icon when `canStar`
    and a circle-minus icon for removal. Keep the extra confirmation before removal.
  Since slice 3 Applications also has a Queue view (`?view=queue`, `queueRows`,
  `apps/web/src/applications.ts`): every application not yet sent, in the order Northstar works on them (being
  prepared, starred then freshest, then waiting for his OK, oldest first). Each row opens its job's
  page and uses the same controls where available. The filled yellow star is the only starred
  marker in the queue. Since NS-431 it shows "In queue" and "Needs you" apart, each
  exactly its chip's bucket, and its actions show at once; "Finish it yourself"'s intro is worded
  by the cards' kinds (`handsIntro`: a person-check only for one, "may have gone out" whenever a
  card may have), and Applications' title row wraps on a phone.
  Since NS-417 (#992, Paul's choice on #993) Remove has an undo, "Put it back": `putBackInQueue`
  (`queue-actions-write.ts`) moves the application `withdrawn` → `queued` by `user` (reason code
  `put_back`), only while its newest status move is Paul's own `removed_by_you` removal
  (`transitionApplication` checks it in the move's transaction; `NotPutBack`). Its closed requests
  stay closed, so Northstar prepares it again. Each removal and put-back has its own key per round
  (`removeKey`, `putBackKey`), so a job can go out and back more than once. `withdrawn` is still an
  ending for every reader of open applications (`isTerminal` is an explicit list now). The API's
  `POST /applications/put-back` (session only) serves it; the timeline and `GET /jobs/detail` say
  `canPutBack` (`readPutBackable`), and the button (`PutBack`, `app/queue-actions.tsx`) shows right
  after a removal, under the Queue view's removal line, and on the job's and application's pages.
  Before the move it closes again anything the removal left open (a removal that stopped between
  its move and its closes), and refuses while one can't be closed (`StillClosing`, a 503) or the
  posting closed since (`PostingClosed`, `409 posting_closed`; no button). A put-back names a new
  preparation run (`readPipelineWork`'s `resumeKey`), so it needn't wait for the next day. No rule
  ever approves its later rounds: the removal's withdrawals count as Paul's (`applicationDeclinedBefore`).
  Since NS-414 (#984) Activity also has "Your results" (`src/results.ts`), from the API's
  `GET /pipeline/results` (session only): `results` (`packages/domain`, `pipeline-metrics.ts`,
  plain code over `readApplicationHistories`) gives this week's applications (since Monday, UTC),
  those Northstar sent (`auto` or `approved`) and those a rule sent, the time saved as a fixed
  estimate (`MINUTES_PER_APPLICATION`, 20 for each application Northstar sent, always said as an
  estimate), and the reply and interview rates by job site and by resume (`RESUME_VARIANTS`: made
  for the job, reworded by Claude, or answers Paul edited) with `rate`'s Wilson interval and
  "too few yet" rule. `readApplicationHistories` now also gives each application's newest
  `submittedVia` and the resume its newest stored package sends (`edited` when an `approval_edit`
  names its request, `reworded` when its resume PDF is a tailored version with `rewordedFrom`,
  else `tailored`). One next step: jobs, the queue, "Send applications for me" when no rule is on,
  else the metrics page. No new data, no migration.
  Since NS-425 (#1011, Paul's audit) they tell the truth from day one:
  - **Rules.** The built-in "Your profile only" rule counts as sending by itself (`operatingMode`'s
    `profileOn` and `anyRuleOn`, from Status's `agent:profile-send`); rules saved outside the
    screen still read "Custom sending rules" first. The week says "with no click
    from you", never "your own rule".
  - **Replies.** Without Gmail connected and working (`GET /setup`), "Heard back", "Asked to
    interview" and the metrics page's mail steps read "connect Gmail to see this" at 0 (a count
    above 0 is real and still shows; `repliesState`, `stageCount`). Connected, open status proposals add "N emails to check in the
    Inbox".
  - **Day one.** Activity's jobs section says what Northstar needs first until a resume, the jobs
    wanted and somewhere to look exist (`noMatchesLine`), and "Your results" stays hidden until the
    first application went out (`showResults`).
  - **Counting.** A tick of saved answers on a career site's package (NS-162 slice 3) is no edit:
    an edit counts only when some edit in the chain changed more than `laterPageValues`. The week
    starts on Monday where Paul lives (`weekStartIn`: his stored alert zone, else `ALERT_TIME_ZONE`,
    else the machine's). `newestMatches` leaves out a job with an application. The metrics' band
    is the one when Paul applied (the newest score at or before the first `submitted` move, else
    the first after it).
  Since NS-432 (#1024, the first-hour walk) one meaning per word and one main button per card:
  - Account's row for the sending rule reads "Sending without asking"; "Sending applications" is
    the `auto_apply` switch's name only.
  - "Your results"' step goes to "Finish it yourself", then To approve, when either waits
    (`resultsNext`' `waiting`).
  - A "Finish it yourself" card shows one main step (`splitActions`: the first of
    `cardActions`), the rest under "Other options", and Pre-fill only while the extension can
    work (`GET /handoffs`' `extensionReady`: an extension key is set; `handoffCards` requires it).
    A card that may have gone out, or whose page changed, keeps its steps and the pages to check in
    view (`cardSteps`).
  - A stop has one feed line in the card's words (`HANDOFF_STOP_WORDS`, `packages/domain`
    `feed.ts`, a copy of the card's `REASONS` held by `handoff-words-parity.test.ts`), with no site
    named. `handoff.opened` is left out of the feed and timelines (`FEED_HIDDEN_TYPES`,
    `feedShown`). The stop's push uses the same words (`pushWords`, mirrored in `sw.js`).
  - A fit whose title, pay or place couldn't be checked reads "Fit 100 on what Northstar could
    check, 2 unknown" (`fitWords`' `why`, `unknownChecks`).
  - A form Northstar hasn't sent before (`new_form`) is medium risk, "Check these first", so a
    group approve never takes it.

  No Profile Grade handoff or share card yet; the share card waits
  on a Publish gateway ADR and Q-10.

- The voice profile (NS-136, ANS-007/008) in `packages/profile/src/voice/`, plain code, no model:
  - `measureVoice` turns 5–10 writing samples into a style guide (sentence length, contractions,
    "I"/"we", exclamation marks, phrases used in 3+ samples), rendered by `renderVoiceGuide` for
    the answer-draft route.
  - `avoidedPhrases` finds phrases Paul deleted from 3 different drafts (`deletedPhrases` over
    each draft and approved text).
  - `draftAnswer` takes an `avoid` list: it tells the model, and a draft that still has one of
    those phrases becomes `needs_human` (`voice`).

  Since NS-185 also storage (`packages/db`, `voice-schema.ts`, `voice-write.ts`, append-only):
  versioned `voice_profile` (measurements and phrases, never sample text), Paul's keep/drop
  `voice_review` (every phrase decided; the newest reviewed version counts) and `voice_edit` (only
  the phrases he deleted from a draft, once per approval `subject`). `loadVoice` (`voice/store.ts`)
  gives `draftAnswer` its guide and avoid list, `recordEdit` stores an edit's deleted phrases, and
  `avoidedFromDeleted` learns from them. Since NS-222 also `profile voice` and `profile voice
  review` (`voice-cli.ts`; `readNewestVoice` in `packages/db`). No caller records edits yet.
  Since NS-324 (slice 3) also in the app: the API's `GET /profile/voice`, `POST
  /profile/voice/samples` and `POST /profile/voice/review` (session only, `apps/api/src/voice.ts`).
  Samples pass `sampleProblem` (the command's rules; `measureVoice` uses it) and are measured by
  `measureVoice` and stored as a new version by `saveVoiceProfile`; the samples are never stored,
  and a refusal names a sample by its place only (`invalid:empty:<n>`). A review goes through
  `reviewVoiceProfile` (`409 changed` when it doesn't decide every phrase of the newest version).
  `readNewestVoice` also gives the measurements and the newest review's kept phrases. The web
  app's "How you write" (`/settings/voice`, `src/voice-settings.ts`), listed on `/settings`.

- NS-530 added profile scanners (GitHub, LinkedIn export and open tab, Paul's site, consistency
  with the official record, keywords against matched jobs) that store fixed finding codes, never
  page text; see `docs/history/tickets.md` and `specs/NS-530/spec.md`.
- NS-554 added the Profile grade (GRD-001/002): plain code over the scanners' newest scans, five
  weighted parts and a fix for every lost point, shown and run from `/settings/profile/grade`;
  see `docs/history/tickets.md` and `specs/NS-554/spec.md`.
- NS-556 added the grade's history (GRD-004): a snapshot stored with each scan (append-only,
  migration 0198) and a line chart with a table on `/settings/profile/grade`; see
  `docs/history/tickets.md` and `specs/NS-556/spec.md`.
- NS-558 added drafted replacements for the grade's text fixes (GRD-003): "Draft it" for the
  LinkedIn About and GitHub README fixes, every sentence citing Paul's stories or resume lines, and
  a link to the saved summary for the headline; see `docs/history/tickets.md`.
- NS-566 made keyword checks count another spelling of a technology as the same skill
  (`STACK_ALIASES`, a fixed list: "Postgres" covers "PostgreSQL"); scoring only, no claim added.
- NS-567 let a tailored resume add a skill the job asks for when only Paul's current LinkedIn or
  site import names it (ADR-0096): skills only, never a line; see
  `docs/history/tickets.md`.
- NS-589 let a resume line's own text (not only its tools list) make it relevant to a job and
  cover a requirement in the pre-send score, only for lines on the page; no new claim. See
  `docs/history/tickets.md`.
