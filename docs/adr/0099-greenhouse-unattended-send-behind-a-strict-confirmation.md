# ADR-0099 — Greenhouse sends unattended only behind a strict, recorded confirmation

**Status:** Proposed (agent-drafted under NS-596, #1519). Needs Paul's acceptance; an agent can't
accept it (ADR-0016 item 6). · **Date:** 2026-12-20 · **Amends:** ADR-0090 (names Greenhouse as an
admitted site) and ADR-0078 item 1 (Greenhouse's headless path). · **Uses:** ADR-0003, ADR-0088,
ADR-0093 (as amended by ADR-0097), ADR-0095.

## Context
Greenhouse is the largest bucket of jobs Northstar can send by itself. It already has its own
headless path: the deterministic adapter (`packages/gateways/src/apply/adapters/greenhouse.ts`)
through `submitApplication`. ADR-0078 keeps that path open. The "Your profile only" rule may send
on it only while Paul's switch `agent:profile-send.greenhouse` is on (ADR-0093). That switch is
off until he turns it on, with a cap of 5 a day (ADR-0095) and a pause after one unverified send
(ADR-0097).

ADR-0090 admits a site to unattended send only behind:
- a terms review;
- a recorded real confirmation page;
- a receipt check as strict as Ashby's.

ADR-0093 item 6 says Greenhouse goes last, because its marker was hand-written (#794 item 8). That
marker read only two things:
- the path ends in `/confirmation`;
- the words "thank you for applying" are shown.

It didn't check the host scheme, that the page is this posting's own confirmation, that the form
is gone, or that the words are new since the click. So a loose page could have counted as a
confirmation. That is the false "submitted" the NS-436 rule and ADR-0088 forbid.

NS-596 makes the marker as strict as Ashby's. It is built and tested on synthetic pages only. The
real page is still unrecorded.

## Decision
1. **Greenhouse's one `dom` signal is `isGreenhouseConfirmation`**
   (`packages/gateways/src/apply/greenhouse-confirmation.ts`), used by `submitApplication` for the
   Greenhouse adapter in the NS-549 verdict. It is true only when all of these hold:
   - Both addresses are https on Greenhouse's own hosts, with no port or credentials.
   - The page after the click is the approved posting's own confirmation:
     - `/<board>/jobs/<id>/confirmation` for a hosted board;
     - for a board Greenhouse embeds on the employer's site, the embed's own confirmation address
       for that board and posting.
   - The application form and every submit control are gone from the page.
   - The browser shows the confirmation words (`innerText`, never the HTML), and it didn't show
     them right before the click.

   The deterministic driver records the words before the click and whether the form is gone, for
   every press. No network success counts (NS-436, ADR-0088).
2. **Greenhouse is admitted under ADR-0090 only after all three go-live steps, in this order:**
   1. Paul records a real Greenhouse confirmation page from a submission of his own. The marker's
      path and words are checked against it and corrected only from that recording, never
      loosened.
   2. Paul accepts this record.
   3. Paul turns on `agent:profile-send.greenhouse`.

   An agent does none of these.
3. **Until then nothing changes for Paul:**
   - Paul's own approvals still send on Greenhouse as before, behind the strict marker.
   - The built-in rule can't send on Greenhouse while its switch is off.
   - A real page the marker misses ends as a `no_confirmation` handoff, never a false
     "submitted".
4. **The limits stay as they are:** the cap of 5 a day (ADR-0095), the pause after one unverified
   send (ADR-0097), and stopping on any challenge (ADR-0003). Each still applies.
5. **The terms review** that ADR-0090 item 2 requires is an open question here (below). Paul's
   acceptance should come after it.

## Alternatives considered
- **Keep the hand-written marker and turn Greenhouse on.** Rejected: a re-shown form or another
  posting's confirmation page could pass it.
- **Add Greenhouse to `headlessSendSite`.** That gate covers only the general form filler, and
  Greenhouse has its own path. The per-site switch is the opt-in.
- **Count a 2xx from Greenhouse's submit request.** Rejected: a network success is never proof
  (NS-436, ADR-0088).
- **A direct POST to Greenhouse's public apply API (ADR-0090 item 8).** Deferred. Its submit
  endpoint and upload call aren't in the repo yet. It would still need this marker or a
  mail-confirmed receipt.

## Consequences
- + Greenhouse can be switched on safely once a real page confirms the marker. It is the biggest
  volume gain available.
- + A loose page can no longer count a Greenhouse send as confirmed, whoever approved it.
- − Until the recording, a real Greenhouse confirmation that differs from the hand-written path or
  words ends as a handoff, even for Paul's own approvals. That is the safe direction, but more
  handoffs are possible.
- We must keep: the marker only ever made stricter or corrected from a recording; the driver's
  reading around the press; the go-live steps as Paul's alone.

## Open questions
- Greenhouse's real confirmation path and words (#794 item 8). Only Paul's recording settles them.
- The terms review ADR-0090 item 2 requires for Greenhouse: whether its terms allow automated
  submission on a candidate's behalf. It isn't recorded in the repo.
