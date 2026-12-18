# ADR-0048 — Pre-fill on sites Paul applies to himself, without an approved package

**Status:** Accepted (Paul, 2026-12-10: shown its two-line summary in the orchestrator's session,
he chose "Accept (Recommended)") · **Date:** 2026-12-10 · **Amends:** ADR-0029 (the grant reads an open
handoff's approved package) and ADR-0030 (the pasted code names a handoff) · **Amended by:**
ADR-0080 (option 1, the armed window): on by-hand and Copilot pages too, a click in the web app
arms the application for 10 minutes in place of the pasted code, which stays as the fallback.

## Context
Some job sites need Paul's own sign-in (Google careers needs his Google account) or refuse
automated browsers (Deloitte's apply site answers a 406). Paul chose "Prepare, you click" for them
on 2026-12-10 (#819, NS-393). Northstar never opens these sites (`byHandSite`, `packages/domain`).
It tailors the resume and stops with `apply_by_hand`, and Paul signs in, fills the form and presses
Submit himself (APPLY-006). The goal is about a minute of his time per job.

The extension's "Fill this form" (ADR-0029, ADR-0030) could save most of that minute. But its grant
reads one open handoff's approved package. A by-hand job has neither: no form was read, so there
is no package to approve, and no submission, so there is no handoff. A grant for it needs its own
rule.

## Decision
A second one-time grant, for one application that stopped with `apply_by_hand`, lets the extension
read a fixed set of Paul's stored details, never anything drafted.
- **What it gives.** Only:
  - Paul's stored contact details (`readContact`);
  - his factual settings answers (`profile_setting`), each with the canonical question's wording;
  - his banked answers (`bank_answer`), the newest per canonical question, each with its wording.
    `{company}` is filled only with a name `isSafeCompany` accepts; otherwise that answer is left
    out.

  Never an answer draft waiting in To approve, the resume or any file, a password or a value from
  another application.
- **The grant.** The application page's "Fill the form on the job site" asks
  `POST /applications/by-hand-grant` (session only) for one, only while the application's newest
  stop is `apply_by_hand` and its job has a by-hand posting (`byHandUrlOf`). It follows ADR-0029's
  grant rules: random, kept hashed in the API's memory, bound to that one application, single use,
  2 minutes, at most 20 waiting.
- **The code.** As in ADR-0030: `<applicationId>.<grant>`, copied from the page and pasted into the
  popup. It is never put in a URL, storage or a log.
- **The read.** `POST /applications/by-hand-values` (`auth: "extension"`, a small body limit)
  consumes the grant before any read. It answers the values above, or a fixed refusal code. It
  first writes one `application.by_hand_prefilled` event (by `user`, the application id and counts,
  never a value, keyed per grant), and serves nothing if that write fails.
- **The fill.** The extension fills only on the tab whose host is the application's by-hand site
  (`byHandSite` on the active tab's URL, the same site as the posting the API named), in its main
  frame. It fills a field only when the field's visible label, normalized, equals one of the
  wordings sent, or is a contact field's own label. It skips any field that is hidden, disabled,
  a file input or a button. It never clicks, never submits and never touches a sign-in, CAPTCHA or
  account step.
- **Paul always presses Submit.** Nothing goes out under his name without his own click on the
  site, so no Gate approval is asked for. The Gate still covers everything Northstar sends itself.

## Alternatives considered
- **Approve a package first (ADR-0029 as it is).** No form was read, so there is nothing to
  approve but a list of Paul's own stored values. That would add a step and protect nothing,
  since Paul submits himself.
- **No extension fill; copy by hand from the page.** This is the fallback slice 2 gives anyway,
  but it spends most of the minute Paul asked to save.
- **Let the extension guess fields from page text with a model.** No: untrusted page text never
  drives an agent (NFR-SEC-004), and code decides what is filled.

## Consequences
- The extension token gains one more read. It is still behind a grant from Paul's session: a leaked
  token alone reads nothing, as ADR-0019 and ADR-0029 keep.
- Values Paul's own browser types into the site's page can be read by that page's scripts, as when
  he types them himself. Only what he would type anyway is sent, and never a draft he hasn't
  approved.
- The label match is exact, so a site that words a question differently gets that field left
  blank for Paul. This is safer than a near match.
- Two grant kinds now exist (handoff and by-hand). They must never accept each other's codes, and
  each route has a test for that.
