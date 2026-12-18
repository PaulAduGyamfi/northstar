# ADR-0078 — Send headless only on job sites with a provable receipt

Status: Accepted by Paul on 2026-12-18 ("i aprove allll", confirmed by him in the agent's session; NS-535, #1352). Proposed (NS-477, #1198; Paul's SaaS Phase 1 directive A, parent #1191)
Amends: ADR-0034 (the general form filler sends on any career site), ADR-0039 (account steps),
the Oracle path (NS-391). Uses: ADR-0003, ADR-0048, ADR-0051.

## Context

Northstar sends an application with no one at the screen through two paths: the deterministic
Greenhouse adapter, and the general form filler (ADR-0034), which reads any career site, Ashby's
pages, hosted Lever and Workable postings, Workday's account flow and Oracle's code sign-in. Outside
Greenhouse and Ashby no confirmation page is recognized, so almost every general filler submission
ends as a `no_confirmation` handoff: Paul can't tell whether it went out. A product sold to other
people can't send applications it can't prove were received.

SmartRecruiters' one-click apply answered headless Chromium with DataDome's bot check when its
page was recorded (NS-142 slice 3). Northstar never evades such a check (ADR-0003), so it has no
headless path there.

## Decision

1. Headless sending is frozen to Greenhouse, Ashby, Lever and SmartRecruiters
   (`headlessSendSite`, `packages/domain`). Today that is Greenhouse's adapter, Ashby's host and a
   hosted Lever posting; SmartRecruiters has no headless path and stays out of the queue until one
   with a receipt exists. Amended by NS-488 (Paul, 2026-12-17): a SmartRecruiters posting goes to
   Paul like item 2's jobs, but with no extension fill (`copilotFillAt` is null there) until a
   recorded one-click page lets the fill be held to one posting.
2. Every other site's job (Workday, Oracle, Workable, iCIMS, a company's own career site) goes to
   the extension Copilot: Northstar tailors the resume and prepares the answers, the job stops for
   Paul with `apply_by_hand`, the extension fills the form by label on his click (ADR-0048, with
   the page's host and a shared host's posting path as ADR-0051's `fillAt`), and he presses Submit.
   A site whose terms forbid automated use gets no fill.
3. `submitGeneric` refuses a package for any other site before the Gate is asked or anything is
   claimed, so a package approved before the freeze never goes out headless.
4. The other sites' code stays, gated by the freeze, never deleted: its tests lift the freeze
   (`liftHeadlessFreezeForTests`, which no product code may name) and keep covering it. The
   fill-only command (NS-459) keeps working on every site, since Paul runs it himself.

## Consequences

- Fewer applications go out with no tap: on the frozen sites Paul presses Submit each time.
- Workday account creation, Oracle's code sign-in and the general filler's reads before approval
  stop running for new jobs. A package already approved for such a site ends as a
  `refused_HostNotAllowed` letter; Paul applies with the extension.
- Lifting the freeze for one site needs a recorded confirmation page and a receipt check, and an
  amendment to this ADR.
