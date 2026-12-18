# ADR-0019 — The browser extension's own token, scoped to its endpoints

**Status:** Accepted (agent, under ADR-0016) · **Date:** 2026-11-25 · **Amended by:** ADR-0029
(option 2): the extension token can read one open handoff's approved package, but only with a
one-time, 2-minute grant that Paul's own session issues. A leaked token alone still reads nothing.
**Amended by:** ADR-0080 (option 1, the armed window): a click in Paul's web app arms one
application for 10 minutes, and inside that window the token reads that application's fill once.
Outside an arm, a leaked token alone still reads nothing.

## Context
NS-128 adds "Save to Northstar" (SRC-002), a Chrome MV3 extension that sends the page Paul is
reading to the API. `.claude/rules/extension.md` says the extension talks only to the Northstar
API, with its own scoped token. ADR-0018 signs Paul in with a key and keeps sessions in an
HttpOnly cookie on the web app's `northstar.localhost` name. The extension runs on a
`chrome-extension://` origin, so it can't use that cookie, and it shouldn't hold the sign-in key.

## Decision
1. **A separate extension token.** Paul generates one the same way as the sign-in key. `.env`
   holds only its SHA-256, `NORTHSTAR_EXTENSION_TOKEN_SHA256`; unset or `change-me` turns the
   extension off. Paul pastes the token into the extension's options, which keep it in
   `chrome.storage.local`.
2. **`auth: "extension"`** in `apps/api` (`server.ts`): `Authorization: Bearer <token>` is hashed
   and compared in constant time (`keyMatches`). It opens only extension endpoints. The session
   cookie isn't read for them, and the token is never checked for a session endpoint.
3. **Origin:** an extension request, of any method, must come from
   `chrome-extension://<32 letters a-p>`. This only filters: any installed extension can send such
   an Origin, so the token is the check. Wrong tokens count toward sign-in's limit (5 a minute
   across both, ADR-0018 item 2).
4. **Endpoints:** only `POST /jobs/capture` today, with a 96 KB body limit (`maxBodyBytes`).
   Everything else keeps 16 KB.
5. **The extension reaches only `http://127.0.0.1/*`.** Its options refuse any other API address,
   so the token never leaves the machine.

## Alternatives considered
- **Reuse the session cookie:** the extension's origin can't send a SameSite=Strict cookie for
  `northstar.localhost`. Loosening SameSite would weaken the web app's CSRF defence.
- **Reuse the sign-in key:** it would put Paul's master key in browser extension storage, and a
  leak would open every session endpoint, including approvals later.
- **Pin the extension id in config:** an unpacked extension's id depends on its folder path, so
  it changes between machines and checkouts. The token already authenticates.

## Consequences
- + A leaked extension token can only capture jobs: no approvals, no kill switches, no reads.
- + The extension can be turned off by leaving the hash unset.
- − Two secrets to manage instead of one. Rotating the token means a new hash in `.env` and a new
  paste in the options.
- Every new extension endpoint uses `auth: "extension"` and states its body limit.
- A page Paul captures is chosen by whoever runs that site, so the server fetches a captured link
  only when it is on a known ATS, whose hosts its owner doesn't control. `safeFetch` checks an
  address and then resolves the name again (a DNS-rebinding gap it accepts for links Paul types).
  Fetching other captured links would need the checked address pinned for the connection first.
