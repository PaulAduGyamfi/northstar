---
paths:
  - "apps/api/**"
---

# The API's public route (NS-525, ADR-0081)

Every endpoint that acts for Paul or reads his data uses `auth: "session"` (AGENTS.md), with one
named exception: `auth: "public"`, on `public-card.ts` alone (`GET /p/:token` and
`GET /p/:token/card.svg`), pinned by `auth-modes.test.ts` with the `"none"` list (sign-in,
passkeys, the Google callback). Never add another public or open endpoint without amending
ADR-0081 and that test.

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
