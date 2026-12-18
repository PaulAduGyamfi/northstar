# ADR-0081 — A Publish Gateway for the Career DNA share card

**Status:** Accepted as written (Paul, 2026-12-18: "Accept ADR-0081"; recorded by NS-517, #1304) ·
**Date:** 2026-12-18 · **Amends:** ADR-0002 (items 3 and 4)

## Context
DNA-007 (deferred, P3) asks for a Career DNA share card: an image plus a public page that the
user can send to people. The card shows the report's confidence on its face, and a footer says
the report is evidence-based and what it is built from. The requirement makes five demands:
- it is private by default;
- employer names, dates and figures are hidden unless the user turns them on;
- publishing needs an `approvalId`;
- links can be revoked, and a revoked link returns 404;
- a view count is the only analytics, and publishing and revoking carry an idempotency key and
  emit a domain event.

ADR-0002 names four Action Gateways (Apply, Mail, Calendar, GitHub). None of them publishes
anything, so the requirement says a Publish Gateway needs this amendment before any code.
Publishing differs from the other gateways in three ways:
- **Who receives it.** Anyone with the link reads the result, not one employer or one inbox.
- **When it ends.** The exposure lasts until the user revokes it.
- **Where it runs.** Its outbound act is Northstar serving a page, not a request to another
  service. So the gateway is a write path plus one public read route, not a client in
  `packages/gateways`.

The rest of the design follows from those facts.

Hosting is open (Q-10). The local beta's API and web app listen on 127.0.0.1 only (ADR-0018), so
a "public" link made there can't be reached by anyone else. The card's code would ship before
there is anywhere public to serve it.

## Decision
1. **A fifth gateway, in two named files.**
   - `packages/db/src/career-dna-publish-write.ts` is the only code that makes, changes or revokes
     a link. It is called only by the API's session endpoints (`apps/api/src/career-dna-publish.ts`)
     and, for item 7's revoke, by the feature-setting write.
   - `apps/api/src/public-card.ts` is the only code that reads a published card without a
     session.
   - Neither imports `@northstar/gateways`, so the `vault-reveal.ts` import boundary is unchanged.
   - A boundary test fails if any other file writes the link tables or reads them without a
     session. Agents never call either file.
2. **Publishing needs an explicit approval, checked by the gateway itself.**
   - `career_dna_publish` is a new approval kind, filed by the user's own click through
     `requestCardPublish` (in the write path's file), which files as `user` like
     `requestTypedAnswer`. When it files, it builds the view from storage, hashes it, and stores
     that view in `career_dna_publish_request`. That row is keyed on the request's id, kind and
     hash, like `reply_draft`, and To approve's preview reads exactly that row.
   - Its content hash covers the exact public view: the pinned report version, the field choices
     (item 4) and the view's rendered text.
   - **The hash comes from storage, never the client.** `publishCard` rebuilds the allow-listed
     view from the pinned `career_dna_report` version, the stored choices and the locked roles,
     hashes it, and calls `verifyApproval` with that hash.
   - **Timing.** The user presses Publish in a session request once the approval is past its
     2-minute undo window. The page says when the button can be pressed. Before then,
     `verifyApproval` answers `UndoWindowOpen`.
   - **No policy approves it.** It gets no `KindRule` and no built-in rule. Migration 0138's
     decision trigger already refuses a policy decision on any kind outside its list, and it must
     stay out of that list.
   - **Alone and in the app.** It is approved only on its own card in To approve, after a preview
     of exactly the stored view. `career_dna_publish` is left out of batch approve, out of
     `readApprovalsToNotify` and every push claim, and out of the notification's Approve page.
     Each exclusion names the kind, as `vault_reveal`'s do today (`approval-write.ts`,
     `push-approval-write.ts`, `push-payload.ts`), because a new kind is included by default. The
     shared decide path refuses this kind inside a batch of more than one. Tests hold each
     exclusion. This amends ADR-0002 item 4 (one-click batch approve) for this kind.
3. **Idempotent, pinned and served from storage.**
   - The publish call carries the key `career_dna:<candidate>:publish:<decision id>`, so a retry
     makes no second link. A replay answers "published" ("revoked" once the link is revoked), but
     the link can't be shown again, because only its hash is stored. The page then shows that a link is live, with Revoke and
     Publish again.
   - The link row stores the approved view and its hash. `/p/<token>` serves only that stored
     view and never re-renders from live data. A later report version, a locked-role edit or a
     resume removal changes nothing a visitor sees. The page tells the user the live card is out
     of date, and updating it means publishing again under a new approval.
   - A candidate has at most one live link. Publishing again revokes the old link in the same
     transaction and emits `career_dna.revoked` for it, with the reason `replaced` and the key
     `career_dna:<candidate>:revoke:<old link id>`.
4. **Private by default, per field.**
   - **Always shown:** the archetype label and each dimension's name, both mapped through the code
     tables (an unknown stored label is refused, never echoed). Also each dimension's confidence
     band (the snapshot's `band`), the date the report was built (which says nothing about the
     user's history), and the fixed footer.
   - **Off until the user turns them on, one switch each:**
     - `employers`: employer names from the locked roles;
     - `role_years`: the start and end years of each role, from the locked roles;
     - `figures`: each dimension's points and evidence count.
   - A field that was off when the user approved never appears later, because the choices are
     part of the stored, hashed view.
5. **Never on a public page or image**, whatever the switches say:
   - contact details or the account email;
   - resume or story text, atom quotes and LinkedIn or site lines;
   - anything about applications, jobs, companies applied to, mail, recruiter grades, interviews,
     growth tracks or settings;
   - ids, the account's identity, or the user's name.

   The view is an allow-listed type with only item 4's fields. A test fails if any other field
   reaches it. Text from storage (employer names) is HTML-escaped on the page and XML-escaped in
   the image. The archetype label and dimension names come from fixed code tables.
6. **A random, revocable token.**
   - **The link.** `/p/<token>`, and its image is `/p/<token>/card.svg`. The image is under the same
     token, never under a link id or report version.
   - **The token.** 32 random bytes, base64url. Only its SHA-256 is stored (the prefill grants and
     sessions hash theirs the same way), so a database read can't rebuild a link.
   - **What is never recorded.** No event, span or log carries the token, its hash or any prefix of
     either. The API's span records the route template `/p/:token`, and nothing logs the path.
   - **The one auth exception.** `public-card.ts` is the only endpoint with a new `auth: "public"`
     mode: no session, read-only, one stored view by token hash. It is the named exception to
     "every endpoint that reads Paul's data uses `auth: "session"`". AGENTS.md's Boundaries line
     gains the exception when the code lands.
   - **A new auth test.** It pins both lists: `"public"` on `public-card.ts` alone, and today's
     `"none"` endpoints (sign-in, passkeys and the Google callbacks) by name, so no new `"none"`
     endpoint can read the user's data either.
   - **Changes to the API's request handler** (`server.ts`), reviewed as such:
     - a path-template matcher for `/p/:token`, with the template, never the path, as the span's
       `http.route`;
     - HTML and `image/svg+xml` response kinds;
     - a way to set the headers in item 8 on the page and the image alike (SVG is active content,
       so the image gets the CSP and `nosniff` too).
   - **Who serves it.** The API serves `/p/`. No proxy in front of it may log the path.
   - **404 everywhere.** For an unknown token, a revoked link, and while the feature or its kill
     switch is off, the page and its image answer the same 404. Nothing in the body or headers
     tells these cases apart.
7. **Revoking is always allowed.**
   - Revoke is the one Publish Gateway call that carries no `approvalId`, an exception to ADR-0002
     item 3. It only reduces exposure, and DNA-007 asks for no approval there.
   - It needs the user's session. The cookie is `SameSite=Strict` and the server checks a POST's
     `Origin`, so another site can't trigger it. It is idempotent
     (`career_dna:<candidate>:revoke:<link id>`).
   - It is never refused while a live link exists: no rate limit, no feature setting or kill switch
     stops it. Turning `share_card` off also revokes the live link: the feature-setting write calls
     the write path's revoke in the same transaction, so turning it on again never brings an old
     link back.
   - The `publish` kill switch only pauses serving (404) and doesn't revoke. That asymmetry is on
     purpose: a switch is an emergency stop that must be cheap to undo.
8. **A view counter only.**
   - **Storage.** `career_dna_link_views` is a state table: one row per link, updated in place
     with no change trigger, like `worker_heartbeat`. It is not an append-only log.
   - **What counts.** Each served page adds 1. Image requests don't count. Link-preview bots also
     count, which is acceptable.
   - **No visitor data.** Nothing about the visitor is stored or logged: no IP address, user
     agent, referrer, cookie or fingerprint.
   - **Response headers.** The public responses set no cookie and send `Cache-Control: no-store`,
     `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex`, with a strict CSP and no script.
   - **What revoking can't reach.** Copies that chat apps' link previews already took live outside
     Northstar. The publish preview says so.
9. **The database guards the links.** A code boundary alone isn't enough, because revoke updates
   the row:
   - **Frozen fields.** A trigger refuses any change to a link's token hash, stored view, content
     hash or decision id, and refuses clearing its revoke time.
   - **One live link.** A partial unique index allows one live link per candidate.
   - **One link per approval.** A unique index on the decision id.
   - **Only a live approval publishes.** An insert-time check, in the style of migration 0138's
     decision trigger: the decision is a live `career_dna_publish` approval, and its request's
     hash equals the row's.
10. **Events.**
   - `career_dna.published` and `career_dna.revoked` are domain events by `user`, holding the link
     id, the report version, the field choices and, for a revoke, its reason (`by_you`,
     `replaced`, `feature_off`).
   - Each has a fixed-word feed line ("You published your Career DNA card", "You revoked your
     Career DNA card's link").
   - The counter emits no event: views aren't agent actions.
11. **Rate limits.**
    - **Publishing:** at most 10 per candidate per UTC day, refused with a fixed code over the
      limit.
    - **Reads:** at most 60 a minute per presented token and 600 a minute in all, answered with
      429 over the limit. They are counted in memory, keyed by the token's SHA-256 before any
      lookup, so a known token counts like an unknown one. The map has a size cap.
    - **The trade-off.** Anyone can use up the global cap and stop all views for a minute. That is
      acceptable for this feature.
12. **Off by default, and what is new.**
    - The `share_card` feature setting (ADR-0035) defaults **off**, unlike the AI steps (NS-398).
      A new `publish` kill switch pauses it at once.
    - Each needs a migration: the feature key, the kill switch in `kill_switch_subsystem_valid`
      (as migration 0157 added `google_writes`), the new approval kind, the request, link and
      counter tables, and item 9's guards. These go through the migrations lane one at a time.
    - In the local beta it stays off. No public origin exists until Q-10 is decided, and a hosted
      deployment needs its own ADR for the public origin before this is turned on anywhere.
    - Every table and query is scoped by `candidate_id`. The token is the only way in without a
      session, and it resolves to exactly one candidate's link.

## Open questions
- **The image format.** An SVG card is plain text from the same view and needs no dependency.
  Some link previews only show PNG, which would need a rendering dependency that Paul approves.
  This ADR chooses SVG for now.
- **Hosting.** The public origin, TLS, and rate limits that hold across processes belong to the
  Q-10 hosting ADR.

## Alternatives considered
- **A client in `packages/gateways` called by the worker after approval.** The worker can't hand
  the user a link that is stored only as a hash. Minting the token in the API's session request
  shows it once, to the person who asked.
- **Extend the Mail or GitHub gateway.** Neither fits a public, lasting exposure. Folding it in
  would blur which gateway may publish.
- **A static export the user hosts themselves.** It has no revocation and no 404 after revoke,
  and DNA-007 asks for both.
- **Approval by policy for routine republishes.** A public page is visible to anyone, and a rule
  can't see who will read it. Every publish stays the user's own click.
- **Storing the raw token for "copy link again".** A database read would then expose live links.
- **Rendering the page live from the current report.** A role edit or a resume removal would
  change public content after approval.
- **Visitor analytics (unique visitors, referrers).** DNA-007 allows a view count only, and
  storing visitor data would make Northstar a tracker of the people the user shared with.

## Consequences
- + "Nothing is published without the user's approval" is enforced by the Gate, the write path's
  own hash and `verifyApproval`, and the decision trigger, as for every other outbound action.
- + A leaked link stops working the moment the user revokes it, and a database read can't
  recreate it.
- + The card can ship as code while hosting (Q-10) is undecided, because it stays off and local.
- − Two new files to guard, a new approval kind, an auth mode, a kill switch and a feature
  setting, each with a migration.
- − The user can't copy a live link again later; they publish again, which revokes the old link.
- − In-memory rate limits reset on restart and aren't shared between processes. That is enough
  for one process now, but a hosted deployment must revisit it.
- We must keep:
  - the two-file boundary and its tests, with `auth: "public"` on one endpoint only and the
    `"none"` list pinned;
  - the link table's database guards;
  - the allow-listed stored view and its test;
  - hash-only tokens that are never logged;
  - no visitor data;
  - revoke never refused;
  - the feature off by default until a hosting ADR exists.
