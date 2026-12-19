# NS-558: Drafted replacements for the profile grade's text fixes

Status: done (autonomous lane): slice 1 #1480, slice 2 this PR
Parent: #1415 (NS-554) → #1327 → #1257 · Issue: #1417
Requirements: GRD-003 (drafted replacements, the user applies them); builds on GRD-001/002
Rules that apply:
- ADR-0004: every claim cites an atom or story, checked by plain code.
- ADR-0006 and ADR-0013: a route has a versioned prompt and an eval set.
- ADR-0016 item 8: a new route stays off on hand-written fixtures until Paul records real ones.
- ADR-0003: nothing writes to LinkedIn.
- `.claude/rules/web.md`: plain words, no `.primary` on a per-item form.

## Why
The Profile grade tells Paul what to fix ("Add an About section"). For a text fix, he still has
to write the words. GRD-003 asks for a drafted replacement in his own voice, which he copies
and applies himself.

## Behavior
Three text fixes get a drafted replacement:
- **LinkedIn headline** (`linkedin_no_headline`): no model. Paul's saved one-line summary is
  already his headline, cited and checked (`thesisHeadline`, NS-231), with its own Copy button on
  "Your one-line summary" (`/settings/thesis`). The fix links there.
- **LinkedIn About** (`linkedin_no_about`) and **GitHub profile README** (`github_no_profile_readme`):
  a new route, `profile-copy-draft`.
  - **Input:** the kind, Paul's evidence (approved stories and current resume atoms, as the
    outreach note uses them), his voice guide and phrases to avoid.
  - **No scanned page text goes in**, so the route reads no text from outside Northstar.
  - **Output:** sentences, each citing evidence with a verbatim excerpt.
  - **Check:** plain code (`validateProfileCopy`). Every sentence is a claim held to the
    answer-draft rules and the reply's claim-word rules. It also refuses hidden spaces, too few or
    too many sentences, and too many words. A failing draft is never shown.

The draft is made only when Paul presses "Draft it" on that fix. It is shown with a Copy button
and is never stored or sent anywhere: Paul pastes it himself. Opening a pull request on his
GitHub repo (GRD-003's second half) is out of scope: it needs the Approval Gate and its own ADR.

Until Paul records real fixtures, the route is off (ADR-0016 item 8), and the page offers no
"Draft it".

## Slices
1. **Route, check and eval.** `packages/profile/src/profile-copy/` (schema, route, check,
   drafter), the prompt and its lock, and an eval set with hand-written fixtures. Also its name in
   `part-names.ts` and the web's copy.
2. **API and page.** `POST /profile/grade/draft` and `GET /profile/grade/drafting` (session;
   drafted on Paul's press only, behind `PROFILE_COPY_DRAFT`), the grade page's "Draft it" on the
   About and README fixes with Copy, and the headline fix's link to the saved summary.

## Acceptance criteria
- [x] A draft whose every sentence cites evidence verbatim passes. A sentence with no cite, a
  wrong quote or an unknown id fails, naming the sentence and never the text.
- [x] A claim-word, hidden-space or length problem fails.
- [x] The drafter returns `off` until enabled, `no_evidence` without evidence, and `needs_human`
  on any failed check. It never returns an unchecked draft.
- [x] The eval replays offline at or above its baseline. Cases are synthetic.
- [x] The headline fix links to the saved summary's page, which shows it only when
  `thesisHeadline` is ok.
- [x] The endpoint is session-only, drafts only on a POST, and stores nothing.
- [x] Reviewer and security-reviewer on each PR.

## Failure modes
- **Model refuses, truncates or returns a bad shape:** `needs_human`, and the page says it
  couldn't draft this time.
- **Gateway down, spend cap reached or breaker open:** the call throws and the endpoint answers
  503. The page says to try later.

## Observability
The gateway records the call's span and spend as for every route. The endpoint's span carries
the kind and outcome code only, never the text.

## Out of scope
- A GitHub pull request for the README.
- Drafting for any other fix.
- Storing drafts or their history.
