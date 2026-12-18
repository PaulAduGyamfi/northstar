# NS-525: Share a Career DNA card through the Publish Gateway

Status: parts 1 (#1318), 4a (#1322), 2a (#1339) and 2b (#1347) and 4b (#1349) merged; part 5 in review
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
4. **The API**, in two PRs. **4a** (no table): `auth: "public"` on `public-card.ts` alone,
   the `/p/:token` template, HTML and SVG answers, the read limits and the public 404, over a
   storage port, not wired into `bin.ts`. **4b** (after part 2): the port bound to storage, the
   wiring, and the session endpoints. In full: the `/p/:token` template matcher, HTML
   and SVG response kinds, the in-memory read limits, 404 everywhere, and the session endpoints in
   `career-dna-publish.ts`; the auth test pinning `"public"` and `"none"`.
5. **The web**: the share page at Account → "Career DNA card" (`/settings/card`: choices,
   publish, revoke, the out-of-date note) and the To approve card with the stored view's preview.
   Not on the Career DNA page itself, which has no share (Paul, 2026-12-02, held by a test), and no
   `share_card` switch on any page until a hosting ADR (ADR-0081 item 12).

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
- [x] With every choice off, the view holds no employer, year, points or evidence count.
- [x] Each choice adds exactly its own fields.
- [x] An unknown archetype label or dimension key refuses the view, never echoes it.
- [x] A view with any extra field fails `parseCardView`.
- [x] The hash is stable across key order and changes with any choice.
- [x] An employer name with `<`, `&`, quotes or a script tag is escaped on the page and in the image.
- [x] The headers are exactly ADR-0081 item 8's, with a CSP that allows no script.

## Acceptance criteria (part 4a)
- [x] `"public"` appears in `public-card.ts` alone and `"none"` only in sign-in, passkeys and the
  Google callbacks (`auth-modes.test.ts`); the server refuses a template, a page or a public mode
  on any other shape of endpoint.
- [x] Unknown, revoked, malformed, wrong-path and paused requests under `/p/` get one 404, the same
  body and headers; a storage failure is a public 500 with the same headers.
- [x] Every public answer carries ADR-0081 item 8's headers, sets no cookie and reads none.
- [x] The span carries the template `/p/:token`, never the token or its hash.
- [x] A page view is counted, an image request isn't; a failed count is a fixed span word.
- [x] Reads are limited to 60 a minute per token hash and 600 in all, checked before any lookup.
- [x] A fixed route always wins over a template.

Out of scope for 4a: `bin.ts` wiring, `career-dna-publish.ts`, and the `"public"` exception's
rule line. AGENTS.md is being shortened (NS-471), so that rule goes in `.claude/rules/api.md`
with the wiring in 4b, when the endpoint first serves anything.

## Part 2a: migration 0189 (no write path yet)
- `career_dna_publish_request` (append-only): one per `career_dna_publish` request, the stored
  view, choices and pinned report version; its foreign key names the request's id, candidate,
  kind and hash.
- `career_dna_link`: the frozen approved view and its token's SHA-256. A guard trigger allows only
  setting `revoked_at` and its reason once, and refuses a delete or truncate. An insert check
  requires Paul's own live approval of this request, past its undo window by the Gate's clock, not
  undone or withdrawn, with the same view, choices and report version. One live link per
  candidate, one per decision, unique token hash.
- `career_dna_link_views`: one row per link, the candidate's own, a count that only goes up.
- The `career_dna_publish` kind, the `share_card` feature key (default off) and the `publish`
  kill switch (pattern, part name, "not built yet" until 4b). No rule may approve the kind (0138's
  guard already refuses it); a push never names it (`PUSH_REQUEST_KINDS`).
- Part 2b (no migration): `career-dna-publish-write.ts` (`requestCardPublish`, `publishCard`,
  `revokeCardLink`, the view counter, the daily publish limit, events).

## Acceptance criteria (part 2a)
- [x] A link needs a live approval of exactly the stored view, past the undo window.
- [x] An undone approval, another view, a second live link or a second link per approval is
  refused.
- [x] A link can be revoked once and is then frozen; its token, view and hash never change and it
  is never deleted.
- [x] A publish request's view never changes; the view count only goes up.
- [x] `share_card` and `publish` are stored; `share_card` defaults off.

## Acceptance criteria (part 2b)
- [x] `requestApproval` refuses `career_dna_publish`; only `requestCardPublish` (through
  `requestCardApproval`, filed as `user`) files it, with its view built from storage, one request
  per click key.
- [x] The decide path refuses the kind in a batch of more than one (`NotAlone`, the API's
  `approve_alone_card`); approval pushes and claims leave it out.
- [x] `publishCard` rebuilds the view from the pinned report, stored choices and current locked
  roles, refuses a changed card, calls `verifyApproval`, keeps at most 10 a UTC day, replaces the
  live link, returns the token once and stores only its SHA-256; a replay makes no second link.
- [x] `revokeCardLink` is never refused while a link is live; turning `share_card` off revokes in
  the same transaction.
- [x] Events carry ids, the report version, the choices and the reason, never the token or hash.
- [x] Only the schema and the write path name the link tables (a boundary test).

## Acceptance criteria (part 4b)
- [x] `public-card.ts` is bound to storage by token hash only (`publicCardPorts`); serving asks the
  link's own candidate's `share_card` and `publish`.
- [x] `GET /career-dna/share` says where the card stands (live link with views and out-of-date,
  an approval ready to publish with its time, a request waiting); never a token.
- [x] `POST /career-dna/share/request`, `/publish` and `/revoke` need the session and the web's
  Origin; publish gives the token once (no-store); refusals are fixed codes.
- [x] `GET /approvals/career-dna` gives To approve exactly the stored view, parsed strictly.
- [x] The `"public"` exception's rule is in `.claude/rules/api.md`.

## Acceptance criteria (part 5)
- [x] To approve's card shows the stored view only on "Show the card"; its Approve and the `a` key
  wait for that (`mayApprove`), and "Decide several at once" and a group's "Approve all" never
  list it (`batchItems`).
- [x] `/settings/card` starts with every choice off; "Ask to share" sends one click key per press
  (reused on a retry) and shares nothing; the waiting request links to To approve.
- [x] Publish stays off until the undo time, says when it opens, and shows the link once (only a
  43-character token builds one); a replay says live or taken down, never the link.
- [x] "Take the card down" asks once more; the page keeps a take-down button when the status
  can't be read. The publish view says chat apps' previews outlive it (ADR-0081 item 8).
- [x] Next never proxies `/p/`: its proxy error would log the token (ADR-0081 item 6).

## Out of scope
Hosting (Q-10), a PNG image (needs a dependency), introductions (DNA-009).
