# ADR-0086 — A public Career DNA preview that keeps nothing

**Status:** Accepted as written (Paul, 2026-12-18, in agent 2's session: "Accept as written",
with the answers below; relayed to the orchestrator as "I approve all") · **Date:** 2026-12-18 ·
**Amends:** ADR-0081 item 6 (a second public endpoint)

## Context
DNA-010 (deferred, P4) asks for a free public Career DNA. Anyone uploads a resume and gets their
own report, which leads them into Northstar. The requirement says it "needs an ADR covering data
retention and deletion, abuse, cost per report and consent before it is built". It also depends on
Q-02 (multi-tenant), which is still open (`docs/open-questions.md`). NS-540 (#1362) is the first
build. Its parent is #1257, workstream 5. The backlog's spike NS-131 (DNA-009 and DNA-010) is
answered for DNA-010 by this record.

This differs from the share card (ADR-0081) in four ways that force the choice:
- **A stranger's resume.** The share card shows Paul's own approved view. Here, a person with no
  account sends a file that Northstar parses and sends to a model.
- **It costs money.** Each report calls `profile-extract` (`packages/profile/src/route.ts`): tier
  `mid` (`claude-sonnet-5-5`), output up to 16,000 tokens, no input cap, adaptive thinking.
  Anyone on the internet can spend it.
- **It can't be bound to an approval.** There is no user to approve anything. The switch and the
  limits are the only guard.
- **Nothing to save into yet.** There are no accounts for other people until Q-02 is decided.

Facts the decision builds on:
- **Uploads.** The resume upload (`apps/api/src/resume-upload.ts`, `prepareUpload`):
  - checks the name, the extension (`kindOf`, not exported today), base64 and the decoded size
    (5 MiB) before decoding;
  - then checks the first bytes (`looksLike`).
- **Parsing.** `resumeBytesToText` (`packages/profile/src/text.ts`) parses on the API's own
  thread:
  - pdf.js with no time limit, up to `MAX_PDF_PAGES` (20, a constant);
  - DOCX through mammoth after a 20 MiB inflate check.
- **Public routes.** `server.ts` reads and JSON-parses a body before any handler runs.
  `checkPublic` allows `"public"` only on a GET page with a `:token` template. Every public
  refusal is the same 404.
- **The rubric.** The Career DNA rubric (`buildCareerDna`, `packages/profile/src/career-dna/report.ts`)
  is pure code over atoms and stories. It runs on an extraction held in memory.
- **The market gap.** The gap comparison (`careerDirections`, `evidenceGaps`) needs a store of
  jobs. Today the only store is the candidate's own jobs, and those reflect Paul's private search.
- **GitHub.** The public GitHub reader (ADR-0065, `apps/api/src/github-project-fetch.ts`) reads a
  repository URL, not a username. It is limited to 40 requests an hour.
- **Spend.** Spend is metered per candidate in `llm_spend`. `spendHold`
  (`packages/llm/src/budget.ts`) checks a route's own cap (ADR-0044) after the global daily and
  monthly caps, which sum every route.
- **Model calls.**
  - Calls retry twice (`anthropic-client.ts`).
  - Sonnet calls carry server-side fallbacks (`request.ts`).
  - The cached system prompt is billed as a cache write on a miss.

## Decision
1. **Off by default, never on in the local beta.**
   - **The setting.** The switch is `PUBLIC_CAREER_DNA` in `apps/api/src/config.ts`. It defaults
     to `off`, and any value but `on` reads as off. It is not a database feature setting, so no
     signed-in page or preset can turn it on.
   - **The kill switch.** Pausing uses the route's own agent switch, `agent:career-dna-preview`.
     It already fits `kill_switch_subsystem_valid`, so no migration is needed. While it is paused
     the endpoint answers the same 404 as while the setting is off.
   - **Hosting.** As in ADR-0081 item 12, there is no public origin until Q-10. A hosted deployment
     needs its own ADR before this is turned on anywhere.
2. **One endpoint, one public POST shape.**
   - **Where.** `POST /try/career-dna` uses `auth: "public"` and lives in
     `apps/api/src/public-dna.ts` only.
   - **Changes to the API's request handler** (`server.ts`), reviewed as such:
     - `checkPublic` allows exactly one public POST, by its fixed path. Every other public endpoint
       is still a GET page on a template.
     - `handle()` skips the session cookie for it.
     - The JSON content-type check stays. Its `maxBodyBytes` is 2.8 MB: a 2 MiB file in base64,
       plus room.
     - Every refusal on that path carries the public headers, including the server's own 403, 413,
       415 and 400.
   - **The auth tests.** In `auth-modes.test.ts`, "refuses a public endpoint that isn't a GET page"
     and "refuses a public endpoint on a fixed path" each gain the one named exception, and a case
     that refuses a second one. The pin becomes `public-card.ts` and `public-dna.ts` only. These
     are assertion changes that Paul's acceptance of this record allows.
   - **The body.** JSON: the file's name and base64, and `consent: true`.
   - **Admission before reading.** The per-client and in-flight checks (item 5) run before
     `readBody`. They count requests whose bodies are still arriving. Over a limit, the API answers
     429 and closes the connection without reading the body.
   - **Origin is not an abuse control.** Any client that isn't a browser can set it.
   - **Answers.** While the switch or the kill switch is off, the answer is 404, the same as an
     unknown route. Once on, refusals are fixed codes: 400 `bad_file`, 400 `no_consent`,
     422 `unreadable`, 422 `too_long`, 429 `busy`, 503 `paused`. None names a reason that comes from
     the file.
   - **Headers.** Every answer carries `PUBLIC_CARD_HEADERS`: no-store, noindex, no-referrer and a
     strict CSP.
3. **The upload is checked like the resume upload, then parsed in a fenced-off worker.**
   - **Checks.** PDF or DOCX only. `kindOf` is exported for this, and the same `isBase64`,
     decoded-size and `looksLike` checks run. The size limit is 2 MiB.
   - **Pages.** A new `maxPages` parameter of 5 for this caller. Paul's own limit of 20 is
     unchanged. A DOCX has no page count, so for a DOCX the 2 MiB and the text cap are its only
     length limits.
   - **A worker thread.** Parsing runs in a `worker_thread` with `resourceLimits` (a 256 MB heap)
     and a 5-second wall clock, then is terminated. One parse runs at a time.
   - **pdf.js settings.** pdf.js gets `isEvalSupported: false` and `verbosity: 0`.
   - **Refusals.** A page that needs a scan is refused: no OCR runs for a stranger. Any parse that
     hits a limit answers `unreadable`.
   - **The text cap.** The text is cut to 8,000 UTF-8 bytes. Every token covers at least one byte,
     so this bounds input tokens at 8,000 whatever the script.
4. **Its own route, with a stated ceiling.**
   - **The route.** `career-dna-preview` is a new route with its own prompt file, copied from
     `profile-extract` v1 into `prompts/career-dna-preview/`. It also gets its own eval set in
     `evals/career-dna-preview/`, a line in `evals/src/routes.ts` and a tier pin, as
     `route-governance.test.ts` requires. Its tier move is recorded in ADR-0076's route list. It
     uses the `profile-extract` schema. It runs at tier `mid`, priority `low`, with:
     - `maxTokens` 2,000;
     - thinking off;
     - zero retries;
     - no server-side fallbacks;
     - a 30-second timeout.
   - **Amended 2026-12-19 (NS-540 part 1b, after Paul's live run of v1; see "Measured cost").**
     - **Prompt and output.** The route runs prompt v2 and returns `PreviewExtract` (at most ten
       verbatim bullets and their tools), not the copied prompt and the `profile-extract` schema.
       v1 filled the 2,000-token cap on short resumes.
     - **Thinking off.** On Sonnet 5.5 this is `between_tools`, since `disabled` is a 400 there.
     - **ADR-0076's route list.** The row for this route is Paul's edit, since that ADR is
       accepted.
   - **Containment.** It has its own breaker key, so strangers' failures never open the shared
     `anthropic` breaker for Paul's routes.
   - **The ceiling**, at the Sonnet 5.5 prices in `packages/llm/src/pricing.ts` ($2 input,
     $2.50 cache write, $10 output per million tokens):
     - input, at most 8,000 tokens: $0.0160;
     - the prompt as a cache write, about 3,000 tokens: $0.0075;
     - output, at most 2,000 tokens: $0.0200;
     - **$0.0435 a report, one attempt, no retry.**
   - **The binding limit.** The $5 route cap holds after about 115 reports at the ceiling, before
     the 200-a-day limit.
   - **The target.** A typical English resume of 8,000 bytes is about 2,000–2,700 input tokens. At
     about 1,200 output tokens, that is about $0.025. The target is a **measured average under
     $0.03**. It is recorded here before the switch can be on (open questions).
   - **No partial reports.** An extraction cut off at 2,000 tokens is refused as `too_long`, never
     shown partly.
   - **Provenance.** Every atom's source quote must appear word for word in the uploaded text,
     checked by plain code (ADR-0004). An atom that fails is dropped before the rubric runs.
5. **Limits against abuse.** All are counted in memory, with a size cap on each map. A full map
   refuses new clients, never clears.
   - **Per client.** 3 reports an hour.
     - The key is the socket's peer address only, grouped by /64 for IPv6, and held only as a
       salted SHA-256 (salt made at start-up). Nothing stores or logs the address or its hash.
     - `X-Forwarded-*` is never read until the hosting ADR names a trusted proxy.
     - Behind the local web app's `/api` proxy every request comes from 127.0.0.1, so locally this
       is one bucket.
   - **In all.** 2 requests at once (counted from the first byte) and 200 reports a UTC day.
   - **The route's own spend cap.** `career-dna-preview=5` is set in `LLM_ROUTE_DAILY_CAPS_USD`.
     The API refuses to start with the switch on and no cap for the route.
   - **Overshoot.** The cap is checked before each call, so in-flight calls (at most 2) can pass it
     by up to $0.087.
   - **No retries.** A held or failed call answers a fixed code and is never retried.
6. **Strangers' spend never touches Paul's caps.**
   - **Its own meter.** The preview's gateway meters `career-dna-preview` on its own: its global
     check is the route cap alone.
   - **Paul's sums.** Paul's daily and monthly sums leave that route out, so strangers can never
     push his spend over 80% or 100% and pause his own routes.
   - **The record.** Spend is still recorded in `llm_spend`, with the route name and cost only.
7. **Nothing is kept, and nothing of Paul's is read.**
   - **Memory only.** The bytes, the text and the extraction live only in the request's memory and
     the parse worker. They are never written to the database, a file, Temporal, an event, a span
     or a log.
   - **The answer.** A `PreviewView` in `packages/domain`, strict like `CardView` (ADR-0081 items 4
     and 5). It holds the archetype and each dimension's band, which are fixed names and words with
     no free text from the model.
   - **Its own footer.** `CardView`'s footer says the card is built from "this person's profile",
     which isn't true of a preview. So it carries its own fixed footer: "Built from one resume,
     scored by a fixed rubric. Nothing was saved."
   - **The span.** It records the route template, an outcome code, the page count and the cost.
     It never records the name, the text or a hash of either.
   - **Isolation.** The rubric and `buildCardView` take only the in-memory extraction. The preview
     binds no port that reads the install's atoms, stories, jobs, profile or card choices. A
     boundary test pins that.
   - **Prompt injection.** The route has no tools, and the resume goes inside `untrustedBlock`.
     Only fixed labels and bands come back, so injected text can at most change the uploader's own
     bands.
8. **Consent.**
   - **Before the upload, the page says, in plain words:**
     - the resume's text goes to Anthropic's model once, to build the report;
     - Northstar keeps nothing;
     - the report shows strengths in words only.
   - **The box.** It must be ticked, and the API refuses a request without `consent: true`.
   - **No email.** The page never asks for an email address.
   - **Someone else's resume.** A person can upload another person's resume. Since nothing is kept
     and only bands come back, the page asks that the resume be the uploader's own and goes no
     further.
   - **The page.** It is the web app's first public page apart from sign-in: `/try/career-dna`,
     outside `AppShell`, reading no session and showing nothing of Paul's. `.claude/rules/web.md`
     gains that rule in part 3.
9. **Left out of the first build**, each needing its own decision:
   - **A market gap.** It needs a job store that isn't Paul's private search. His jobs would show a
     stranger what he is looking for.
   - **GitHub.** The reader takes a repository link, not a username. Its 40 requests an hour are
     shared with Paul's own use.
   - **LinkedIn exports.** DNA-010 names them. They would be a second parser for strangers' files.
   - **Introductions from a shared card (DNA-009).** Its requirement points to this ADR for
     introduction limits, spam handling and the retention of viewers' contact details. With
     nothing kept, this ADR decides none of them. They are deferred to DNA-009's own ADR, and the
     requirement's pointer moves there.
10. **"Save it to a Northstar profile"** links to the landing site's waitlist (`landing/`).
    Nothing from the report carries over: the person uploads again once accounts exist (Q-02).

## Alternatives considered
- **Reuse `profile-extract` as it is.** It has no input cap, 16,000 output tokens, thinking,
  retries and fallbacks. One report could cost many times the target.
- **Use the small tier.** It is much cheaper. But this prompt's eval passed on `mid` and wasn't
  measured on `small`. A tier change needs that eval first (ADR-0076).
- **A feature setting in the database.** It could be turned on from a signed-in page or by a
  preset. An operator's file edit is a higher bar for something that spends money for strangers.
- **Count the preview in Paul's global caps.** Strangers could pause Paul's own routes.
- **Parse on the API's thread, as Paul's upload does.** One crafted PDF could stall the process
  that serves Paul's app.
- **Store the report and email a link.** That needs an email address, retention rules and
  deletion on request (NFR-SEC-005) for people who aren't users. Keeping nothing avoids all
  three.
- **Show a market gap from Paul's stored jobs.** That would leak his private search.
- **Rate-limit by a cookie.** It is trivially cleared. A salted, in-memory hash of the peer address
  needs nothing stored.

## Consequences
- **Two public endpoints.** Each is pinned by name in the auth test. A third needs its own ADR.
- **One public POST.** `server.ts` now carries one, named, with admission before the body is
  read. Changes there are reviewed as such.
- **What guards it.** The off switch, the in-memory limits, the route's own meter and cap, and
  the parse worker. No approval is involved.
- **Limits per process.** The limits reset when the API restarts and hold for one process only.
  A hosted deployment needs shared limits and a trusted client address (the Q-10 ADR).
- **A thinner report.** It is built from a short resume alone, with no stories, GitHub or market
  gap.
- **Upload code is shared.** The checks must change together with the resume upload's.
- **ADR-0081's status line.** Once this is accepted, it gains "Amended by: ADR-0086" (Paul's edit,
  since ADR-0081 is accepted).

## Paul's answers (2026-12-18)
- **Q-02.** Build it now, switched off. Until accounts exist it leads to the waitlist.
- **A separate key.** No: the preview shares the install's Anthropic key. Item 6's own meter and
  the $5 route cap are its spend limit.
- **Before the switch can be turned on**, both are required:
  - a measured cost run of `career-dna-preview` on synthetic resumes of realistic length, with the
    average cost and the `too_long` rate recorded here (if `too_long` is common, lower the input
    cap rather than raise the output cap);
  - a reading of Anthropic's API terms on retaining inputs. The page's "keeps nothing" covers
    Northstar only.

## Measured cost (Paul's live runs, 2026-12-19)
Six synthetic resumes of 864 to 10,214 bytes (`evals/career-dna-preview/`), `claude-sonnet-5-5`,
thinking off (`between_tools`: Sonnet 5.5 answers `disabled` with a 400), no retries or fallbacks.
- **Prompt v1** (a copy of profile-extract): $0.1013 for six, about $0.017 a report, but the long
  resume was cut off (`too_long`) and two short ones used 90 to 99% of the 2,000-token cap. The
  model writes about 1.1 to 1.2 output tokens per byte of resume, so a typical resume would be
  cut off. Lowering the input cap enough would have left about 1,600 bytes.
- **Prompt v2** (Paul: "go with what would make my application #1"): at most ten verbatim bullets
  and their tools, nothing else. 6/6 pass, none cut off.
  - **The baseline run** (`--live --update-baseline`): $0.0393 for six, **about $0.0065 a
    report**.
  - **The recording run** (`--record`, the committed fixtures): $0.0411 for six. Its largest
    answer was 635 output tokens, and its dearest report about $0.0125.
- **The ceiling** with v2's shorter prompt (about 891 tokens, a cache write on a miss): 8,000
  input tokens $0.0160, the prompt $0.0022, 2,000 output tokens $0.0200: **about $0.038 a
  report**.
  - **What it leaves out.** The untrusted block's wrapper and escaping, and the output schema the
    API adds, which together are a few hundred tokens.
  - **The other bound.** A resume made of block tags could reach about $0.041. Both bounds stay
    under item 4's $0.0435.
- Still required before the switch can be turned on: the reading of Anthropic's retention terms.

