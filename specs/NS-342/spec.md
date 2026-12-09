# NS-342: a real-browser test that WebTransport can't reach loopback around the checking proxy

Status: in progress
Issue: #666 (Parent: #560)
Requirements: APPLY-008
Rules that apply: ADR-0034 item 7, ADR-0042, `.claude/rules/worker.md`, `.claude/rules/gateways.md`

## Why
ADR-0042 says every connection the general filler's browser makes goes through the session's
checking proxy. The real-Chromium tests in `apps/worker/src/generic-browser-e2e.test.ts` cover
http, https, WebSockets, redirect hops and WebRTC. Nothing covers WebTransport (HTTP/3 over UDP).
Chromium is believed to refuse WebTransport whenever a proxy applies, but nothing pins that.

## Behavior
Test-only: no product code changes.

- A page in the general filler's real session runs `new WebTransport("https://127.0.0.1:<port>")`,
  plus the `[::1]` form where this machine has IPv6 loopback. No UDP datagram reaches a local
  listener on that port, and no TCP connection reaches the local services.
- Chromium's own local network access checks also stop a public page reaching loopback, so a zero
  could come from them and not from the proxy. The session is therefore launched exactly as the
  worker launches it (the same checking proxy, bypass rule and `GENERIC_BROWSER_ARGS`), with one
  addition: `--disable-features=LocalNetworkAccessChecks`. The test wraps Playwright's `chromium`
  launcher and appends only that flag, so the proxy is the only thing that can stand in the way.
- Positive control: the same probe in the same Chromium, with the same flag and no proxy
  (`--no-proxy-server`, so the machine's own proxy settings don't apply either), sees datagrams
  reach the local listener. Without it, a zero could not mean anything, as with the WebRTC control.

Found while writing the test (2026-12-09, Chromium 1243 in this container):
- With local network access checks on, a public https page's WebTransport to 127.0.0.1 fails
  before sending anything, even with no proxy.
- With only `LocalNetworkAccessChecks` disabled and no proxy, it sends QUIC datagrams to the
  local port (5 to 6 per 3 to 5 s attempt).

## Acceptance criteria
- [ ] A real-Chromium case in `generic-browser-e2e.test.ts` runs the WebTransport probe to
  `https://127.0.0.1:<udp port>/` (and `https://[::1]:<udp port>/` where IPv6 loopback exists)
  from a page in the general filler's session, with local network checks off, and shows zero
  datagrams and zero TCP connections reached this machine.
- [ ] A positive-control case runs the same probe in the same Chromium with no proxy and the same
  flag, and shows at least one datagram reached the listener.
- [ ] Both run under `it.runIf(RUNS)` like the other cases, so CI without Chromium fails instead
  of skipping.
- [ ] `pnpm --filter @northstar/worker test`, lint and typecheck pass.

## Failure modes
None at runtime: the change is a test. If a future Chromium sent WebTransport around a proxy, the
first case fails, which is the point. If a future Chromium stopped honouring the
`LocalNetworkAccessChecks` feature name, the positive control fails visibly instead of the first
case passing for the wrong reason.

## Observability
None: test only.

## Out of scope
- Any change to the launch, its args or the proxy. If Chromium ever sends WebTransport around the
  proxy, the fix (a flag, or refusing the browser at launch like WebRTC) is its own ticket.
- Disabling `LocalNetworkAccessChecks` in the product's browser. Only the test does it.

## Open questions
None.
