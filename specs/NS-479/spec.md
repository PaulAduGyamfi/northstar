# NS-479: apply with a plain email address

Status: draft
Issue: #1200 (agent-filed). Parent: #1191.
Requirements: VER-007, APPLY-001, INB-011
Rules that apply: ADR-0002, ADR-0017; `.claude/rules/db.md`, `.claude/rules/web.md`

## Why
Every application form gets Paul's address with the application's own tag (`name+ns-ab12cd@…`,
VER-007), so a company's mail can be linked back to the application. Some sites' fraud checks may
distrust plus-addresses, and some people simply want their plain address on forms.

## Behavior
1. **The setting.** Account → "Your contact details" gets a card, "Use my plain email on
   applications", off by default. Off keeps today's behaviour exactly.
2. **Storage, no migration.** The choice is a `profile.plain_email_set` event by `user` on the
   candidate (payload `{ on }`), the newest current, written only through `plain-email-write.ts`
   (`setPlainEmail`, `readPlainEmail`). The same choice again stores nothing. A malformed or other
   actor's event reads as off.
3. **Forms.** While on, the application form producers (`withTag`: Greenhouse and the general
   filler, Ashby included) put Paul's stored address in the package, with no tag. Nothing else in
   the package changes.
4. **Site accounts keep their address.** An Oracle site's sign-in and a Workday account are tied
   to the address the site's account was registered under (the tenant registry keeps a site's first
   address and stops on another), so they keep their per-site tagged address whatever the setting.
5. **The Gate.** It already accepts Paul's stored address (`sameContact`: the stored address, or it
   with this application's own tag), so a plain package files and can be approved like a tagged one.
6. **What mail linking loses**, said on the card in plain words:
   - **Tag linking.** A reply to a plain address can't be linked by its tag. It still links by a
     thread already linked to the application, and by a sender the company's own saved web address
     vouches for (`matchMail`'s thread and domain steps).
   - **Job-site mail.** A confirmation sent from a job site's shared mail (Greenhouse, Ashby) has
     no company domain to vouch for it, so it waits in the Inbox for Paul to link it, and can't move
     a status by itself.
   - **Receipt checks and suggestions.** The tag-only receipt check (`mail_receipt_check`) and the
     company web address suggestions that come from tag-linked mail don't happen for these
     applications.
7. **The API.** `GET`/`POST /settings/plain-email` (session only): `{ on }`, a failed read or write
   is `503`.

## Tests
- `setPlainEmail` stores a change once and `readPlainEmail` reads the newest; off by default.
- With the setting on, a prepared package's contact email is the plain stored address, and the
  Gate files it; off, it is tagged as before.
- An Oracle package keeps its tenant's tagged address with the setting on.
- The API answers and saves the choice, and a store failure is `503`.
- The web words pass the plain-words and readability tests.
