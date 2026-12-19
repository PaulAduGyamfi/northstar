---
paths:
  - "apps/api/**"
---

# The API's public route (NS-525, ADR-0081)

Every endpoint that acts for Paul or reads his data uses `auth: "session"` (AGENTS.md), with one
named exception: `auth: "public"`, on `public-card.ts` alone (`GET /p/:token` and
`GET /p/:token/card.svg`), pinned by `auth-modes.test.ts` with the `"none"` list (sign-in,
passkeys, the Google callback). The one other is `public-dna.ts`'s `POST /try/career-dna`
(NS-540, ADR-0086 item 2), which bin.ts registers only while `PUBLIC_CAREER_DNA` is on (and
the API won't start so without a `career-dna-preview` cap); the kill switch answers the same 404.
Its ports (`public-dna-ports.ts`, a test pins their imports) use the parse process and the
preview's own gateway (`previewGateway`: breaker `anthropic-preview`, the route cap alone). Never add another
public or open endpoint without amending ADR-0081 (or ADR-0086) and that test.

- The public POST is allowed by its fixed path (`PUBLIC_POSTS` in server.ts) and must have
  `admit`, which runs on the socket's peer address before a byte of the body is read; over a
  limit it answers 429 and closes the connection. It reads no cookie, skips the Origin check (no
  abuse control) and answers JSON with `PUBLIC_CARD_HEADERS` on every status. Refusals are fixed
  codes (`bad_file`, `no_consent`, `unreadable`, `too_long`, `busy`, `paused`, `not_found`) that name nothing
  from the file. Its span holds the route template, an outcome code, the page count and the cost
  (ADR-0086 item 7): never the file's name, text, the address or a hash of them. Its ports read nothing of Paul's.

- The server allows a route template only on a public GET page, a public endpoint only as one,
  and a page only on a public endpoint (`checkPublic`); a fixed route always wins.
- A public answer reads no cookie and sets none, carries `PUBLIC_CARD_HEADERS` on every status,
  and every refusal under `/p/` (unknown, malformed, revoked, off, paused, wrong path) is the same
  404; a storage failure is the same public 500. The span records the template, never the path,
  the token or its hash.
- `public-card.ts` reads only by the token's SHA-256 (`publicCardPorts`: `cardServing`,
  `readLiveCardView`, `countCardView`), parses the stored view strictly again, counts a page view
  and never an image, and limits reads per hash and in all before any lookup.
- The session endpoints (`career-dna-publish.ts`, bound by `cardPublishPorts`) file, publish and
  revoke only through packages/db's `career-dna-publish-write.ts`. Publish returns the token
  once, never cached or logged; revoke is never refused. The Queue refuses a card in any batch
  (`cardRequests`, `approve_alone_card`).
