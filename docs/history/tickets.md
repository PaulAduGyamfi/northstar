# History: Ticket notes

Moved word for word from AGENTS.md by NS-471: what each ticket built, grouped by area.
 Every rule written here still applies; AGENTS.md summarises the main ones.
Where the two disagree, AGENTS.md and the code win.
The NS-427 to NS-458 sections were also copied, word for word, at the end of README.md until
NS-500 removed that copy.

## Immediate preparation retry (NS-433)

Explicit wake requests use the existing pipeline ID with Temporal ALLOW_DUPLICATE and
USE_EXISTING, so a closed attempt restarts and concurrent clicks share the active run. Scheduled
starts retain REJECT_DUPLICATE. A fresh enabled pipeline heartbeat is required before wake.

## Inline answer state (NS-435)

The questions API returns a draft plus a separate persisted approval decision and effective state.
A waiting request alone is never approval. Legacy approval saves re-read the matching decision;
NS-446 confirmed local input has a separate persisted savedAnswer. The browser reconciles success
and lost responses against GET /applications/questions.

## Grow project removal (NS-438)

`growth_ai_project_removal` (migration 0167) stores normalized URLs removed by the user.
Project mutations hold the candidate row lock through linked-track and check-in changes.
Only the session Add endpoint passes `restoreRemoved`; extension snapshots cannot restore a link.

## NS-459 fill-only runs

`fillOnlyApplication` (`packages/gateways`, `src/apply/fill-only.ts`) drives a stored package
through the same `drive` / `driveGeneric` as a submission, with `fillOnlyPress`, which always
throws `FillOnlyStop` after every value is typed and read back. Its ports are only the files and
the browser: no approval, claim, press record, status move, handoff or breaker. Account and
Oracle packages stop before any browser opens. A real submission that ever reached `filled` throws
`ApplyInvariantError`. `readRoundPackage` (`packages/db`) gives the newest round's stored package,
hash-checked. The worker's `fill-only` command binds both; never give it a press that acts.
It takes every application it created back out of the queue as Paul's removal, so no rule sends
that job later; Put it back waits for his own approval.

## NS-437 launch ownership

The launcher checks port 3100 before setup, then requires startup messages on the pipes of its
three own child processes and a successful web probe. `readyLine` matches API/worker JSON and
the Next production Ready banner; it never accepts a foreign listener alone. Child exit/stop
cancels readiness probing. Port preflight does not reserve the port: early child exit handles
the race and stops only this launch's children. Tests include a real synthetic loopback listener.

## NS-121 live Ashby handoff

For a supported check after the single approved Submit press, the signed-in user can complete
a reCAPTCHA or email check in the app. The API and worker must share a trusted local OS user
and temporary directory. The two checks share a two-minute deadline. Never log or save a code
or puzzle image. Suppress the verification screenshot and retain only the receipt excerpt.
Keep NS-436's receipt and press rules. On timeout, check the handoff before any retry.

For a plain Yes/No office attendance question, the generic mapper and approval gate both use
`officeAttendance` from the domain package. Hybrid and on-site support attendance only. They
do not authorize a specific schedule, relocation or a different city.

## NS-436 Ashby post-click evidence

The Ashby browser regression covers preparation through proof and timeline on a routed synthetic
SPA. `validation_failed` and `unconfirmed` are fixed diagnostic outcomes, not retry permission.
Both preserve `no_confirmation` and the recorded press. Never infer submission from a network
success, or clear the claim because a field is marked invalid. ADR-0059 and migration 0169 apply.

## NS-439 aged pending decisions

`readPackageSignals` retains an old outcome beyond seven days only for the latest package of an
`awaiting_approval` application with no `apply_submission` history. Gate undo/withdrawal rules
and the cursor page bound stay intact. ADR-0057 records the narrow recovery exception; do not
extend it to attempted submissions or manufacture approvals.

## Source coverage (SRC-005, SRC-006, SRC-010)

See ADR-0060. Both board poll entry points record channel evidence even for known links.
The Jobs source filter **Employer boards only** uses `direct=true` and intersects
direct-only evidence with open jobs. Filter and sort the full view before pagination.
Keep application queue priority independent of the browsing order.

## Preserving imported résumé layouts (ADR-0062)

For PDF and DOCX imports retain the candidate-scoped original via migration 0171. The existing pdfSha256 field can name a Word attachment. Carry the format through preparation, approval, previews and upload. The editor in packages/profile/src/tailor/layout.ts only accepts verified in-place changes. Otherwise submit the approved, untouched original. Require a fresh upload for legacy PDF and DOCX sources. Text and Markdown keep the generated PDF. Never expose document bytes or source text in logs or traces.

## LinkedIn job alerts (SRC-002, SRC-004–006, INB-001–002)

Scheduled reads and the inbox command import alerts separately from application mail.
Check now runs the read-only 30-day `scan-alerts` command alongside the board poll.
Never follow a URL from email. Test only with synthetic fixtures (ADR-0063).

[ADR-0068](docs/adr/0068-linkedin-company-links.md) permits one browser lookup run
per trusted Check now click on local Activity or Jobs. `alert-link-scan.ts` requires
a live session's scan ID plus extension authentication. Issue one posting ID at a time,
including earlier imports missing a company link or description. No timer or scheduled
worker starts a run.
Use background requests only. Parse the response in an inert template without opening
tabs or running page scripts. Stop on sign-in, challenge, redirect or cancellation.
[ADR-0069](docs/adr/0069-linkedin-job-details.md) permits the selected posting's
description, title, company and location alongside a validated employer link.
Save and score each complete posting in one transaction and publish progress as
counts. Never create a new scored job from a link alone.
Migration 0178 preserves captures made before import and tracks unsuccessful checks.
Filter unresolved listings before pagination and show usable destinations as they arrive.

