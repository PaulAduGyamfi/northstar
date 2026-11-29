# NS-308: Plain names for Northstar's parts in feed and status lines

Status: in progress
Issue: #537 (Parent: #493)
Requirements: UX-020 (plain words), OBS-002 (the feed), RES-013 (health)
Rules that apply: `.claude/rules/web.md` (plain words), AGENTS.md

## Why
Since NS-305 the words around a name in a feed line are plain, but the name itself is still a
code: "You switched off source:lever", "anthropic is working again". The web app already has a
table of plain names (`partName`, `apps/web/src/plain-words.ts`, NS-292) that the Health page and
the Pipeline use, but the feed text is built in `packages/domain` and can't use it.

## Behavior
Only words change. Codes, payloads, events and the API's answers are unchanged.

1. **One table in `packages/domain`** (`src/part-names.ts`).
   - `PARTS` holds the fixed names. Examples: `auto_apply` is "Sending applications" and `gmail`
     is "Your Gmail".
   - `SITES` holds the job sites. Examples: `lever` is "Lever" and `hn_hiring` is "Hacker News
     hiring posts".
   - `ROUTES` is new. It names each model route by its job, for example `mail-classify` is
     "Sorting your email" and `job-extract` is "Reading job postings".
   - `partName(code)` gives the name for a part:
     - `source:<site>` is "New jobs from <site>".
     - `adapter:<site>` is "Applying on <site>".
     - `ats:<site>` is "<site> application pages".
     - `agent:<route>` is the route's words.
     - `board:<site>:<id>` is "A job board on <site>".
     - An unknown code is "A part of Northstar". It is never the code itself.
   - `siteName(code)` gives a site's name. An unknown site is "a job site".
2. **`feedLine`** uses `partName` for a switch's subsystem and a breaker's dependency, and
   `siteName` for a board's site. Inside a sentence a name's first word is lowercased unless it
   is a proper name (`inSentence`). Two examples: "You switched off new jobs from Lever" and "AI
   help (Claude) is working again". A line that starts with the name capitalises it.
3. **`systemHealth`** doesn't change. Its reasons name no part. Each row's `subsystem` code is
   worded on the page by the web app's `partName`.
4. **The web app's copy** (`apps/web/src/plain-words.ts`). `apps/web` doesn't depend on
   `packages/domain`: adding that dependency would mean a lock-file change and transpiling for
   Next.js. So the web keeps its own copy of the three tables and the two functions, and a parity
   test (`apps/web/src/part-names-parity.test.ts`) imports the domain file and checks that the
   tables match and that both functions give the same answer for every known code. The web's own
   fallbacks then match the domain's: "A part of Northstar" and "a job site".
5. **Coverage test** (`packages/domain`).
   - Every fixed name in `SUBSYSTEM_PATTERN` and every site in `ATS_KINDS` / `WATCH_KINDS` has an
     entry. Both lists are read from `packages/db/src/*` as text, because domain can't import db.
   - Every route folder in `packages/prompts/prompts/`, plus `job-embed`, has an entry.
   - The breaker names `anthropic`, `openai`, `gmail`, `calendar` and `push` have entries.

## Acceptance criteria
- [ ] `partName` and `siteName` in `packages/domain`, with the coverage test above and a test that
      an unknown code or site falls back to plain words.
- [ ] Feed lines name switches, breakers and boards through them, with exact-string tests.
- [ ] The web copy matches the domain table (parity test). The tests for the web's own names are
      updated to the exact new strings.
- [ ] No code, payload or API answer changes.

## Out of scope
- Adding "handoff" and "tier" to the web BANNED list. That waits for agent 3's Today and Queue
  work.
- Health reasons that name a command (`jobs watch retry`). That belongs to the Health ticket
  (agent 1).
- `apps/web` pages.
