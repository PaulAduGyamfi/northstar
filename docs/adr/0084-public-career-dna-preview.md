# ADR-0084 — A public Career DNA preview that keeps nothing

**Status:** Proposed · **Date:** 2026-12-18 · **Amends:** ADR-0081 item 6 (a second public
endpoint)

## Context
DNA-010 (deferred, P4) asks for a free public Career DNA. Anyone uploads a resume and gets their
own report, which leads them into Northstar. The requirement says it "needs an ADR covering data
retention and deletion, abuse, cost per report and consent before it is built". It also depends on
Q-02 (multi-tenant), which is still open (`docs/open-questions.md`). NS-539 (#1362) files the
first build. Its parent is #1257, workstream 5.

This differs from the share card (ADR-0081) in four ways that force the choice:
- **A stranger's resume.** The share card shows Paul's own approved view. Here, a person with no
  account sends their resume text, and Northstar sends that text to a model.
- **It costs money.** Each report calls `profile-extract` (`packages/profile/src/route.ts`: tier
  `mid`, `claude-sonnet-5-5`, output up to 16,000 tokens, no input cap). Anyone on the internet
  can spend it.
- **It can't be bound to an approval.** There is no user to approve anything. Abuse limits and
  the switch are the only guard.
- **Nothing to save into yet.** There are no accounts for other people until Q-02 is decided.

Facts the decision builds on:
- **Uploads.** The resume upload checks the name, the extension (`kindOf`), base64, the decoded
  size (5 MiB) and the first bytes (`looksLike`), all before decoding
  (`apps/api/src/resume-upload.ts`). It reads PDFs (`resumeBytesToText`) up to 20 pages and refuses
  pages that need a scan.
- **The rubric.** The Career DNA rubric (`buildCareerDna`, `packages/profile/src/career-dna/report.ts`)
  is pure code over atoms and stories. It runs on an extraction held in memory.
- **The market gap.** The gap comparison (`careerDirections`, `evidenceGaps`) needs a store of
  jobs. Today the only store is the candidate's own jobs, and those reflect Paul's private search.
- **GitHub.** The public GitHub reader (ADR-0065, `apps/api/src/github-project-fetch.ts`) reads a
  repository URL, not a username. It is limited to 40 requests an hour.
- **Spend caps.** Per-route daily caps exist (ADR-0044, `LLM_ROUTE_DAILY_CAPS_USD`). Spend is
  metered in `llm_spend`, a table scoped by `candidate_id`.
- **The view and the route.** The ADR-0081 view (`CardView`) and the `"public"` auth mode exist.
  `auth-modes.test.ts` pins the public endpoints to `public-card.ts` alone.

## Decision
1. **Off by default, never on in the local beta.**
   - The switch is a typed setting, `PUBLIC_CAREER_DNA` in `apps/api/src/config.ts`. It defaults
     to `off`, and any value but `on` reads as off.
   - The switch is not a feature setting in the database. A setting in the app could be turned on
     from a signed-in page, and this one must take an operator's edit.
   - It also has its own kill switch, `public_dna` (a migration: a new value in
     `kill_switch_subsystem_valid`).
   - Like ADR-0081 item 12, there is no public origin until Q-10. A hosted deployment needs its own
     ADR before this is turned on anywhere.
2. **One endpoint in one file.**
   - `POST /try/career-dna` uses `auth: "public"` and lives in `apps/api/src/public-dna.ts` only.
     This amends ADR-0081 item 6: the auth test pins `public-card.ts` and `public-dna.ts`, and no
     other file.
   - Its body is JSON: the file's name and base64, and a `consent: true` field.
   - While the switch or the kill switch is off, it answers 404, the same as an unknown route.
   - It never reads or sets a cookie. Every answer carries `PUBLIC_CARD_HEADERS` (no-store,
     noindex, no-referrer and a strict CSP).
3. **The upload is checked like the resume upload, and smaller.**
   - It reuses `uploadName`, `kindOf` and `looksLike`, for PDF and DOCX only. Text and Markdown
     are refused.
   - The limits are 2 MiB and 5 pages, checked before the model sees anything. A page that needs a
     scan is refused: no OCR runs for a stranger.
   - The resume text is cut to `PREVIEW_MAX_CHARS` (12,000 characters) before the model call.
4. **Its own route, priced to stay under $0.03.**
   - A new route, `career-dna-preview`, reuses the `profile-extract` prompt and schema.
   - It runs at tier `mid`, priority `low`, with `maxTokens` 2,000. It carries the resume inside
     `untrustedBlock`.
   - **The worst case**, at the Sonnet 5.5 prices in `packages/llm/src/pricing.ts` ($2 in, $10 out
     and $0.10 cache read per million tokens):
     - input at most about 3,000 tokens (12,000 characters at about 4 per token), $0.0060;
     - output at most 2,000 tokens, $0.0200;
     - the cached prompt, about 3,000 tokens, $0.0003;
     - **$0.0263 a report.**
   - **The typical case**: about $0.0055 a call, from the eval baseline in ADR-0076. That is
     measured on short synthetic resumes. A fuller run is needed: see open questions.
   - An extraction cut off at 2,000 tokens is refused as `too_long`, never shown partly.
5. **Limits against abuse.** All of them are counted in memory, before any upload is read, with a
   size cap on each map (as ADR-0081 item 11 does).
   - **Per client.** 3 reports an hour per client address, held only as a salted SHA-256 with a
     salt made at start-up. Nothing stores or logs the address or its hash.
   - **In all.** 2 reports at once and 200 a UTC day.
   - **The route's own spend cap.** `career-dna-preview=5` is set in `LLM_ROUTE_DAILY_CAPS_USD`
     before the switch can be turned on. The API refuses to start with the switch on and no cap
     for the route.
   - A held call answers 429 or 503 with a fixed code. It never retries.
6. **Nothing is kept.**
   - The bytes, the text and the extraction live only in the request's memory. They are never
     written to the database, a file, Temporal, an event, a span or a log.
   - The answer is the allow-listed `CardView` (ADR-0081 items 4 and 5) with every opt-in off,
     plus the dimensions' bands.
   - The span records the route template, an outcome code, the page count and the cost. It never
     records the name, the text or a hash of either.
   - Spend is recorded in `llm_spend` under the install's own candidate, with the route name and
     cost only. No other row is written.
7. **Consent.**
   - The page says what happens before the upload, in plain words:
     - the resume's text goes to Anthropic's model once, to build the report;
     - Northstar keeps nothing;
     - the report shows strengths in words only.
   - A box must be ticked, and the API refuses a request without `consent: true`.
   - The page never asks for an email address.
8. **No market gap and no GitHub in the first build.**
   - A market gap needs a job store that isn't Paul's private search. Using his jobs would show a
     stranger what he is looking for.
   - GitHub's reader takes a repository link, not a username, and its limit of 40 requests an hour
     is shared with Paul's own use.
   - Both come back only with a decision on their data source.
9. **"Save it to a Northstar profile"** links to the landing site's waitlist (`landing/`). Nothing
   from the report carries over: the person uploads again once accounts exist (Q-02).

## Alternatives considered
- **Reuse `profile-extract` as it is.** It has no input cap and allows 16,000 output tokens, so a
  long resume could cost several times $0.03, paid for by anyone.
- **Use the small tier.** It is much cheaper. But `profile-extract`'s eval passed on `mid` and
  wasn't measured on `small` for this prompt. A tier change needs that eval first (ADR-0076).
- **A feature setting in the database.** It could be turned on from a signed-in page or by a
  preset. An operator's file edit is a higher bar for something that spends money for strangers.
- **Store the report and email a link.** That needs an email address, retention rules and
  deletion on request (NFR-SEC-005) for people who aren't users. Keeping nothing avoids all
  three.
- **Show a market gap from Paul's stored jobs.** That would leak his private search.
- **Rate-limit by a cookie.** It is trivially cleared. A salted, in-memory hash of the client
  address needs nothing stored.

## Consequences
- **What we keep doing.** Two public endpoints now exist, and each is pinned by name in the auth
  test. A third needs its own ADR.
- **The guard.** It rests on the off switch, the in-memory limits and the route's spend cap. No
  approval is involved.
- **Limits per process.** The limits reset when the API restarts and hold for one process only.
  A hosted deployment needs shared limits (the Q-10 ADR).
- **A thinner report.** It is built from a resume alone, with no stories, GitHub or market gap.
- **Upload code is shared.** The checks must change together with the resume upload's.

## Open questions (for Paul)
- **Q-02.** Is a public preview wanted before Q-02 is decided, since it can only lead to a
  waitlist?
- **Provider retention.** Anthropic's API terms on retaining inputs must be read before launch. The
  page's "keeps nothing" covers Northstar only.
- **Measured cost.** Before the switch is turned on, run `career-dna-preview` on a set of synthetic
  resumes of realistic length, and record the measured cost per report in this ADR.
- **The client address.** Behind a proxy, it depends on a trusted forwarded header. That belongs
  to the hosting ADR.