[ADR-0070](docs/adr/0070-linkedin-recovery.md) covers incomplete imports and saves
from the past 30 days. Check now retries missing scores locally and checks saved
employer postings even without Chrome. Reuse a unique matching job first. For
public employer reads use `readEmployerPosting` with `postingFetch` only. No redirects,
cookies, page scripts, prohibited sites, model calls or applications. Recheck the
owner, destination and scan permissions before saving. Stop checking links cancels
both lookups. Chrome receives only a `hasCompanyLink` flag for its issued posting ID.

## Confirmed application input (NS-446)

`application_answer` (migration 0173, ADR-0064) stores a session user's confirmed exact field input
for one application. `saveApplicationAnswer` withdraws a superseded pending answer request and
retains its id for provenance, never calling generated text user-authored. `readFieldAnswers`
reads these immediately; assembly still checks exact question/choices and length. The web's
Save and use this answer requests preparation after durable save. A failed wake does not lose
input. Form handoffs use `retryHandoff` with `notSent: false`; an ambiguous submission never
retries automatically. Final immutable package approval, undo and gateway checks stay unchanged.

## NS-442 document readiness

`document-readiness.ts` checks DOCX archives through `zipWithinLimit` before JSZip, returns flags
only, and never returns metadata values. Other formats and unreadable archives are unchecked,
not clean. The bounded `soffice --version` probe is cached for one minute in the API process; it
establishes tool availability, not successful verification of any specific file. Settings upload
preflight is advisory; original-file retention and the existing approval checks stay unchanged.

## NS-447 active resume removal

Session-only `/profile/resume/remove` retires only the displayed current resume source; imports
and retirement serialize on the candidate row. A stale source cannot remove its replacement.
Current profile and usable-tailor readers exclude retired sources, but historical facts, files,
reports and approved package attachments stay intact. Never implement this as hard deletion.
The upload form clears a file only after confirmed added/unchanged, and local selection removal
never calls the retirement endpoint. No new approval or sending permissions are granted.

## NS-444 duplicate resolution and source drafts

Migration 0174 stores candidate-scoped, append-only duplicate confirmations. Confirmation and
dismissal lock the same suggestion and cannot coexist, even through SQL. Resolved pairs leave
review; confirmed pairs still feed the existing duplicate queue holds. Never cancel or merge
existing applications when resolving a pair. The Jobs list and job details show Link and skip and
Not the same job for an unresolved match with an existing application. Only a user can link
a suggestion. Automatic and manual queue creation and Put it back lock the suggestion before checking
for a confirmed link to a standing application. Rejected or withdrawn applications do not
hold the other job. Jobs paginates sourced drafts alongside manually saved jobs, names missing
fields and uses the existing guarded fill path. Preserve source evidence and never invent
missing posting fields.

## NS-448 public GitHub growth evidence

See ADR-0065.

On a sync click the extension sends the current public repo URL and an optional saved GitHub
name. A separate click on a profile selects that name. Without it, reuse a previous choice for
this repo or an unambiguous saved login. Otherwise save only public stats with no author credit. No page DOM, private token, extra host permission, or extension-key profile
read. `/growth/github-sync` fetches bounded unauthenticated data from `api.github.com` only;
`GET /growth/github` is session-only. Forks and whole-repo language shares/stars are stats, not
skills. Project sync checks two recent commits. An explicit commit or pull request page
selects that milestone. For pull requests inspect at most five matching commits from the
first 100 and keep up to two with code changes. Check author identity and detail SHA.
For all reads,
merge commits, generated/vendor files and removed-only edits contribute no language evidence.
No source patches, commit messages, real names or emails are stored/logged. This is attributed
activity, not proven authorship, proficiency, or resume facts.

Migration 0175 holds append-only snapshots. Active Grow project IDs are stable evidence citation
IDs; removed projects never sync back automatically. Stats-only sync retains manual project
names, notes and completion; attributed evidence merges with manual evidence under the same ID.
`readGrowthEvidence` supplies real Career DNA/direction readers and sync requests a report refresh.
Career DNA displays source links, latest stored stats, and explicit partial-read states. Generic
GitHub percentages and README checkboxes never imply completion. Public sync has a 40-request/hour
budget, bounded cache, 512 KiB response cap and per-read deadline; tests use synthetic network data.

## NS-452 background resume imports

`resumeUploadEndpoints` shares one import slot for the local profile. The web app uses
`POST /profile/resume-start` and `GET /profile/resume-status` with a session-bound random
upload ID. The synchronous endpoint remains available. Keep validation, document review,
model controls, provenance checks and Career DNA handling intact. The API keeps up to 32
status records in memory, expiring completed results after 30 minutes. A restart loses
pending work and status. Only the saved profile establishes what was imported. A missed
response is never a reason to report success or automatically submit the file again.

## NS-453 resume recovery

Use the original text for every provenance check. If the only failures are optional
links where the model added an HTTP(S) scheme to an exact standalone bare address,
a new candidate may omit those fields and must pass the full check before storage.
Report the omission count. Never store a completely empty extraction. The background
route allows one extra guarded attempt after a rejected extraction or invalid model
output. Never retry a refusal, a pause or an uncertain write. Report only fixed
failure categories and item numbers.

## NS-454 verified resume details and original attachments

Only the background upload enables `recoverVerified`. Discard the rejected candidate
and check the full replacement against the same source before writing. Never infer
a relationship for an ambiguous key, promote a numeric fragment, or replace a profile
with an empty recovery. Report affected entry counts only. Keep CLI imports strict.
The signed-in resume preference uses append-only `profile.resume_mode_changed` events.
In original-only mode require retained PDF/DOCX bytes, the imported text hash and raw
source lines. Skip fitting and rewording. Check the current attachment hash again in
preparation and at the gateway. Never change an existing approval's attachment.

Saved jobs (NS-338): POST /jobs/remove-saved changes list membership only. Read the latest
save/removal by event position before limiting the list. Omit removed drafts until explicitly
saved again. Neither removal nor a possible duplicate changes an existing application.

## Daily workflow audit

- NS-443 uses effective pending Google writes and current worker health in Inbox, Interviews
  and Review. Grant status alone never proves that a writer is running. Keep count retry read-only.
