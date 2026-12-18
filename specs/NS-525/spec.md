# NS-525: Share a Career DNA card through the Publish Gateway

Status: in progress (part 1)
Issue: #1315 · Parent: #1257 · Requirement: DNA-007 · ADR: ADR-0081 (amends ADR-0002 items 3, 4)

## Why
DNA-007 asks for a Career DNA share card: an image and a public page, private by default, published
only with an approval, revocable, with a view count as the only analytics. ADR-0081 says how.

## Parts (PRs of about 300 lines)
1. **The card view (domain, no table).** `packages/domain/src/career-dna-card.ts`:
   - the field choices (`employers`, `role_years`, `figures`, all off by default);
   - the fixed public name tables (archetype labels, dimension names);
   - `buildCardView` from a stored report snapshot, the locked roles and the choices. An unknown
     archetype label or dimension key refuses; a field that is off never enters the view;
   - `CardView`, a strict Zod schema (any extra field refuses), and `cardViewSha256`.

   `career-dna-card-render.ts`: the public page's HTML and the SVG image, built only from a
   `CardView`, with every stored string escaped (HTML on the page, XML in the image), the fixed
   footer, and `PUBLIC_CARD_HEADERS` (no-store, no-referrer, noindex, `nosniff`, a strict CSP with
   no script).
2. **The migration and write path** (after #1289's 0186 merges; the orchestrator is told the
   number): the `share_card` feature key (default off), the `publish` kill switch, the
   `career_dna_publish` kind, the request, link and view-counter tables, item 9's guards, and
   `career-dna-publish-write.ts` (`requestCardPublish`, `publishCard`, `revokeCardLink`).
3. **The approval kind's exclusions**: batch approve, `readApprovalsToNotify`, push claims, the
   notification's Approve page, and a refusal inside a batch of more than one.
4. **The API**: `auth: "public"` on `public-card.ts` alone, the `/p/:token` template matcher, HTML
   and SVG response kinds, the in-memory read limits, 404 everywhere, and the session endpoints in
   `career-dna-publish.ts`; the auth test pinning `"public"` and `"none"`.
5. **The web**: the share panel on the Career DNA page (choices, preview, publish, revoke, the
   out-of-date note), the To approve card with the stored view's preview, and the settings switch.

## Behavior (part 1)
- **Always shown:** the archetype label (or none), each dimension's public name and band, the date
  the report was built (UTC day), and the footer: "Evidence-based: built from the work history,
  projects and stories in this person's profile, scored by a fixed rubric."
- **Off until turned on:** `employers` (each locked role's employer), `role_years` (each role's
  start and end year, or "now" for a current role), `figures` (each dimension's points and evidence
  count). Roles appear only when `employers` or `role_years` is on, in resume order, at most 12.
- **Never in the view:** titles, contact details, the name, ids, atom or story text, applications,
  or anything not listed above. The schema is strict, so another field fails parsing.
- **Rendering:** the archetype label and dimension names come only from the code tables; employer
  text is escaped (and stripped of control and bidi characters, at most 80 characters). The page
  has no script, no external resource, no link, and inline CSS only under a CSP with a hash.

## Acceptance criteria (part 1)
- [ ] With every choice off, the view holds no employer, year, points or evidence count.
- [ ] Each choice adds exactly its own fields.
- [ ] An unknown archetype label or dimension key refuses the view, never echoes it.
- [ ] A view with any extra field fails `parseCardView`.
- [ ] The hash is stable across key order and changes with any choice.
- [ ] An employer name with `<`, `&`, quotes or a script tag is escaped on the page and in the image.
- [ ] The headers are exactly ADR-0081 item 8's, with a CSP that allows no script.

## Out of scope
Hosting (Q-10), a PNG image (needs a dependency), introductions (DNA-009).
