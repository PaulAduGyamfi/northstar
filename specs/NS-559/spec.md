# NS-559: A profile kit to copy for each site (VIS-003)

Status: draft
Requirements: VIS-003 (docs/requirements/07-profile-optimization.md)
Parent: #1421 (NS-555) → #1327 → #1257
Rules that apply: ADR-0004 (no fabrication), ADR-0003 (Northstar never writes to a profile site),
ADR-0016, ADR-0058 (Daylight), `.claude/rules/web.md`, `.claude/rules/api.md`, NS-231 (the
headline), NS-484 (no job sources on screen)

## Why

VIS-003 asks for one **profile kit** that the candidate copies into every site, so all their
profiles tell the same story: headline variants, a short and a long bio, an avatar and a links
block. NS-555 gave the candidate a checklist of where to be. This gives them the words to put
there.

## Behavior

The kit is built in plain code from text the candidate already approved or recorded. No model is
called and nothing is stored.

- **Headline.** The approved one-line summary, word for word, only while the current resume still
  backs it. This is NS-231's `headlineOf`, unchanged. The kit also says whether it fits each site
  whose headline or bio limit is known:
  - LinkedIn: 220 characters
  - GitHub: 160
  - X: 160
  - Bluesky: 256

  A headline that is too long is never cut. The page says it doesn't fit and links to "Your
  one-line summary".
- **Short bio.** The same approved sentence.
- **Long bio.** The approved sentence, then the current role from the official work history
  (`employment_fact`): "Currently {title} at {employer}." If there is no current role, it says
  "Most recently {title} at {employer}." instead. If there is a role before that, it adds "Before
  that, {title} at {employer}." These are locked facts the candidate set, so nothing is made up.
  A title or employer with a control character, or over 120 characters, is left out.
- **Links block.** Built in the browser from the footprint rows the page already reads. One line
  per site that is set up or up to date, as "{site name}: {link}", in the checklist's order.
- **Avatar.** Northstar stores no photo, so the kit only says to use the same clear photo on every
  site.
- **Missing or stale summary.** With no saved summary, or one the resume no longer backs, the kit
  shows no headline or bios. It says why and links to "Your one-line summary".
- **API:** `GET /profile/kit`, session only and candidate-scoped. It returns
  `{ headline: { status: "ready", text, fits: [{ site, limit, fits }] } | { status: "stale" | "none" }, shortBio, longBio }`.
  The bios are null unless the headline is ready.
- **Web:** a "Your profile kit" section at the top of `/settings/footprint`. Each piece has a Copy
  button (never `.primary`), and the links block is a text block with its own Copy.
- Northstar never posts any of this anywhere. The candidate pastes it.

## Acceptance criteria

- [ ] `profileKit` returns the headline's per-site fits, the short bio and the long bio from the
      current and previous roles; no role means the summary alone (packages/profile tests).
- [ ] A stale or missing summary gives no bios; an unsafe or over-long title or employer is left
      out of the long bio (tests).
- [ ] `GET /profile/kit` refuses without a session (401), returns the kit, answers 503 on a failed
      read (api tests).
- [ ] The links block lists only set-up sites with a safe link, in order, by name (web tests).
- [ ] The page passes the plain-words, readability, no-sources, phone, nav and page-actions tests.

## Failure modes

- A failed read: the kit section shows `Unreadable`, and the checklist below still renders,
  because the two are read apart.
- Copy fails (clipboard blocked): the button says to select the text and copy it by hand.

## Observability

Reads only, so no event. The endpoint's span carries the error's class on failure, never text.

## Out of scope

- Model-drafted variants. Any drafting is NS-558's (GRD-003) route, with its eval and the
  provenance check.
- Storing or cropping a photo.
- Writing to any site.

## Decisions made without Paul

1. **No model route.** Following #1423's "plain code first", the kit reuses the approved summary
   and the official record. Variants are length checks, not rewrites.
2. **Avatar as advice only.** Northstar has no photo storage, and adding one would mean a schema
   change and a new kind of personal data.
3. **Likely over ~300 lines with tests.** One PR, so the kit never ships half-built.

## Open questions

- The per-site limits are the sites' published limits as of this writing. They live in one list.
