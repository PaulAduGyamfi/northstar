# NS-560: sameAs JSON-LD for the personal website from saved profile links (VIS-004)

Status: built
Requirements: VIS-004 (docs/requirements/07-profile-optimization.md)
Parent: #1421 (NS-555) → #1327 → #1257
Rules that apply: ADR-0004 (no fabrication), ADR-0003 (Northstar never writes to a site),
ADR-0016, ADR-0058, `.claude/rules/web.md`, NS-484 (no job sources on screen)

## Why

VIS-004 asks for the personal website to carry `sameAs` structured data that links all of the
candidate's profiles. Search engines then treat them as one person. The footprint checklist
(NS-555) already holds the candidate's own profile links. This turns them into a snippet the
candidate pastes into their site.

## Premise check

Every link in the snippet is one the candidate saved on the checklist:
- marked set up or up to date;
- https;
- on that site's own host (`footprintLinkProblem`, checked when saved).

The name is the one in the candidate's contact details. Nothing is guessed or added. Northstar
never fetches the links or writes to the website.

## Behavior

- **Where:** a "Link your profiles together" card on `/settings/footprint`, under the profile kit.
- **The snippet** is built when the page renders on Northstar's own server, by `sameAsSnippet`
  (`apps/web/src/same-as.ts`, plain code), from the checklist rows the page already reads and the
  contact details. Only the finished snippet reaches the browser, never the email or phone. It is a
  `<script type="application/ld+json">` block holding a schema.org `Person`:
  - `url`: the candidate's own website link;
  - `name`: the first and last name, when both are saved and plain text, at most 100 characters
    each, with no control characters;
  - `sameAs`: every other set-up site's link, in the checklist's order.
- **Escaping:** the JSON has `<`, `>`, `&`, U+2028 and U+2029 escaped as `\uXXXX`. That way a
  saved link can never close the script tag on the candidate's own site.
- **Not ready:** with no website link saved, or no other profile, the card says what to add first
  instead of showing a snippet.
- **Display:** the snippet shows as text, with a Copy button (never `.primary`) and one line
  saying to paste it into the website's page, inside its `<head>`. The words stay plain.
- **Contact details:** read apart, through the existing `GET /settings/contact`. If they can't be
  read, the snippet just leaves the name out.
- No API, database or storage change.

## Acceptance criteria

- [x] `sameAsSnippet` builds a Person with `url`, `name` and `sameAs` from set-up, https rows
      only, in order. It leaves out missing sites, non-https links, the website itself and
      unknown sites (web tests).
- [x] With no website link, or no other profile, it returns a reason, not a snippet (tests).
- [x] A link holding `</script>` is escaped and can't close the tag (test).
- [x] A name with a control character or over 100 characters is left out (test).
- [x] The page passes the plain-words, readability, no-sources, phone, page-actions and nav tests.

## Failure modes

- Contact details unreadable: the snippet without a name.
- Checklist unreadable: no card. The page already shows Unreadable for the list.
- Copy refused: the button says to select and copy by hand.

## Observability

Built when the page renders, read only, so nothing new to emit.

## Out of scope

- Hosting or editing the candidate's website.
- Checking the snippet against live pages.
- Any other schema.org fields (job title, image), which would need new, verified data.

## Decisions made without Paul

1. **Built in the web app, not the API.** All the inputs are already on the page, so no new
   endpoint is needed. The card's styles go in the footprint page's CSS module.
2. **Name from contact details only.** A Person with no name is less useful, but a guessed name
   would be a fabrication. The name is left out rather than guessed.