- NS-448 and ADR-0066 add self-reported work samples (migration 0176). Keep links local and
  unfetched, with removal history. These are separate from GitHub attribution and resume facts.
  Migration 0180 includes self-reported certifications and named base resumes. Only the owner
  can switch to a named original under the candidate lock. Review keeps its pinned file.

## Batch application notifications and offer a personal cover letter (NS-427)

Schedule one application approval notification per hour. Keep Approve for a single item. Group submitted applications and checked receipts at the first pass from 19:00 in ALERT_TIME_ZONE or UTC. Include unchecked receipts in attention. Offer a letter in Activity after two distinct drafts and remember dismissal.

## Handle calendar cancellations and distinguish Oracle sign-in from Submit (NS-429)

Offer manual completion for four additional site stops. Keep account attempts in pacing and record Oracle Submit at its own final press. Recognize a security code field. Show matching roles as proposals and accept at most one. Retire cancelled events and stale prep, including a missing calendar id.

## Validate stored plans and report read failures consistently (NS-430)

Complete the setup audit by validating weekly growth plans, returning 503 for unavailable database reads and routing runtime settings through configuration loaders.

## Check Applications overflow in real Chromium (NS-431)

Verify that Live, Queue and List stay within 320, 390 and 1280 pixel viewports, including the full segmented control. Use the actual view with compiled CSS in an offline browser.
Install Chromium with `pnpm --filter @northstar/gateways exec playwright-core install chromium` before running the browser tests.

## Review scanned résumé text locally before importing (NS-455)

Detect pages with no text and image pages with fewer than 40 non-space text characters. Read up to four such pages with bounded local tools and present an editable review before profile extraction. Preserve the original attachment. Reject missing, protected, oversized and unreadable input without updating the profile. A searchable copy is still required for independent attachment checks before sending.
Use optional Linux prlimit, Poppler pdftoppm and English Tesseract via pipes. Limit each process to 512 MiB, eight CPU seconds and ten elapsed seconds, with a 25-second scan budget. Keep only hashes and review tickets in memory for 30 minutes. Reviewed text follows the existing profile extraction route. No OCR service or new network access.

## Hold forms with required Greenhouse disclosures before approval (NS-457)

Inspect the separate demographic, compliance and data consent groups on Greenhouse forms. Keep voluntary questions optional. Stop required external disclosures before package assembly and at approval, and offer a link to finish by hand.

## Suggest likely reposts from local job details (NS-458)

Compare recent roles with existing applications before scoring. Offer one clear match for user review. Never merge based on the local score. Preserve dismissals and application history across detectors.

## Guided setup and reusable answers (ADR-0075)

Activity and My profile use the same signed-in editors. The setup cookie controls
visibility only. Migration 0185 adds country-scoped sponsorship answers. Keep
single-job confirmation separate from explicit reuse. Re-read the current group
and retain the ordinary preparation, disclosure, approval and send checks.
Store only the selected source and confirmed facts as story evidence, never
the model's suggested wording as an answer written by the user.

## NS-465 postings after a list of other jobs

