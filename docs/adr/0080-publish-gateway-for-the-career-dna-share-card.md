# ADR-0080 — A Publish Gateway for the Career DNA share card

**Status:** Proposed · **Date:** 2026-12-18 · **Amends:** ADR-0002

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
Publishing differs from the other gateways in two ways:
- **Who receives it.** Anyone with the link reads the result, not one employer or one inbox.
- **When it ends.** The exposure lasts until the user revokes it.

The rest of the design follows from those two facts.

Hosting is open (Q-10). The local beta's API and web app listen on 127.0.0.1 only (ADR-0018), so
a "public" link made there can't be reached by anyone else. The card's code would ship before
there is anywhere public to serve it.

## Decision
1. **A fifth gateway.** `packages/gateways/src/publish/` is the only code that makes, changes or
   revokes a public link. It verifies the Gate's approval and the idempotency key exactly as the
   other gateways do (ADR-0002 item 3). Agents never call it, and nothing else writes its tables.
2. **Publishing needs an explicit approval.**
   - `career_dna_publish` is a new approval kind, filed by the user's own click.
   - Its content hash covers the exact public content: the pinned report version, the field
     choices (item 4) and the rendered text of the page.
   - **No policy approves it.** It gets no `KindRule`, no built-in rule, and a database trigger
     refuses any policy decision on it, as for `vault_reveal`.
   - The user approves it on its own card in To approve, after a preview of exactly what the page
     will show. It is never in a batch and never approved from a notification.
   - The gateway calls `verifyApproval` at the moment it publishes. A changed report or changed
     choices is a changed hash, so a new approval is needed.
3. **Idempotent and pinned.**
   - The publish call carries the key `career_dna:<candidate>:publish:<decision id>`, so a retry
     makes no second link.
   - A published card shows the report version it was approved for, never a newer one. Updating
     it means publishing again, under a new approval.
   - A candidate has at most one live link. Publishing again revokes the old link in the same
     transaction.
4. **Private by default, per field.**
   - **Always shown:** the archetype label, each dimension's band and confidence, the report's
     date, and the fixed footer.
   - **Off until the user turns them on, one switch each:**
     - `employers`: employer names from the locked roles;
     - `dates`: years only, from the locked roles;
     - `figures`: each dimension's points and evidence count.
   - A field that was off when the user approved never appears later. The choices are part of the
     hashed content.
5. **Never on a public page or image**, whatever the switches say:
   - contact details or the account email;
   - resume or story text, atom quotes and LinkedIn or site lines;
   - anything about applications, jobs, companies applied to, mail, recruiter grades, interviews,
     growth tracks or settings;
   - ids, the account's identity, or the user's name.

   The renderer builds the page from an allow-listed view type with only the item 4 fields. A test
   fails if any other field reaches it.
6. **A random, revocable token.**
   - The link is `/p/<token>`. The token is 32 random bytes, base64url.
   - Only the token's SHA-256 is stored, as with the prefill grants (ADR-0029), so a database
     read can't rebuild a link.
   - The token is never in events, spans or logs.
   - Revoking needs the user's session, not an approval: it only reduces exposure. It is
     idempotent (`career_dna:<candidate>:revoke:<link id>`).
   - **404 everywhere.** After revoke, while the feature or its kill switch is off, and for an
     unknown token, `/p/<token>` and its image answer the same 404, with no body that tells the
     three apart.
7. **A view counter only.**
   - Each served page adds 1 to its link's counter.
   - Nothing about the visitor is stored or logged: no IP address, user agent, referrer, cookie or
     fingerprint.
   - The public responses set no cookie, send `Referrer-Policy: no-referrer` and
     `X-Robots-Tag: noindex`, and use a strict CSP with no script.
8. **Events.**
   - `career_dna.published` and `career_dna.revoked` are domain events by `user`, holding the
     link id, the report version and the field choices only.
   - Each has a fixed-word feed line ("You published your Career DNA card", "You revoked your
     Career DNA card's link").
   - The counter changes no event: views are not agent actions.
9. **Rate limits.**
   - **Publishing and revoking:** at most 10 each per candidate per UTC day.
   - **Reads:** at most 60 a minute per token and 600 a minute in all, counted in memory by token
     and globally, never by visitor.
   - **Over a limit:** a read answers 429; a publish or revoke is refused with a fixed code.
10. **Off by default.**
    - The `share_card` feature setting (ADR-0035) defaults **off**, unlike the AI steps (NS-398),
      and the `publish` kill switch pauses it at once.
    - In the local beta both stay off. No public origin exists until Q-10 is decided, and a hosted
      deployment needs its own ADR for the public origin before this is turned on anywhere.
    - Every table and query is scoped by `candidate_id`. The token is the only way in without a
      session, and it resolves to exactly one candidate's link.

## Alternatives considered
- **Extend the Mail or GitHub gateway.** Neither fits a public, lasting exposure. Folding it in
  would blur which gateway may publish.
- **A static export the user hosts themselves.** It has no revocation and no 404 after revoke,
  and DNA-007 asks for both.
- **Approval by policy for routine republishes.** A public page is visible to anyone, and a rule
  can't see who will read it. Every publish stays the user's own click.
- **Storing the raw token for "copy link again".** A database read would then expose live links.
  Showing the link once and asking the user to publish again to get a new one is safer.
- **Visitor analytics (unique visitors, referrers).** DNA-007 allows a view count only, and
  storing visitor data would make Northstar a tracker of people the user shared with.

## Consequences
- + "Nothing is published without the user's approval" is enforced by the Gate, a gateway and a
  trigger, as for every other outbound action.
- + A leaked link stops working the moment the user revokes it, and a database read can't
  recreate it.
- + The card can ship as code while hosting (Q-10) is undecided, because it stays off and local.
- − A fifth gateway and its tables, a new approval kind and a feature setting to maintain.
- − The user can't copy a live link again later; they publish again, which revokes the old link.
- − In-memory rate limits reset on restart and aren't shared between processes. That is enough
  for one process now, but a hosted deployment must revisit it.
- We must keep: the allow-listed public view and its test, hash-only tokens, no visitor data, and
  the feature off by default until a hosting ADR exists.
