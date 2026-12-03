# NS-324: Build your profile in the app

Status: draft
Issue: #570 (Parent: #493, Paul's beta launch). Words held to #574's standard.
Requirements: GRW-001…004 (growth tracks, settings, weekly plan), ANS-007/008 (voice), CPG-001…
(stories), DX-009 (thesis), DX-010 (independent work), DX-011 (employment facts).
Rules that apply: AGENTS.md, `.claude/rules/db.md` (growth, voice, story, thesis, facts tables are
written only through their write paths), ADR-0004 (no fabrication), ADR-0018 (session only).

## Why

Profile building works only from the terminal (`profile interview`, `profile growth …`,
`profile voice`, `profile work|thesis|facts set`), so someone who has never used one can't do it.
Move each into the app with **the same checks as the command**, and **no new model routes**.

## Slices (one PR each)

1. **Growth tracks** (PR #596, merged; issue item 2).
2. Independent work, positioning thesis and employment facts (item 4), as three PRs:
   2a. **Independent work** (PR #615, merged): a form over `parseIndependentWork`.
   2b. **Employment facts** (PR #623, merged): a form over `parseOfficialRecord`.
   2c. **Positioning thesis** (PR #626, merged): a form over `thesisProblems` that cites resume lines.
3. **Voice samples** (item 3, PR #631, merged): paste 5–10, see the guide, keep or drop each phrase.
4. Story interview (item 1): the fixed STAR script, answers saved as you go, the drafted story
   with its quotes, Approve and Edit (the existing `story-draft` route through the API's gateway),
   as two PRs: 4a. **The API** (PR #635), 4b. **the page** (this PR).

## Slice 1: growth tracks

### Behavior

**API** (`apps/api/src/growth-tracks.ts`, session only, wired in `bin.ts`):

- `GET /growth/tracks`: the current tracks in order, each with its key, name, kind, status,
  priority, target day, days before it counts as untouched, next step (title and minutes), goal,
  "done when" and milestones (title, done day), plus the planner's settings (stored or default).
  Nothing about touches or check-ins.
- `POST /growth/tracks` `{ tracks }` (at most 50, each field held to the file's own limits, a
  1 MiB body so the largest list the file allows still saves): saves the whole list as the next version.
  - A track with no key is new. Its key comes from its name (`newTrackKey`: lowercase words
    joined by dashes, made unique with `-2`, `-3`…). A track that keeps its key keeps its
    check-ins.
  - Leaving a track out removes it. Its past time still shows in last week's review (stand-ins,
    NS-214).
  - **The command's own checks:** any text holding `|`, a line break or a control character is
    refused (`400 invalid`, naming the track by its place). The list is then written in the
    file's own format (`formatGrowthTracks`, `packages/profile`) and read back by
    `parseGrowthTracks`. A problem there is `400 invalid` with the track's place. Only what the
    parser accepts is stored, through `setGrowthTracks`.
  - Answers `set` or `unchanged` and the track count.
- `POST /growth/settings` `{ weeklyMinutes, wipLimit, blockMinutes, maintenanceMinutes,
  minFocusSessions }`: checked by `parsePlanSettings` (a refusal is `400 invalid:<fields>`), then
  `setGrowthSettings`.
- `POST /growth/plan`: plans this week the way `profile growth plan` does (`planWeek` over the
  current tracks and settings, `saveWeekPlan`). A week already planned stays as it was
  (`already`). No tracks is `409 no_tracks`.
- Track text is Paul's own: it never goes into a span, event or error (the write paths' rules).

**Web** (`/grow/tracks`, "Your skills and projects", in the Grow section):

- Each track as a card of plain fields: name, what it is (project, course, certification,
  skill), whether you're working on it now, how much it matters (1–5), a target day, the next
  step and its minutes, the goal, "you're done when", and milestones with a done day each. "Add
  a skill or project" and "Remove" on each.
- One "Save" for the list. The answer is in words: "Saved." / "Nothing changed." / which card to
  check.
- "How much time you have": the five planner settings in words (hours a week, skills in focus at
  once, a focus session's minutes, a short session's minutes, focus sessions a week), with Save.
- On `/grow`: a "Plan my week" button, always there once you have skills ("Planned your week." /
  "This week is already planned.")
  and a link to "Change your skills and projects". The empty Grow page points there instead of
  to a command.
- Body text 18px or more, tap targets 48px, at 390 and 1280 wide with nothing scrolling sideways.

### Acceptance criteria

- [ ] `formatGrowthTracks` then `parseGrowthTracks` gives back the same tracks (tests).
- [ ] `POST /growth/tracks` refuses what the command's parser refuses, refuses `|` and line breaks
      without storing anything, keeps keys, makes unique keys for new tracks, and never echoes
      track text in an error (tests over a real http server with fake ports).
- [ ] `POST /growth/settings` refuses out-of-range values by field name only; `POST /growth/plan`
      plans once a week (tests).
- [ ] The web words pass `plain-words.test.ts` and the readability check; screenshots at 390 and
      1280.
- [ ] `/verify` green for `packages/profile`, `apps/api`, `apps/web`.

### Failure modes

- The database can't be read or written: `503 unavailable`, and the page says it couldn't save,
  with Try again.
- A stale page saves over a newer list: the newest save wins as a new version. Every version is
  kept, append-only, and nothing is lost.

### Observability

The write paths' own spans and events (`growth.tracks_set`, `growth.planned`, versions and counts
only); `api.request` per call.

### Out of scope

Logging time and the weekly review (already on Grow), calendar blocks, the other three slices.

## Decisions made without Paul (ADR-0016)

- **Over ~300 lines.** About 1,700 lines with tests and docs: the API, the page and their tests
  belong together (the page can't be checked without the endpoints). Splitting the plan button and
  settings out would have saved about 300 lines and added a PR for no gain in review.
- **A new read in `packages/db`, no schema change.** `readGrowthKeysEverUsed` reads keys across
  versions, touches and check-ins, read-only.

- **Validation through the file format.** Building a second validator would drift from the
  command's. Writing the list in the file format and reading it back with `parseGrowthTracks`
  makes them the same check; refusing `|` and line breaks first means the round trip can't
  reinterpret Paul's words as options.
- **Keys made from names.** The file's key is a terminal idea. The page never shows it; new
  tracks get one from their name. A new track's key is unlike any key used before (any version, touch or check-in,
  `readGrowthKeysEverUsed`), so a removed track's time never comes back under a new one.

## Slice 2a: independent work

### Behavior

**API** (`apps/api/src/independent-work.ts`, session only, wired in `bin.ts`):

- `GET /profile/work`: the newest stored entries (title, start and end month, link, lines) and
  the 20-second answer `profile work show` prints (`twentySecondAnswer` over the entries and the
  official record), or null with `answerTooLong` when the newest title can't fit.
- `POST /profile/work` `{ entries }` (1–10, each field held to the file's limits, a 64 KiB body):
  - **The command's own checks:** a `|` in a title or link, or a line break or control character
    anywhere, is refused first (`unwritableWork`). The list is then written in the work file's
    format (`formatIndependentWork`, `packages/profile`) and read back by `parseIndependentWork`.
    A refusal is `400 invalid_entry:<n>`, the entry's place only. Only what the parser accepts is
    stored, through `setIndependentWork`.
  - Answers `set` or `unchanged` and the entry count.
- Entry text is Paul's own: it never goes into a span, event or error.

**Web** (`/settings/work`, "Work since your last job", under "Your details" on `/settings`):

- The spoken answer first ("When someone asks what you've been doing"), then a card per project or
  course: name, month started, month finished (empty while ongoing), a link, and 1–6 lines of
  what you did. Add and Remove; one Save; answers in words ("Saved." / "Nothing changed." / which
  card to check).

### Acceptance criteria

- [ ] `formatIndependentWork` then `parseIndependentWork` gives back the same entries (tests).
- [ ] `POST /profile/work` refuses what the parser refuses, refuses `|` in a title or link and
      line breaks without storing anything, keeps `|` inside a line, and never echoes entry text
      in an error (tests over a real http server with fake ports).
- [ ] The web words pass `plain-words.test.ts` and the readability check; screenshots at 390 and
      1280.

### Decisions made without Paul (ADR-0016)

- **Slice 2 split in three.** Each of work, facts and thesis has its own parser and page; one PR
  each keeps every diff near the size limit and reviewable.
- **Over ~300 lines.** About 950 with tests and docs (about 500 without tests): the format, API,
  page and their tests belong together.
- **No way to clear every entry.** The command's parser refuses an empty file, so the app does too
  (`min(1)`); the newest version stays until Paul saves another.

## Slice 2b: employment facts

### Behavior

**API** (`apps/api/src/employment-facts.ts`, session only, wired in `bin.ts`):

- `GET /profile/facts`: the current official record, each job's employer, title, start and end
  date (null while Paul still works there), as stored ("YYYY-MM" or "YYYY-MM-DD").
- `POST /profile/facts` `{ positions }` (1–50, each text at most 200 characters, a 128 KiB body):
  - **The command's own checks:** a `|`, a line break or a control character in an employer or
    title, or an employer starting with `#` (which the parser would skip as a comment, dropping the
    job), is refused first (`unwritablePosition`). The list is then written in the record file's
    format (`formatOfficialRecord`, one job a line) and read back by `parseOfficialRecord`. A
    refusal is `400 invalid_position:<n>`, the job's place only; a read-back with a different count
    is refused too. Only what the parser accepts is stored, through `setEmploymentFacts` (a new
    record supersedes the old; the same record stores nothing).
  - Answers `set` or `unchanged` and the job count.
- Employers, titles and dates never go into a span, event or error.

**Web** (`/settings/facts`, "Your past jobs", under "Your details" on `/settings`):

- A card per job: company, job title, month started, "I still work here", month left. Add and
  Remove; one Save; answers in words. A month box shows a stored day's month, and the day stays
  until Paul picks another month (`pickMonth`), so saving unchanged stores nothing.

### Acceptance criteria

- [ ] `formatOfficialRecord` then `parseOfficialRecord` gives back the same record (tests).
- [ ] `POST /profile/facts` refuses what the parser refuses, refuses `|`, line breaks and a leading
      `#` without storing anything, and never echoes a fact in an error (tests over a real http
      server with fake ports).
- [ ] The web words pass `plain-words.test.ts` and the readability check; screenshots at 390 and
      1280.

### Decisions made without Paul (ADR-0016)

- **Caps the file doesn't have.** 50 jobs and 200 characters per name, so the body has a limit; a
  real record is far smaller.
- **The facts check stays in the terminal.** `profile facts check` compares the resume with this
  record; showing its result on the page is left for later.

## Slice 2c: positioning thesis

### Behavior

**API** (`apps/api/src/thesis.ts`, session only, wired in `bin.ts`):

- `GET /profile/thesis`: whether a resume is imported, its lines (each atom's id and verbatim
  quote; the id is only a form value) and the newest thesis with the lines it cites.
- `POST /profile/thesis` `{ text, atomIds }`:
  - One line of 1–200 characters after trimming, or `400 bad_shape`.
  - No resume: `409 no_resume`.
  - **The command's own check:** `thesisProblems` (checkThesis plus lines that aren't in the
    profile) with the current month. A refusal is `400 invalid:<kinds>`, the kinds in a fixed order,
    never the number or name that failed.
  - Then `saveApprovedThesis`: a line not in the current import is `409 resume_changed`.
  - Answers `saved` or `unchanged` and the version.
- The thesis is Paul's words: never in a span, event or error.

**Web** (`/settings/thesis`, "Your one-line summary", under "Your details" on `/settings`):

- One sentence box, the resume's lines as ticks, Save. Each problem the API names in its own
  plain sentence. With no resume, a link to add one. No drafting: the command's model draft stays
  in the terminal (off by default).

### Acceptance criteria

- [ ] `POST /profile/thesis` refuses what `profile thesis set` refuses, names problems by kind only,
      and stores nothing on a refusal (tests over a real http server with fake ports).
- [ ] The web words pass `plain-words.test.ts` and the readability check; screenshots at 390 and
      1280.

### Decisions made without Paul (ADR-0016)

- **Problems by kind, not by word.** The command prints the failing token; the page says "a number
  in it isn't in the lines you ticked" instead, so no error carries Paul's words.
- **No drafting in the app.** Drafting is a model call that is off by default; the issue asks for no
  new model routes, so the page is for writing and checking only.
- **Atom ids reach the browser as form values.** They are never shown; the API checks each one
  against the profile, and the save path against the current import.

## Slice 3: voice samples

### Behavior

**API** (`apps/api/src/voice.ts`, session only, wired in `bin.ts`):

- `GET /profile/voice`: the newest measured version (its number, measurements and phrases),
  whether Paul has reviewed it and the phrases his newest review of it kept, or null.
  `readNewestVoice` (`packages/db`) now also gives the measurements and the kept phrases; no
  schema change.
- `POST /profile/voice/samples` `{ samples }` (at most 11 strings of 60,000 characters, a 2 MiB
  body): the command's own rules through `sampleProblem` (`packages/profile`, which
  `measureVoice` now uses): 5–10 samples, each with words and at most 5,000 of them, else
  `400 invalid:count`, `invalid:empty:<n>` or `invalid:too_long:<n>` (the sample's place only).
  Then `measureVoice` and `saveVoiceProfile`, a new version. The click is Paul's `--save`.
  Answers the version and the phrase count.
- `POST /profile/voice/review` `{ version, keep, drop }` (phrases held to the tables' 50 × 80
  characters): `reviewVoiceProfile`, which checks every phrase of the version is decided once.
  A refusal (a newer version, or phrases that don't match) is `409 changed`.
- Samples are read in memory only: never stored, logged, or put in an error or span. Phrases are
  shown back to Paul only.

**Web** (`/settings/voice`, "How you write", under "Your details" on `/settings`):

- What the measure noticed, in plain sentences from the numbers (`guideLines`), and the phrases as
  ticks: ticked means drafts may use it. They start at his last review's choice, else all kept.
  Save sends every phrase once as keep or drop.
- "Measure new writing": 5 boxes, up to 10 ("Add another box", "Take off the last box"); empty
  boxes are left out. Each problem names the box Paul sees (`boxOf`). The boxes clear after a
  measure.

### Acceptance criteria

- [ ] `POST /profile/voice/samples` refuses what `profile voice` refuses, by the sample's place
      only, and stores nothing on a refusal; a measure stores counts and phrases, never a sample.
- [ ] `POST /profile/voice/review` stores only a decision on every phrase of its version.
- [ ] The web words pass `plain-words.test.ts` and the readability check; screenshots at 390 and
      1280.

### Decisions made without Paul (ADR-0016)

- **Measuring stores a version at once.** The command shows the guide first and stores only with
  `--save`; on the page the click to measure is the confirmation, and a version only reaches
  drafting once Paul saves his choice of phrases (as before, an unreviewed version is never used).
- **All phrases start ticked** before the first review, so Save is one click; he unticks any he
  doesn't want.
- **`readNewestVoice` gives more fields** (the measurements and the kept phrases). A read change,
  no migration.
- **Diff size:** about 1,100 lines with tests and docs, over the ~300 guideline. The API, page,
  shared measuring rule and tests belong together.
- **Measuring is linear in the phrases found** (the security review): ten copies of one long text
  took about 9 s with the old pairwise filter and 128 ms now, with the same result.

## Slice 4a: story interview, the API

### Behavior

**API** (`apps/api/src/story-interview.ts`, session only, wired in `bin.ts`): `profile interview`
one step per request, with the command's own pieces:

- `GET /profile/interview[?atom=<id>]`: the next resume line to tell a story about (the one asked
  for, else the one with an open interview, else the first with no story and not skipped:
  `nextAtomForInterview`), its role, the open interview's id (read-only `readOpenInterviewFor`:
  looking opens nothing), the script with Paul's answers so far, any follow-ups he answered, the
  follow-ups waiting for an answer, a checked draft waiting for Approve, and his approved stories'
  titles and tags. `atom: null` when no line is left.
- `POST /profile/interview/start` `{ atomId }`: `startInterview` (a rerun returns the open one).
- `POST /profile/interview/answer` `{ interviewId, position, answer }` (at most 4,000 characters, a
  32 KiB body):
  `recordAnswer` with **the server's question**: the script's own (`SCRIPT`), or for a position
  after it the follow-up the model asked, held on the server; never text from the browser. A
  required script answer may not be empty (`400 empty`); an optional one and a follow-up may, as
  the command allows; a follow-up the
  server no longer holds is `409 expired` (Paul drafts again; his answers are stored). The first
  answer at a position stays.
- `POST /profile/interview/draft` `{ interviewId }`: once every script question is answered
  (`409 not_finished`), one round through **`draftStoryOnce`**: the `story-draft` route through the
  API's gateway (the `agent:story-draft` switch, the `anthropic` breaker, the spend cap) and then
  `validateStoryDraft`, the command's own provenance check, now one shared function both use.
  Each round is recorded by `recordDraftOutcome`, as the command does. It answers:
  - `rejected` with a reason (`provenance`, `refused`, `cut_off`, `malformed`) and, for
    provenance, the parts that failed by name only (the problem text can quote invented words);
  - `follow_ups` (once per interview, only before any is answered, as the command asks them): the
    model's questions, held on the server for the answer endpoint;
  - `draft`: the checked story (title, four parts with their quotes, tags) and a random draft id.
    The draft is held on the server.
  A held-back call is `503 paused`; a second draft while one runs is `409 busy` (only the request
  that set the flag clears it); after 10 rounds for one interview it is `409 too_many_rounds`, so
  redrafting stays bounded even with no spend cap set.
- `POST /profile/interview/approve` `{ interviewId, draftId }`: `saveApprovedStory` with **the
  draft this server held**, only when the id matches (`409 expired` otherwise; never a story sent
  by the browser), then the Career DNA rebuild the command runs (a refused or failed rebuild is
  `careerDnaLater: true`; the story stands).
- `POST /profile/interview/skip` `{ interviewId }`: `abandonInterview`.
- An interview not Paul's is `404 not_found`; one already approved or skipped is `409 closed`.
- Held drafts and follow-ups live in this server's memory for an hour from when each was made, at
  most 20 interviews (one still drafting is never pushed out); a
  restart forgets them and Paul drafts again. Answers and stories never go into an error or span:
  a failure is `503 unavailable` with the error's class on the span.

**Shared code:** `draftStoryOnce` (`packages/profile`, `interview.ts`): one call and its check,
used by `runInterview` and the API, so the check can't drift between them. `readInterview` and
`readOpenInterviewFor` (`packages/db`, `story-write.ts`, read-only).

### Acceptance criteria

- [ ] Only a draft that passed `validateStoryDraft`, held by the server, can be approved
      (tests over a real http server with fake ports).
- [ ] Stored questions come from the server: the script, or the model's held follow-up.
- [ ] `profile interview` behaves as before (its tests unchanged and passing).

### Decisions made without Paul (ADR-0016)

- **Two PRs for slice 4:** the API first (this one), then the page.
- **Drafts and follow-ups held in the API's memory,** not stored: no schema change, and a restart
  only means drafting again. The command keeps them in memory too.
- **No new on/off setting.** The command has none: drafting is held by the `agent:story-draft`
  switch, the `anthropic` breaker and the spend cap, and the app uses exactly those.
- **"Edit" waits for the page slice** and stays inside the check: an edited story would need the
  provenance check again, so 4b offers "Draft again" instead of free editing.

## Slice 4b: story interview, the page

### Behavior

**Web** (`/settings/stories`, "Your stories", under "Your details" on `/settings`;
`src/stories.ts`, `app/settings/stories/*`), over slice 4a's endpoints only:

- The next resume line with its role, then the five script questions in the page's own words
  (`SCRIPT_WORDS`; the command's wording talks about the terminal, and the server stores its own
  with each answer). A saved answer shows as text: the first answer at a position counts.
- "Save and draft my story" opens the interview if needed, sends only the unsaved answers in order
  (`unsaved`: a required empty one is named first), then asks for a draft, with a 3-minute limit
  (`STORY_TIMEOUT_MS`; the proxy allows 4).
- Follow-ups show as their own form (one may be left empty), then draft again.
- A draft shows its title, the four parts each with the quotes from Paul's answers, and its tags in
  words (`tagWords`; an unknown tag is left out), with "Keep this story" (the page's one main
  button), "Draft again" and "Skip this line". A thrown-away draft says why and names its parts in
  words (`rejectedLines`); every refusal is worded by `stepProblem`, never a code.
- "Stories you kept": titles and tags.
- The page never sends story text: Keep sends the interview and draft ids.
- Each step is a plain function over a `post` port (`saveAnswers`, `sendFollowUps`, `requestDraft`,
  `keepStory`, `skipLine` in `src/stories.ts`), tested with a fake. The interview is keyed on the
  resume line only, inside `StoryArea`, which stays mounted: a new interview id never throws away
  what Paul typed, and the words after Keep or Skip stay on screen while the next line shows.
  Answers saved on the page show as text at once; a failed answer is never reloaded over. When the
  server forgot the follow-ups, the page goes back to "Draft my story".

### Acceptance criteria

- [ ] The words pass `plain-words.test.ts` and the readability check; screenshots of the questions
      and a draft at 390 and 1280.
