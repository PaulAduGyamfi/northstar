# NS-596: A strict Greenhouse confirmation marker, ready for Paul's go-live

Status: approved by Paul (2026-12-20)
Requirements: APPLY-* auto-submit safety, RES-* fail small, SRC-012 freshness (volume)
Rules that apply: ADR-0002, ADR-0003, ADR-0004, ADR-0078, ADR-0088 (NS-549 verdict), ADR-0090,
ADR-0093 (item 6: Greenhouse last), ADR-0095, ADR-0097, `.claude/rules/gateways.md` (markers:
NS-387, NS-395), `.claude/rules/tests.md`

## Why
Greenhouse is the largest bucket of jobs Northstar can send by itself. ADR-0090 and ADR-0093 item 6
hold it back for one reason: its confirmation marker is hand-written, so a "submitted" could be
wrong. Paul wants it ready to switch on once he has seen a real confirmation page.

## What the code does today (checked before planning)
- **Greenhouse already has its own headless path.** It goes through `submitApplication` and the
  deterministic adapter (`adapters/greenhouse.ts`), not the general filler. ADR-0078 keeps that
  path open. `headlessSendSite` (`packages/domain/src/preparable.ts`) gates only the general
  filler, so adding Greenhouse to it would change nothing. The issue's "add Greenhouse to
  `headlessSendSite`, off by default" is already done another way:
  - `agent:profile-send.greenhouse` is the per-site opt-in. It is off until Paul turns it on
    (NS-552, `OFF_UNTIL_TURNED_ON`).
  - The daily cap of 5 (ADR-0095) applies.
  - The breaker trips after one unverified send (ADR-0097).
- **The send path already decides "sent" only through `verdictFor`** (NS-549, `submit.ts`): `dom`
  comes from `adapter.isConfirmation`, and `network` is always `unknown`. There is no direct-POST
  path, so no 2xx can count. A run with no marker ends `needs_human` with `no_confirmation`, which
  is pressed and unverified, so the breaker trips.
- **The gap is the marker itself:** `pathname.endsWith("/confirmation") && words include "thank
  you for applying"`. Compared with Ashby's marker (`isAshbyConfirmation`) it is missing:
  - an https check, the exact host, and no port or credentials;
  - a check that the page is this posting's own confirmation, not any page ending in
    `/confirmation`;
  - a check that the form and its submit button are gone;
  - a check that the words appear after the click and did not appear before it.

## Behavior
1. **A strict Greenhouse confirmation** in a new `greenhouse-confirmation.ts`, built like
   `ashby-confirmation.ts`. `isGreenhouseConfirmation(applyUrl, after)` is true only when all of
   these hold:
   - Both URLs parse, are https, have no port or credentials, and sit on one of the adapter's two
     hosts (either one: Greenhouse moves boards between them).
   - The page after is the approved posting's own confirmation: the same `/<board>/jobs/<id>` with
     `/confirmation` added. That path shape is hand-written and unrecorded (see Open questions).
   - The form and its one submit button are gone.
   - The browser shows the words (`innerText` through `shownText`, never the HTML), and they were
     not on the page before the click.
2. **The deterministic driver reads two more things** at every press (only the Greenhouse marker uses them; other adapters ignore them):
   - the page's shown words right before the click (as the embed path does today);
   - whether the form is gone after it.

   It reads them the same way, and changes nothing else about the press: no new click, wait or
   retry.
3. **`submit.ts` uses the strict check for Greenhouse** as the `dom` input to `verdictFor`. Every
   other adapter keeps its marker.
4. **New ADR, Proposed (ADR-0100).** It amends ADR-0090 and ADR-0078 and names Greenhouse as a per-site
   unattended-send site behind this marker. Its go-live needs all three of:
   - (a) Paul records a real Greenhouse confirmation page, and the marker is checked against it.
     Any mismatch is fixed only from that recording.
   - (b) Paul accepts the ADR.
   - (c) Paul turns `agent:profile-send.greenhouse` on.

   The agent does none of these.

## Acceptance criteria
- [ ] Domain/gateways: a synthetic (example.com employer, hand-written) confirmation that meets
      every rule leads `verdictFor` to `submitted`.
- [ ] Each rule alone fails the marker:
  - an http page;
  - another host;
  - another posting's `/confirmation`;
  - the words with the form still there;
  - words that were there before the click;
  - the words only in the HTML;
  - a port or credentials in the URL.
- [ ] A Greenhouse run whose page shows no marker ends `needs_human` with `no_confirmation`, never
      `submitted`. It is pressed and unverified, so the breaker switches Greenhouse off.
- [ ] Nothing counts a network success: `verdictFor` with `network: "ok"` and no marker is not
      `submitted`.
- [ ] Other adapters' markers are unchanged.
- [ ] `/verify` is green in gateways (and domain if touched).

## Failure modes
- The marker is wrong about the real page (its words or path differ). Every real send then ends
  as a handoff Paul sees, never a false "submitted". That is the safe direction. Go-live (a) fixes
  it from a recording.
- The words-before read fails. That reads as no marker, so a handoff, never a send.

## Observability
- The existing span attributes stay: `northstar.apply.proof` and the verdict.
- No new event. A stop is the existing `apply_submission.needs_human`.

## Out of scope
- A direct-POST Greenhouse path (ADR-0090 item 8).
- Turning anything on, recording a real page, or accepting the ADR. These are Paul's.
- Changing other sites' markers.

## Open questions
- Greenhouse's real confirmation path and words are unrecorded. Today's `/confirmation` and "thank
  you for applying" are guesses from #794 item 8. The posting-scoped path is a further guess, and
  only Paul's recording settles it.