A page with no JobPosting data that lists other jobs first (Google's careers pages) is sent to
`job-extract` from its own job's heading on (`postingFocus`, `packages/sources/src/focus.ts`): the
last line equal to the page's own title, `og:title` or the title without its site part, with at
least 500 characters after it, and the page's title first. It only cuts the page's own text, and
the cut text is what is stored as the description and checked for provenance.

## NS-466 Ashby checkbox questions found by their path

`collectAshbyPage` reads a checkbox question whose boxes are named by their option's words and
whose ids change on every load as one `checkbox_group` with locator `path:<field path>`
(`readPathCheckboxes`), under the recorded shape only. `ashbyChoose` and `ashbyValueOf` find its
boxes by place in that question's one checkbox fieldset.

## NS-532 Ashby radio questions found by their path

Ashby names a question's radios `<random id>_<field path>`, new on every load, so an answer saved for
one never matched the next read. `collectAshbyPage` now gives such a question the locator
`path:<field path>` (`pathOf`, shared with NS-466's checkboxes), and `ashbyChoose` and `ashbyValueOf`
find its radios by place in that question's one fieldset.
Before the press, a question found by its path that the fill doesn't answer must read back as blank,
so a choice the page ticked by itself is never sent unseen.

## NS-533 Lever's puzzle, passed in the app

Lever can show an hCaptcha puzzle after the one press, and the run used to end there. The driver now
offers it to the signed-in person, as Ashby's is (ADR-0061): `liveVerification` takes the site's
host and finds its puzzle frame through `LIVE_CHECKS`. After it goes, the driver keeps watching for
the site's own send. The pending check carries the site's name for the app to show.

## NS-563 Lever's puzzle inside hCaptcha's enclave frame

NS-533 was built before a live puzzle was seen. On Lever's live page hCaptcha keeps its frames in
two "enclave" frames of its own, so the puzzle frame is an enclave's child, never the page's, and
`liveVerification` found none: no puzzle was offered and the form never went out. `livePuzzle` now
finds the puzzle frames on the page or in an enclave, and names the one a person is shown: checked
in its own document and in the page's, with nothing over it in either. Two shown side by side, or none,
offer nothing. Ashby's rule (exactly one puzzle frame, on the page) is unchanged.

## NS-565 Lever's form asked its own check before the press

Lever's script sends the form by clicking a hidden submit button, so a field the browser's own
check refuses stops the send with nothing a headless run can see. On Lever's shape the driver now
asks that check right before the press (`form-validity.ts`). A form it refuses is not pressed, and
the stop says each field's kind and the check's reason as fixed codes, nothing else.

## NS-569 Lever's check: asked and answered, after the press

A Lever press that sends nothing now says two more things on its "Lever post-click form" line: how
many times the page asked its invisible check after the press, and whether the check's answer field
holds anything (`lever-check.ts`). `pnpm start` turns them into words. They are fixed values for
finding a cause, never proof of a send and never a reason to press again.

## NS-575 How Lever answered a form that was sent

A Lever form that went out and still got no receipt now says how the site answered, on the same
line: where the page ended (the form, the receipt or elsewhere), and whether it shows a new
document since the press, with its status (`lever-check.ts`). `pnpm start` says it in words. A
person reads it to choose the next step; it is never proof of a send.

## NS-595 A picture of the page that refused a sent Lever form

After a person's check no picture is kept. One exception (Paul, 2026-12-20): a Lever form that
went out and got no receipt page keeps the last picture when the page shows no check at that
moment, so Paul can see what Lever answered. A puzzle image is still never saved.

## NS-543 A puzzle click its answer removes

The last click on a live puzzle often makes the page remove the puzzle's frame. On a loaded machine
Playwright could still be finishing its own check inside that frame, time out, and turn a delivered
click into a failed one. `liveVerification`'s click now says a click was delivered when it fails
with the frame already gone; any other failure is still a failed click. Nothing presses again, and
the driver still waits for the receipt itself.

## NS-467 Lever's invisible hCaptcha and its Submit button

`collectPage` reads hCaptcha as a challenge only when one of its frames is shown, or the widget has
no frame. On `jobs.lever.co` only, a form whose one submit is the hidden CAPTCHA button and which
has exactly one shown `button[type="button"]#btn-submit` reading "Submit application"
(`leverSubmits`) opens as a form, and the driver presses that button. Elsewhere the shape is
still refused. The hCaptcha reading holds on every site, as invisible reCAPTCHA's already did; a
form that changes shape between open and the click presses nothing (`submit_shape_changed`).

## NS-468 Lever's question labels

`collectGenericPage` names a control, or a radio or checkbox group, first by the nearest ancestor
holding exactly one `div.application-label` child when it or its parent is an
`application-question` block (Lever's recorded shape), with the ✱ mark left out, and only when that
label is shown, the block holds one control or group and the control's own label holds its words
(else no label). An optional box whose name only a hidden input shares is left out, never filled,
while it is unticked. A select reads at most 500
choices, so a longer list is `too_many_options`, never a refused answer.

## NS-501 the Udemy skills prompt in the prompt store

The `udemy-section-skills` route's inline prompt moved word for word to
`packages/prompts/prompts/udemy-section-skills/v1.md` (locked), and the route moved from
`apps/api` to `packages/profile/src/udemy-skills-route.ts` so its eval set can load it;
`extractSectionSkills` in `apps/api` still calls it, rules first. `evals/udemy-section-skills/`
has six synthetic cases with hand-written fixtures and a provisional 6/6 baseline until Paul
records real ones. The route stays on the top tier, pinned in the tier test (ADR-0076).

## Read a sponsorship question that lists visa examples (NS-517)

`countryQuestion` ignores closing brackets that hold only examples from a closed list of visa names, and only on a question about both now and the future, where both saved answers are read. When the list names a status that often needs no employer request (F-1, J-1, TN, CPT, OPT), a saved "no" goes to a person, since the employer may count what that person didn't; a "yes" still fills it. Never add words that can change the question ("green card", "transfers", "spouse", "including"), and never apply it to a one-time or work authorization question.

## NS-513 the Udemy skills route on the small tier

Paul recorded `udemy-section-skills` on its six cases: Opus 3/6 ($0.010828), Haiku 4/6
($0.00028175; the committed run, its third, cost $0.00019762). Haiku passes every case Opus
passes, so the route runs on `small` with Haiku's real fixtures and a 4/6 baseline (the
hand-written 6/6 is gone). The recordings spent about $0.019 in all. Every miss on both models was a
skill name the case's `allowed` list lacks ("EXPLAIN Plans", "Merge Conflict Resolution"); neither
listed the skills a planted lecture title asked for. Widening those lists is Paul's call.

## NS-502 a tripwire for ungoverned LLM routes

`evals/src/route-governance.ts` scans `packages/*/src` and `apps/*/src` (tests, `test/` folders,
`dist` and symlinks skipped) for route definitions and lists each problem with its file and route: an
inline prompt instead of `loadPrompt("<route>", …)`, no `packages/prompts/prompts/<route>/`, no
`evals/<route>/cases.jsonl`, no entry in `evals/src/routes.ts`, or no pin in
`evals/src/tier-pins.ts`. It also names any registered eval whose route the scan didn't find, so
the check can't pass on nothing. The tier pins moved from `tiers.test.ts` to `tier-pins.ts`
unchanged, and the tier test reads them from there.

## NS-523 the extension attaches the approved resume and cover letter (ADR-0083)

Slice 1 (server): an armed one-click match (`POST /extension/handoff-match`) now also carries the
armed application's files: a handoff's approved resume and cover letter (`HandoffFill`'s new
`files`, by hash), or a by-hand or Copilot application's usable tailored resume. Each is read by
its stored hash with `readStoredFile`, hashed again and typed by its first bytes (PDF or DOCX),
all or none; the fields are served either way. `handoff.prefilled` and `by_hand.prefilled` record
each served file's role, hash and size (`FillFileMetas`), never its name or bytes, before
anything leaves. The pasted-code reads never carry a file.

Slice 2 (extension): on the same press, after the fill, the popup reads the tab again, holds it to
the fill's page rule (`attachTarget`) and injects `attachFiles` (`apps/extension/src/attach.ts`)
into the main frame. A file goes only into the one visible, enabled, empty file input labelled for
its role (resume or CV; cover letter; or a field name the ATS adapter lists), whose `accept` allows
it, through a DataTransfer, and is read back by name and size. Whatever wasn't attached the popup
offers as "Download your resume for this job" (or cover letter), from its own memory, with no new
permission. Real-Chromium tests: `attach-files.test.ts`.

## NS-525 the Career DNA share card through the Publish Gateway (ADR-0081)

Six PRs. Part 1 (#1318): the allow-listed `CardView` in `packages/domain` (archetype, bands, the
report's day, the footer; employers, role years and figures only when turned on), its strict
parse, hash, HTML page and SVG image. Part 4a (#1322): `auth: "public"` on `public-card.ts` alone,
`/p/:token` and `/p/:token/card.svg`, the same 404 for every refusal, strict headers and read
limits. Part 2a (#1339): migration 0189, the request, link and view-count tables with their
guards (an insert check needs Paul's own live approval of exactly that view; a link only revokes).
Part 2b (#1347): `career-dna-publish-write.ts` (file as `user` per click key, publish with
`verifyApproval` and a token returned once and stored only as its SHA-256, at most ten a day,
revoke never refused; `share_card` off revokes). Part 4b (#1349): the session endpoints and the
public route's storage wiring. Part 5 (#1358): To approve's "Show the card", which Approve waits
for, never in a batch, and Account → Career DNA card (choices, ask, publish once, take down). The
Career DNA page itself keeps no share (Paul, 2026-12-02). `share_card` stays off with no switch
on any page until a hosting ADR (ADR-0081 item 12), and Next never proxies `/p/`.

## NS-540 the public Career DNA preview, off by default (ADR-0086)

Eight PRs. Part 0 (#1365): ADR-0086, accepted by Paul with "share my key" and both checks before
switch-on. Part 1a (#1373): the route opt-outs (`thinking: "off"`, no fallbacks, no retries), the
strict `PreviewView` with its own footer, `previewFromExtract` and the 8,000-byte cap. Part 1b
(#1414, #1426): the `career-dna-preview` route on prompt v2 (at most ten quotes), its eval set and
Paul's live run (6/6, about $0.0065 a report). Part 2a (#1451): `POST /try/career-dna`, the one
public POST, admitted by peer address before its body is read, with deadlines and fixed codes.
Part 2b-i (#1460): each upload parsed in its own process under `prlimit` (512 MiB data, jitless,
no core dump, an empty environment), after a 1 MB PDF reached 2.2 GB in a worker thread and a text
pre-scan was bypassed (NS-579, #1475: Paul's call on Node 24's wasm warning). Part 2b-ii (#1482):
the preview's own breaker and route-cap budget, Paul's sums without it, `PUBLIC_CAREER_DNA` (the
API won't start on without a cap and a real key) and the wiring. Part 3: the `/try/career-dna`
page, outside AppShell, with consent, the upload, the report in words and the waitlist link.
It stays off until Paul turns it on after reading Anthropic's retention terms.

## NS-530 profile scanners: GitHub, LinkedIn, personal site, consistency and keywords

Eleven slice PRs (#1330 to #1387) plus #1369, which made the site checks' timing test steadier. Plain-code checks in `packages/sources/src/profile-scan/` (GitHub,
site) and `packages/profile` (LinkedIn export, consistency against the official record, keywords
against queue-band jobs) answer fixed finding codes (`PROFILE_FINDING_CODES`) with cleaned
subjects, never page text. Migrations 0191–0192 store them in append-only `profile_scan` and
`profile_finding` through `saveProfileScan`, which refuses any outcome outside
`PROFILE_SCAN_OUTCOMES`; `profile.scanned` and the `profile.scan` span carry the source, outcome
and count only. The session endpoints `POST /profile/scan/{github,site,linkedin,consistency,keywords}`
and `GET /profile/scans` (newest scan per source) are in `apps/api/src/profile-scan.ts`: GitHub
through the NS-448 client's shared budget (`github-public.ts`), Paul's site through
`readProfileSite` (terms, robots.txt for that path, `hideHost`), the LinkedIn export parsed in
memory and dropped. The extension's "Check my profile" (`profile-tab.ts`, `profile-tab-send.ts`)
reads Paul's own open profile tab after his click (headline, About, Featured shown, and only when
LinkedIn's owner-only button shows) and sends three booleans to `POST /extension/profile-tab`
(`auth: "extension"`, 1 KB, event by `agent:extension`); the newest LinkedIn scan wins. No page
shows the findings and no grade is computed yet: that is the next ticket.

## NS-546 run telemetry, derived on read (ADR-0087)

VECTRA Phase 1, item 1. `GET /pipeline/telemetry` (`auth: "session"`, `?days=7..365`, 90 by
default) gives the session's candidate's own submission rates, overall and per ATS, with no stored
table:
- verified submit: a DOM confirmation or a tagged mail receipt, over attempts;
- silent failure: pressed with neither proof, over pressed attempts, by where each stands now
  (`open`, `paul_said_sent`, `not_sent`, `gave_up`);
- autonomous completion: `submittedVia = auto`, over submitted applications, with "sent by
  Northstar" (`auto` + `approved`) beside it;
- form-mapping coverage: attempts not stopped as `unmapped_required` or `form_changed`. It is a
  named proxy, since no stored row can measure field-fill accuracy.

Every rate is the domain's `rate()` (nothing under 20). `readRunTelemetryRows` (packages/db) reads;
`runTelemetry` (packages/funnel) computes. Numbers and fixed codes only. Paul accepted ADR-0087 as
written.

## NS-549 one two-signal submission-proof verdict (ADR-0088)

VECTRA Phase 1, item 2. `verdictFor` (`packages/domain`, pure) is the one place that says what
proves a send:
- a visible confirmation (`dom`);
- a tagged, verified-sender receipt email after the latest press (`mail`).

Its `network` input never changes the answer, and a test over every combination pins that. The
deterministic `drive`, the general filler's `driveGeneric` and the Oracle branch call it with their
own predicates unchanged.

What is recorded:
- `apply_submission.submitted` carries `proof: "dom"`, and a mail clearing's `handoff.resolved`
  carries `proof: "mail"`.
- The Ashby post-click observer's result is the span attribute `northstar.apply.network_signal`
  (`networkSignalOf`), beside `northstar.apply.proof`.

No outcome changed, and no table or migration was added. Paul accepted ADR-0088 as written.

## NS-552 the built-in rule sends only on sites Paul admits (ADR-0093, NS-551 slice 1)

NS-551's plan assumed nothing sent unattended yet. In fact ADR-0050's built-in "Your profile only"
rule already approved profile-only packages, and the freeze let Greenhouse, Ashby and hosted Lever
send them with no click. Paul chose to harden that rule rather than add a second policy, so the
ADR-0092 draft was dropped.

- `PROFILE_RULE_SITES` (Greenhouse, Lever, Ashby) are the only sites the rule may ever send on.
  `profileSiteOf` names a package's site from the stored package; the Gate stores it as the
  `site` fact.
- Each site has its own switch, `agent:profile-send.<site>`, off until Paul turns it on in Status
  (`OFF_UNTIL_TURNED_ON`). The canary is Paul turning on Ashby.
- The Gate (`site_not_admitted`), the database's check (migration 0195) and the Apply Gateway at
  send (`profileRuleSwitches`) each check it. Pausing the rule or a site now holds back an approved,
  unsent application too, with nothing claimed.
- Status says `site_not_admitted` for a profile-only package waiting for that.

When this ships the rule approves nothing until Paul turns a site on. Paul accepted ADR-0093 as
written.

## NS-554 the Profile grade and the page that shows it (GRD-001, GRD-002)

Three PRs. Slice 1 (#1422): `gradeProfile` (`packages/domain/src/profile-grade.ts`) is plain code
over each source's newest scan. It has five weighted parts (Discoverability 25, Credibility 25,
Consistency 20, Freshness 10, Target-role alignment 20) and a fixed, capped cost per finding code;
in each part the caps add up to its weight. A source with no good scan loses every point its codes
could cost, as one "check" fix. "No public repos" also takes the repo codes it rules out. Every
lost point belongs to one fix, so the fixes' impacts add up to `100 - score`. `GET /profile/grade`
(session, read-only) answers it. Slice 2 (#1431): Account → My profile → Profile grade
(`/settings/profile/grade`) words the score, each part with its weight and each fix with its
gain ("+N points", or "Up to +N points" for a check not yet run). Every finding code has words
there, asking for exactly what its check reads, and an unknown one is left out. Slice 3 (#1434):
the page's forms run the five checks through the `/profile/scan/*` session endpoints and say when
each last ran. The LinkedIn data files are read in the browser and sent once, held to the API's
limit by a parity test (`profile-grade-parity.test.ts`, which also holds the page's words to the domain's finding codes). The extension's profile check points to the page. Follow-ups: #1417
NS-555 (GRD-003, drafted replacements), #1418 NS-556 (GRD-004, history), #1419 NS-557 (VIS-*).

## NS-556 the Profile grade's history and its chart (GRD-004)

Two PRs. Slice 1 (#1449): migration 0198 adds `profile_grade_snapshot`, append-only (the
`approval_reject_change` triggers) and tied to the scan that made it. `saveProfileScan` locks the
candidate's row, stamps the scan with `clock_timestamp()` and, in the same transaction, grades the
newest scans with `gradeProfile` and stores the score, letter and each part's points. CHECKs hold
each part to its weight and the score to their sum. `readGradeHistory` gives the newest 100,
oldest first. Main gained its own 0197 while the lane was held, so the table was regenerated as
0198. Slice 2 (#1462): `GET /profile/grade/history` (session, read-only) answers `{ at, score,
letter }`, and the grade page's "How your grade changed" (`grade-history.tsx`, words and geometry
in `src/grade-history.ts`) draws one line on a fixed 0–100 axis with the same points in a table,
read apart so it fails alone. With fewer than two points it says so in a sentence. History starts
with the first scan after this ticket; there is no back-fill. Correlating the grade with recruiter
volume (GRD-004's second half) is left for a follow-up.

## NS-564 a per-site daily limit for the built-in rule (ADR-0095, NS-551 slice 2)

The built-in "Your profile only" rule now also stops at each job site's own daily limit, under its 25
across sites: Greenhouse 5, Lever 5 and Ashby 2 for its canary (Paul, 2026-12-19).
- `PROFILE_SITE_DAILY_LIMIT` (`packages/domain`) holds the limits.
- The Gate counts today's rule approvals on the package's site (`policyApprovalsToday` with a site,
  from the stored `site` fact) under the candidate's lock.
- A package over the limit waits for Paul, and Status says `site_daily_limit`.

There is no migration. Paul's own approvals and saved rules are neither counted nor limited.
ADR-0095 replaces the plan branch's ADR-0091 draft. Paul accepted it with Ashby at 2.

## NS-572 a site switches itself off after two unverified sends (ADR-0093 item 5, NS-551 slice 3)

The breaker for the built-in "Your profile only" rule, built before any site is switched on.
- After every `needs_human` ending, `recordNeedsHuman` runs `checkProfileSiteBreaker` outside its
  own transaction.
- For a rule-approved send, it reads the site's newest attempts. After 2 unverified sends in a row
  (Paul's decision 5) it turns `agent:profile-send.<site>` off as `system`. Unverified means no
  receipt, an ambiguous run, a timeout or crash after the press, or a check after the press.
- A confirmed send, or a stop later proved by a receipt email or by Paul, resets the run. Stops
  before a press are skipped.
- The flip is a `kill_switch.set` feed line. The tripping stop keeps its open handoff. Only Paul
  turns the site back on.

No migration and no new table. Paul's own approvals and saved rules are never counted.

## NS-566 another spelling of a technology counts as the same keyword (PRF-005, TLR-004)

One PR. `STACK_ALIASES` (`packages/profile/src/stack-aliases.ts`) is a fixed, hand-reviewed list
that maps a `STACK_TERMS` name to its other spellings: PostgreSQL to Postgres, Kubernetes to K8s,
Go to Golang, JavaScript to JS, and a few more. The profile keyword check (`targetKeywords`,
`keywordFindings`) and the tailor's pre-send coverage (`keywordCoverage`) count any spelling as
the skill, so a resume's "Postgres" covers a posting's "PostgreSQL".
- "Postgres" is never a keyword of its own.
- A tag counts only when it is exactly a spelling.
- A spelling right after a dot never counts ("Node.JS" isn't JavaScript), and "JS" needs its
  capitals.

Left out on purpose: "TS" (also a clearance, "TS/SCI"), "Node" and "AngularJS". Java is never
JavaScript. Scoring only: no resume or profile text changes, and no claim is added (ADR-0004).

## NS-558 drafted replacements for the grade's text fixes (GRD-003)

Two PRs. Slice 1 (#1480): the `profile-copy-draft` route (`packages/profile/src/profile-copy/`),
modelled on `outreach-draft`.
- It drafts a LinkedIn About section or a GitHub profile README from Paul's approved stories and
  current resume atoms, his saved roles (which only order the evidence) and his voice guide. No
  scanned page text goes in.
- `validateProfileCopy` holds every sentence to the answer-draft rules and `claimWordFailures`. It
  also refuses hidden spaces and enforces each kind's sentence and word limits.
- Its eval runs on five hand-written synthetic cases (ADR-0016 item 8).

Slice 2:
- The API's `GET /profile/grade/drafting` and `POST /profile/grade/draft` (session, behind
  `PROFILE_COPY_DRAFT`). They answer the copy and a count of cited items only.
- The grade page's "Draft it" with Copy.
- The headline fix links to "Your one-line summary", which already shows the saved summary as the
  headline (NS-231).

Nothing is stored or sent. A GitHub pull request for the README is left out: it needs the Gate
and its own ADR.

## NS-588 the strongest people to ask come first (OUT-003)

One PR. `readPeopleAtJob` and `readPeopleAtCompanies` (packages/db, read-only) used to give the
alphabetically first people, which could hide a recruiter or hiring manager. They now order by
hiring influence from the title, then how recently Paul connected (undated last), then name.
Influence comes from `CONTACT_ROLE_TIERS` (packages/domain), a fixed, reviewed keyword list on
whole words with no model: recruiting, hiring and leadership titles, then managers, leads,
principal and staff, then senior. The database's `CASE` is built from the same list, each tier one
bound parameter, and a parity test holds the two together. Only the order changed: the matches,
limit and total are the same, and nothing is stored, looked up or sent.

## NS-570 warm paths in the queue (OUT-003)

One PR. The API's `GET /network/queue` (session, read-only, `networkReads(...).atQueue`) counts
the people Paul knows at each open application's company. It reads once per company through
`readPeopleAtJob` with a limit of 0, and answers application ids and counts only. Applications'
Queue view shows "You know N people there" on such a row. While outreach drafting is on, the row
also links "Ask them first" to the application's "People to write to" section, where Paul picks
the person and the address. Imported contacts store no address (ADR-0082), so a one-press draft
from the queue isn't possible; the link opens the existing NS-538 flow. No column, no migration,
and nothing drafts or sends from the queue.

## NS-568 time to apply, with the wait for Paul's OK on its own (SRC-014)

The metrics page's "Time to apply" section shows how long each stage took, for applications
started in the last 30 days:

- posting to Northstar finding the job;
- finding it to a ready package;
- ready to approved (the wait for an OK);
- approved to sent;
- posting to sent.

The wait for an OK comes first, under its own heading, so Paul can see when he is the bottleneck.
It is split into his own approvals and a rule's, and says how many packages wait now and how long
the oldest has waited.

How it is built:

- Nothing is stored. `readTimeToApplyRows` (packages/db, read-only) reads the job's `posted_at`
  and `first_seen_at`, the application's `package_ready` and `submitted` moves, and the
  `decided_at` of its package approvals that weren't undone (either package table). A package
  waits when the newest round's request has no live decision and no withdrawal, as To approve
  reads it.
- `timeToApplySummary` (packages/domain) builds the chain and the medians.
  - A round prepared again is measured from its own ready time.
  - A stage whose end comes before its start is left out and counted.
  - Below 20 a stage shows its count only (DX-003).
- `GET /pipeline/time-to-apply` (session only) serves it. A failed read is a 503.

Times, codes and counts only: no id, name or URL leaves the reader. Sending and approval are
unchanged.

## NS-567: tailored skills may cite LinkedIn and site evidence (ADR-0096)

Paul chose option 1 on 2026-12-20. `readTailorInput` also reads `skillEvidence`
(`readSkillEvidence`): the atoms of the candidate's current LinkedIn and personal-site imports,
with no role. `tailorSkills` adds a skill one of those atoms names in its `how` only when the
job asks for it and no resume atom proves it, citing the evidence atoms, `added: true`, so Paul
can still toggle it off. `validateTailoredResume` looks evidence atoms up for skills only: a
line citing one fails as an unknown atom, and a skill citing evidence that doesn't name it fails.
Resume lines, the audit's master and locked facts are unchanged. No schema change.

## NS-587 a site switches itself off after one unverified send (canary hardening, NS-572)

For the Ashby canary, `PROFILE_SITE_TRIP_AFTER` is 1. Paul approved it in the session on 2026-12-20,
answering "Should I set the pause threshold to 1 and update its tests to match?" with "I approve
whatever makes my application #1". While receipts are unproven, a send that may have gone wrong costs a real
application, so a single unverified send now turns the site's `agent:profile-send.<site>` off as
`system`.

The pause line comes from the threshold (`siteTripReason`) and reads "Paused after 1 unverified
send".

Everything else is NS-572's:
- a stop before the press is skipped;
- a confirmed or mail-proved send never trips;
- Paul's own approvals and his saved rule's are not counted;
- each site counts only its own sends;
- turning a site back on starts over.

Steady state may set the constant back to 2; only the constant and the tests that expect one change
(the pause line follows it).

## NS-594 a site with no link preview image (PRF-003)

- `auditSiteHtml` reads `og:image` from the home page it already has, through the same `meta()`
  reader. A page with preview text but no image (or an empty one) gets `site_no_og_image`; a page
  with no preview text gets only `site_no_open_graph`, never both.
- The image's address is checked for presence only, never fetched: the home page stays the one
  read.
- The 2 discoverability points for link previews are split, 1 for the text and 1 for the image,
  so the part still adds up to 25. A page with no preview text rules the image out (`RULES_OUT`),
  so its one fix still costs both points and never grades above a half-done preview.

## NS-589 atom-text terms count in tailoring and the pre-send score (TLR-001, TLR-004)

A bullet that names a job's technology in its own text ("Built the Kafka consumer") now ranks for
that requirement even when the term is in neither the atom's `how` nor the skills line:
`atomTerms` also returns each `jobTerms` word the atom's own text names (`atomNamesJobWord`: its
`how`, or its text with the job's capitals; a line's capitalised first word counts only when
written like a name, so "Swift turnaround" or "Go-live" never stand for Swift or Go), so the line
survives a one-page trim and the requirement isn't noted as not claimed. `preSendScore` takes the
resume, and such a term covers a requirement only when an atom the page's lines cite names it;
a dropped line, or the job's word elsewhere in the render, proves nothing. A layout-preserving
upload is scored on the lines it sends, not the one-page selection. No new skill, no change
to the validator or lines, no schema, no ADR.

## NS-597 A visible browser for a send on a site with a live check (APPLY-004, ADR-0098)

Two live Lever sends were refused with status 400 after a person passed the puzzle through the
app's relay in a headless browser. Paul chose (2026-12-20) to try a real window: with
`WORKER_VISIBLE_CHECK_BROWSER=on`, a send on hosted Lever starts the same Chromium with a window
(`visibleFor`, `launchGenericDriver`), and Paul answers the check there. The proxy, arguments,
context, WebRTC check and guard are unchanged; in a window the typed values are read back once
more right before the press and the file picker never shows. Page reads, fill-only, Ashby and
every other site stay headless. ADR-0098 is Proposed. If sends are still refused the fallback
is the extension filling in Paul's own browser.

## NS-596 a strict Greenhouse confirmation, ready for Paul's go-live (ADR-0100, Proposed)

Greenhouse sends now decide "sent" only through `isGreenhouseConfirmation`, which is as strict as
Ashby's check. All of these must hold:

- both addresses are https on Greenhouse's hosts, with no port or credentials;
- the page after the click is the approved posting's own confirmation (the hosted
  `/<board>/jobs/<id>/confirmation`, or an embedded board's own embed address);
- the form and every submit control are gone;
- the words show in `innerText` after the click and were not there right before it.

The deterministic driver now records the words before every press and whether the form is gone
after it (`PageState.shown`). The path and words are still hand-written, and the tests use
synthetic pages only.

Going live is Paul's, in order:

1. record a real Greenhouse confirmation page;
2. accept ADR-0100;
3. turn on `agent:profile-send.greenhouse`.

Until then a missed page is a handoff, never a false "submitted".

## NS-600 a bounded receipt watch after Greenhouse's press

The deterministic driver already waited after the press for the page to leave the form's address
(at most 30 s) and for the network to go quiet. A receipt the page's own script draws could still
be painting then, so the one read failed the strict marker and the send went to Paul. Now, only
when the page moved, `fillAndSubmit` watches (`watchReceipt`, `browser/driver.ts`): a look every
`RECEIPT_WATCH_POLL_MS` (250 ms) for at most `RECEIPT_WATCH_MS` (5 s, Ashby's figure), ending early
once no form or submit control is left and the shown words differ from those before the click. It
only reads and waits, and its stop rule decides nothing: `isGreenhouseConfirmation` (NS-596) still
judges the snapshot taken after it. The Greenhouse record was renumbered ADR-0099 to ADR-0100 in
the same PR, since Paul's NS-598 also took 0099.

## NS-562 the job site's answer on the application's page (ADR-0094, accepted)

After an unclear send on Ashby or hosted Lever, the application's page now says in fixed words
what the job site answered, always followed by "This isn't proof". The general filler's driver
turns what it already watched after the press into one code (`SITE_ANSWERS`, 17 codes, no status
numbers), outside the page state and the verdict. The gateway passes it to `recordNeedsHuman`,
which keeps it as `siteAnswer` in the existing `apply_submission.needs_human` payload (no
migration). `readApplicationStops` reads it back, the API's stop returns it (`unreadable` for
anything off the list), and the page words it (`src/site-answer.ts`). It decides nothing: the
verdict, the handoff, Status and retries are the same for every code. Paul accepted ADR-0094 with
the plan.

## NS-602 a person's check reaches Paul faster (slice 1)

Four changes, all about the two minutes a live check waits for Paul. (1) When the general filler
offers a check in the app (Ashby's or hosted Lever's puzzle, Ashby's emailed code), the gateway
tells the binding's `onLive` the check's kind, fire and forget, and the worker's send path pushes
at once (`pushLiveCheck`, `src/live-check-push.ts`): a new `live_check` push (the application's id
and `captcha` or `email_code`, nothing else), claimed once per submission under
`live_check:<submission id>:notify` (migration 0201 widens the claim key's CHECK), through the
same switch, breaker and sender as the notifier. A tap opens the application's page. (2) A handoff
push now names its application and opens `/pipeline/<id>`. (3) A stop at a person's check
(`captcha`, `mfa`, `login`, `account`) signals the notifier, which wakes at once instead of at its
next minute (`notifyWakeSignal`, behind `patched`). (4) A person-check card that may be filled leads
with "Fill it and open the site" (`FillAndOpen`): one click arms the fill (ADR-0080) and only then
opens the site in a new tab. Nothing answers or skips a check, and no window or grant changed.

## NS-602 slice 2: a stopped send reaches Paul as fast as a check, and how long checks take

Paul's added scope: a failed send gets the same fast card and push as a check, as a handoff and
never a fallback. Every stop that opens a card now wakes the notifier at once (`WAKE_REASONS`). A
clear stop (nothing pressed) offers finishing on the site, which a changed page or an early browser
failure had no way to before. A stop that may have gone out never offers filling or a plain retry;
its card in the lists shows what the job site answered and "This isn't proof", and keeps Paul's own
"It didn't go through, prepare it again" (his choice, 2026-12-22). The metrics page has "Checks you
passed yourself": the time from a check stop to its card closing, read-only, nothing stored. No
migration.
