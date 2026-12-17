# History: apps/api

Moved word for word from AGENTS.md by NS-471. This is what each ticket built, in the
order it was written. The rules agents follow are in AGENTS.md; where this file and
AGENTS.md disagree, AGENTS.md and the code win.

- `apps/api/` (NS-156): the BFF the web app and the extension talk to. Plain `node:http` on
  127.0.0.1, one endpoint pattern (`endpoint()`: Zod input, Zod-checked output, `auth: "session"`
  answers 401 first) and an `api.request` span per request. Paul's sign-in (ADR-0018): a random key
  whose SHA-256 is `NORTHSTAR_SIGNIN_KEY_SHA256`, in-memory sessions in an HttpOnly,
  SameSite=Strict cookie on the web app's own `northstar.localhost` name, 5 wrong keys a minute
  then 429, and `Host`, `x-forwarded-host`, `Origin` and content-type checks.
  Every endpoint that acts for Paul uses `auth: "session"`.
  Since NS-178 also passkeys (ADR-0022, Accepted; `passkeys.ts`, the only importer of
  `@simplewebauthn/server`): `POST /auth/passkey/register/options|verify` (session plus the
  sign-in key again, so the key bootstraps every passkey and stays as recovery) and `/auth/passkey/sign-in/options|verify`
  (no session; opens the same session, failures count toward the same throttle). Scoped to the
  web origin's host name, user verification required, challenges single use for 5 minutes.
  Credentials are in `packages/db` (`passkey-schema.ts`, `passkey-write.ts`: `savePasskey`,
  `listPasskeys`, `readPasskey`, `recordPasskeyUse`; append-only, the sign count only moves
  forward or stays at 0). In the web app (slice 2), "Sign in with a passkey" on the sign-in page
  and "Add a passkey" in the signed-in header menu (`src/account-menu.tsx`) appear only
  where the browser has WebAuthn. `src/passkey.ts` converts values for `navigator.credentials`.
