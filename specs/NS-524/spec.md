# NS-524: Fill each page of a multi-page form, and mark an application submitted, from the extension

Status: in progress
Issue: #1314 (parent #1257, after NS-522 #1312)
Requirements: APPLY-006, ACC-007, NFR-SEC-004, RES-005
Rules that apply: ADR-0080 (Accepted, option 1: one arm, one fill), ADR-0019, ADR-0048,
ADR-0078, `.claude/rules/extension.md`

## Why
Multi-page portals (Workday, Oracle, iCIMS) ask questions on several pages. Today the popup's
"Fill this application" fills one page per arm, and the popup forgets what it did as soon as it
closes. Paul also has to find the application in Northstar himself to say he submitted it.

## Paul's decisions (2026-12-18, in this ticket's session)
- **A new arm for each page.** ADR-0080 stays exactly as accepted: one arm fills one page, and a
  second request for a used arm still warns on Status. The popup makes the next arm one click away
  instead of widening the arm.
- **"Mark as submitted" opens Northstar's own button.** The extension key gains no power to change
  an application's status; Paul presses "I applied" or "I submitted it" on the application's page.

## Behavior
1. **The application's page.** A served match also answers `page`: the application's page in the
   web app (`<NORTHSTAR_WEB_ORIGIN>/pipeline/<applicationId>`), added after the fill was served,
   like `about`. Whoever holds the arm already has far more. A refused match answers nothing new.
2. **The page tally.** After each one-click fill, the popup records that page's counts (filled,
   couldn't be filled, needs your click) under the application's page, in `chrome.storage.session`
   (counts and that link only: never a value, label, address of the job site or title). It shows
   every page so far: "Page 1: 8 filled, 1 couldn't be filled, 2 need your click." The tally is
   tied to the browser tab its pages were filled in: it shows only in that tab, and a fill for
   another application or in another tab starts a new one. The record expires after 2 hours.
3. **Get the next page ready.** With a tally, the popup offers "Get the next page ready". It opens
   the application's page in Northstar in a new tab, where Paul presses "Fill with the extension"
   again (a new arm), then comes back and presses "Fill this application". The same button
   re-arms after the 10 minutes run out. When the match is refused (`no_match`) in the tally's
   tab, the popup says to get the next page ready, instead of the first-time message; a server
   error or another tab keeps the first-time message.
4. **Mark as submitted.** With a tally, the popup offers "Mark as submitted". It clears the
   tally, then opens the application's page in Northstar and says to press "I applied" (or "I
   submitted it") there.
   Both buttons open the page in a new tab behind the popup, because Chrome closes a popup that
   loses focus, so the popup stays open to show the next step. The extension never changes the application's status and never presses the
   site's Submit.
5. **A link is checked before it opens.** The popup opens only an `http` or `https` address on a
   loopback host or a `*.localhost` host, with no username, password or query, whose path is
   exactly `/pipeline/<uuid>`. Anything else is dropped, and the buttons don't show.

## Acceptance criteria
- [ ] API: a served match answers `page` for each fill kind; a refused one doesn't.
- [ ] Extension: each one-click fill adds its page's counts; a different application starts over;
  the tally shows every page; old records are dropped; only counts and the checked link are stored.
- [ ] Extension: the two buttons open only a checked link, in a new tab; "Mark as submitted" clears
  the tally; a refused match with a tally points to "Get the next page ready".
- [ ] No new permission (`manifest.test.ts`); nothing new runs before Paul's click.
- [ ] `/verify` passes in `apps/api` and `apps/extension`.

## Failure modes
- `chrome.storage.session` can't be read or written: the fill still happens; the popup shows that
  page's result alone and no buttons.
- An older API with no `page`: the fill works as before, with no tally buttons.

## Observability
No new events: each page's fill is already audited (`*.prefilled`, `method: "match"`), and Paul's
"I applied" writes its own.

## Out of scope
Widening ADR-0080's arm, an extension-key endpoint that changes status, filling later pages
without a new arm, and pressing any button on the job site.
