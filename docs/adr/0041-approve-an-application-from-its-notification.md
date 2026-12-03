# ADR-0041 — Approve an application from its notification

**Status:** Accepted (Paul, 2026-12-03, with the answers under "Paul's answers") · **Date:** 2026-12-03

## Context
S1 (`docs/00-vision.md`) says applying takes at most one click per submitted application.
APR-003 says a push notification can approve directly. Paul chose auto-submit for strong
matches (#571), through the Gate's policies (ADR-0017). Every other application waits in To
approve.

Today a push only opens the app. ADR-0032 item 7 says a push never acts, and item 4's approval
push "has no action button and carries no token". So one application takes several taps: open
the notification, sign in if the session ended, find the card, then press Approve.

#571 (NS-325) asks for an "Approve" action on an application's notification, under four
conditions:
- it approves exactly the request that push named;
- it needs a fresh session or a passkey on that device;
- it keeps the 2-minute undo window;
- it never applies to replies or calendar writes unless Paul opts in.

It also asks that the resume preview (NS-318, #562) be reachable from the notification before
approving.

The pieces exist:
- the approval push names one request by id and kind (ADR-0032 item 4, NS-204);
- the Queue decides only through `POST /approvals/decide` (NS-139), and `apps/api/src/approvals.ts`
  holds the only callers of `decideApprovals` and `undoDecision`;
- passkeys (ADR-0022) already make a challenge bound to one subject: the vault reveal binds its
  challenge to one tenant (ADR-0024, NS-245);
- the resume preview reads `GET /approvals/resume?requestId=` (NS-318).

Northstar's web app runs on Paul's computer: it listens on 127.0.0.1 and opens at
`northstar.localhost:3100` (ADR-0018), and a passkey is tied to that host name (ADR-0022).
So the notification this record means is the one on that computer's browser. How a phone could
reach the app is a separate decision (Open questions).

This record amends ADR-0032 items 4 and 7. Everything else in ADR-0032 stands: fixed words, ids
only, the endpoint allowlist, at most one push per item and the `push` switch.

## Decision
1. **Only application packages get the action.**
   - The service worker adds an "Approve" action only to an approval push whose kind code is
     `application_package` (`PUSH_REQUEST_KINDS`, `packages/domain`).
   - Replies (`email_reply`), answers, prep plans and the "N more waiting" push keep the plain
     tap.
   - Opening another kind to the action needs a later record and Paul's opt-in, a per-kind
     setting off by default.
   - `vault_reveal` is never pushed (ADR-0032 item 4).
2. **The push stays as it is.** The payload is still `{ v: 1, kind: "approval", id, request }`:
   no token, grant, URL or text.
   - The action is added by the service worker from the checked kind code, so a push can't ask
     for an action itself.
   - A second action, "See it", opens the Queue with that request on its card
     (`/approvals?request=<id>`), where "Show the resume" and "Show the answers" already are. That
     keeps the resume one tap away before approving. A tap on the notification itself, not on an
     action, still opens the same card, so on a browser that shows no actions nothing is lost.
3. **The action approves only on a passkey made for that request.**
   - Tapping "Approve" opens one page of Northstar's own, `/approvals/approve?request=<id>`, built
     from the checked id the same way `pushPath` builds its paths. It is added to the service
     worker's `OPENABLE` list.
   - The page is an ordinary URL, so any link can open it, not only a notification. It never
     asks for a passkey on load. It shows the job's title and company (`whoFor`), what approving
     does (`APPROVE_MEANS`) and a "Show the resume" link. Then it shows one button, "Approve
     <title> at <company>". The passkey prompt starts only when Paul presses it. A browser's
     passkey sheet looks the same for every ceremony, so the press, after the job is on screen, is
     what shows he meant this request. It also suits browsers that start a passkey prompt only
     after a tap.
   - The challenge comes from a new passkey ceremony, `approve`, issued by
     `POST /approvals/approve/options { requestId }` and bound to that request id. The options
     route issues one only while the stored request is pending and its stored kind is
     `application_package`; the kind and state are always read from storage, never from the
     client. It works the
     way the reveal challenge is bound to one tenant: single use, 60 seconds, user verification
     required.
   - Both routes live in `apps/api/src/approvals.ts`, beside `/approvals/decide`, so that file
     stays the only caller of `decideApprovals`.
   - Both routes take exactly one id, checked as a lowercase UUID, so one request can't be two
     challenge subjects. Never the batch shape of `/approvals/decide`.
   - `POST /approvals/approve { requestId, assertion }` checks the assertion for that request
     only. It then calls the Gate's own `decideApprovals` for that one id, `approve`, by `user`.
     It refuses with no decision when:
     - the request isn't pending: decided, or withdrawn by Paul, the system or a gateway,
       including by an edit, which withdraws it and files a new request (NS-203);
     - its kind isn't `application_package`.
   - Both routes need a session too (ADR-0018). If the session ended, the page says so and offers
     the passkey sign-in first. Sign-in and the approve assertion are two separate ceremonies.
   - A failed assertion counts toward the sign-in throttle, as the reveal's does.
4. **The undo window is unchanged.**
   - The decision takes effect after ADR-0017's 2 minutes.
   - The page then shows the Queue's own countdown and Undo, through `POST /approvals/undo`.
   - Nothing is sent before the window ends. The relay signals only a decision past its window
     (NS-213 slice 2).
5. **Nothing else changes for the Gate.**
   - The approval is Paul's (`decidedBy: user`), the same as a tap in the Queue, so the record
     shows how it was made only in its span (`api.request` with `northstar.approve.via:
     approve_page`). The page can be opened by any link, so the span names the route, never
     "notification". No new decision kind or column.
   - `verifyApproval` and the Apply Gateway are untouched.
   - The `auto_apply` switch still stops every submission.
6. **ADR-0032 item 7 becomes:** a push never acts by itself. An "Approve" action opens
   Northstar's own page, which approves the one request the push named only after Paul's
   passkey assertion for that request, inside his session, with the undo window. Any other tap
   only opens the app.
7. **ADR-0032 item 4 is amended in two sentences.** "The notification has no action button"
   applies to every approval push but `application_package`. "Paul approves in the Queue, signed
   in, through `POST /approvals/decide`" gains: or on the approve page, signed in, through
   `POST /approvals/approve`, with a passkey made for that request. The rest of item 4 stands.

## Threat model
- **A notification shown while the computer is locked**: the action can't approve without a
  passkey assertion, and a passkey needs user verification (a fingerprint, face or the device
  PIN or password).
- **A computer left unlocked with a live session**: anyone at it can already open To approve and
  press Approve with no passkey (ADR-0018's 12-hour session). The passkey makes this path no
  weaker than the Queue, not stronger. User verification usually falls back to the device PIN or
  password, so anyone who knows it can pass it, as for sign-in. Whether the Queue's Approve for
  `application_package` should need the same assertion is an open question below.
- **A link to the page** (a lured page load, a chat message, another site): the page prompts
  only after Paul presses the button naming the job, and approves only the id in its URL while
  it is a pending application package. A request id is a random UUID, but the design doesn't
  rely on keeping it secret.
- **A forged or replayed push**: a push names only an id. The page approves only that id, and
  only while it is pending and an application package. A replayed push for a decided request
  approves nothing.
- **A swapped id** (a push for request A, an assertion reused for B): the challenge is bound to
  the request id and used once, so an assertion made for A can't approve B.
- **A changed package after the push**: an edit files a new request and withdraws the old one
  (NS-203). The old id is no longer pending, so the action approves nothing and the page says to
  look in To approve.
- **Approving without looking**: the page names the job and has "Show the resume" before the
  passkey prompt. "See it" opens the full card. The undo window still holds.
- **Cross-site requests**: the new routes take a session (SameSite=Strict, `Origin` checked) and
  a fresh assertion bound to the request, so no other site can call them directly. Once the page
  itself runs, its own calls are same-origin, so those checks don't protect it: the button press
  and the passkey do.

## Alternatives considered
- **Approve straight from the service worker** (`fetch` the decide route on the action, with the
  session cookie): truly one tap. But anyone at an unlocked computer could approve, and a
  service worker can't ask for a passkey. Refused.
- **A fresh session alone** (approve without a passkey when the session was opened in the last
  few minutes): one tap less on a device just used. The issue allows it. It is weaker on a
  shared or unlocked device. It is left for Paul to choose, recorded under Open questions.
- **A token in the push** (a signed one-time grant): the push services would carry something that
  approves, against ADR-0032 item 4's "ids only". Refused.
- **No action, a better landing page only**: keeps ADR-0032 as it is but misses S1 and APR-003.

## Consequences
- An application takes the notification's "Approve", the page's button naming the job, then the
  device's passkey check. That is two taps, not one: the second tap is what shows Paul meant this
  request (Threat model), so S1's one click is not fully met. Fewer taps would need the page to
  prompt on load, which the threat model refuses.
- On a browser that shows no notification actions, a tap opens the Queue as today, so nothing is
  lost. Which browsers show them is an open question for slice 2.
- A new passkey ceremony, `approve`, joins `register`, `sign-in` and `reveal` in
  `apps/api/src/passkeys.ts`, with its own challenge store.
- `sw.js` gains actions and one path. `OPENABLE` stays anchored and takes only
  `/approvals/approve?request=<uuid>` besides today's paths. `notificationclick` picks it only when
  `event.action` is `approve` and the push's checked kind is `application_package`; a plain tap
  never reaches it. Tests pin both, and the parity test with `pushWords` covers the words.
- Build slices, each its own ticket:
  1. The API's two routes and the `approve` ceremony, with tests for the bound challenge,
     single use, kind and state refusals, and the session.
  2. The page and the service worker's actions, with words through the plain-words and
     readability tests, and screenshots.

## Open questions
- Does Paul want a passkey every time, or a fresh session (say, signed in on that device in the
  last 10 minutes) to be enough? This record picks the passkey. Changing it is one rule in
  slice 1.
- Should the Queue's own Approve for `application_package` also need a passkey assertion, so an
  unlocked computer with a live session can't approve either? Today it doesn't.
- Which browsers show notification actions, and which start a passkey prompt only after a tap?
  Slice 2 checks the browsers Paul uses before building the page.
- How would a phone reach the app? It runs on 127.0.0.1 and passkeys are tied to its host name, so
  approving from a phone needs its own decision (remote access, a new origin, its own passkey).
- Should answers (`answer`) join application packages later? They can be banked and reused, so
  they are left out until Paul opts in.

## Paul's answers (2026-12-03)
Paul accepted this record in chat on 2026-12-03 and answered the open questions:
- **Passkey only when signed out.** Where this record picks a passkey every time, Paul chose otherwise: if he is already signed in to Northstar on that device, the Approve button approves that one request in his session, with no passkey. When there is no live session, the page first asks him to sign in with his passkey (the existing sign-in ceremony), then shows the job and the same one-press button. The assertion only signs him in and approves nothing itself, so no unauthenticated route shows a job's name and no request-bound ceremony is needed (agent 1's design, agreed before this record merged). The page still never acts on load (he presses the button naming the job), and the 2-minute undo window still applies. Slice 1 sets this rule.
- **The Queue's own Approve stays one tap.** No passkey in To approve.
- **Computer only for now.** Phone access waits for Paul's hosting decision. Notifications and Approve work in the computer's own browser.
- The browser check and `answer` requests stay as written above: not now.
