# ADR-0042 — A local checking proxy for the general filler's browser

**Status:** Proposed · **Date:** 2026-12-03 · **Amends:** ADR-0034 item 7 (its open question)

## Context
The general form filler (ADR-0034, NS-316) drives a real Chromium on a career site whose host
comes from a posting. That host is untrusted. Chromium runs on the same machine as the API
(:8787), Temporal and its UI (:7233, :8233), Postgres (:5432) and Grafana (:3000, :4317/:4318),
all on 127.0.0.1.

The slice 7b driver (`createGenericDriver`, `packages/gateways/src/apply/browser/generic-browser.ts`)
guards requests in Node through `context.route`. Its security review found two gaps it can't
close:
- **Redirect hops.** `page.route` and `context.route` never see a server's redirect hops. A page
  can load a public URL that answers 302 or 307 to `http://127.0.0.1:8787/…`, and that request
  goes out unchecked. A 307 keeps a POST body.
- **DNS rebinding.** Chromium resolves names itself, so a name checked in Node can resolve
  differently when Chromium connects.

ADR-0034 item 7 left this open: "whether to pin the browser's resolution, for example through a
resolver rule or a proxy that checks the address it connects to". Paul chose the proxy on
2026-12-03, so slice 7c (the worker binds the driver) waits for it.

## Decision
1. **A checking proxy in `packages/gateways`.** `startCheckingProxy`
   (`src/apply/browser/checking-proxy.ts`), on `node:http`, `node:net` and `node:dns`. No new
   dependency. It listens on `127.0.0.1` on a port the OS picks, one proxy per browser session,
   and it is closed with the driver.
2. **Only `CONNECT` to port 443.** For every tunnel the browser asks for, the proxy:
   - resolves the host once, every A and AAAA answer, through c-ares (`dns.Resolver` with its
     own timeout and tries), not `dns.lookup`: getaddrinfo runs on libuv's shared threadpool,
     where names that never answer could stall the worker's other work;
   - refuses the tunnel unless every answer is public, by the `isPublicAddress` rule
     `safeFetch` uses (a port bound to `packages/sources`, as the driver's `AddressChecks` are);
   - refuses `localhost`, `*.localhost` and a host that is a non-public IP literal;
   - then connects to the addresses it checked, in order, within the connect limit, never the
     name again.

   TLS stays end to end: the proxy never sees inside the tunnel. A redirect hop to another host
   is a new tunnel, so it is checked. A name can't change under a tunnel that is already open,
   so rebinding gets nothing.
3. **Everything else is refused (403):** plain `http:` proxy requests, `ws:`, any other port, a
   malformed target, and any request that isn't a proxy request. An `https:` page can't load
   `http:` subresources anyway (mixed content), and a job form posts over https
   (`checkGenericCollected` refuses any other action).
4. **Chromium uses it for everything.** It is launched with the proxy (Playwright's `proxy`
   option) and `--proxy-bypass-list=<-loopback>`. That flag removes Chromium's implicit bypass for
   loopback, so even `127.0.0.1` goes through the proxy and is refused there. Playwright's
   Chromium launcher adds that entry itself when a proxy is set, but an environment variable can
   turn that off, so the launcher names `<-loopback>` in the proxy's own bypass list too, and
   never adds an entry that sends a host around the proxy. Service workers stay blocked, as in
   `launch.ts`. WebRTC ignores the HTTP proxy, so the browser is also launched with
   `--webrtc-ip-handling-policy=disable_non_proxied_udp`, which keeps a page's ICE candidates
   from probing loopback or the private network. Slice 7c measured it: full Chromium honours that
   switch, while the `--force-` spelling first written here does nothing, and Playwright's headless
   shell ignores both. So every session also proves it before any site is opened (`webRtcHeld`):
   the page gathers candidates against a STUN server on a local UDP port, and a single packet
   closes the session with `UnsafeBrowser`. A browser that ignores the switch is never used.
5. **Limits:**
   - at most 64 open tunnels a session;
   - a 10-second limit to connect and to resolve;
   - a tunnel idle for 60 seconds is closed;
   - at most 500 distinct host names a session, the same budget the driver's guard keeps (an IP
     literal is checked as it is and needs no lookup, so it doesn't count).
6. **The driver's own guard stays** (`AddressChecks`, `GuardContext`). It is defence in depth
   and it gives clear abort codes. The proxy is what makes item 7 hold.
7. **Observability.** A `apply.proxy` span per session holds counts only: tunnels opened,
   refused, and the refusal codes (`PROXY_REFUSALS`: `not_connect`, `bad_target`, `port`,
   `not_public`, `lookup_failed`, `limit`, `connect_failed`). It never holds a host, address or
   URL.
8. **The worker binds it in 7c** with the driver. The proxy's own tests (this record's slice)
   prove it refuses a loopback target, a private target, a name that resolves to one, and a port
   other than 443. 7c adds tests through the real browser: a 302 hop to loopback and a direct
   `http://127.0.0.1:<port>` request are both refused at the proxy.
9. **A browser that won't close is killed (NS-343, amendment of 2026-12-03, agreed by the
   orchestrator).** Playwright's `launch()` gives no process handle, and its own close never kills a
   browser whose graceful close hangs, so a stuck Chromium would stay in the worker. The general
   filler's session therefore starts a Playwright browser server (`launchServer`) and connects to
   it (`connect`); only a server has Playwright's own `kill()`.
   - Closing waits at most 10 s, then kills the browser (at most 5 s more), then closes the proxy
     whatever happened. Never a shell command or a signal sent by pid.
   - Its `apply.browser_close` span holds the outcome (`closed`, `killed`, `kill_failed`) and error
     classes only.
   - The server's WebSocket listens on `127.0.0.1` alone, on a port the OS picks, at Playwright's
     own unguessable path, for that session only. The session connects once and never hands the
     endpoint out. Anything that knows the endpoint can drive the browser, so it is never logged,
     put in a span, an error or Temporal's history.
   - A page in the session can't reach it: the browser's every connection, loopback included
     (`<-loopback>`), goes through the checking proxy, which refuses `ws:`, plain `http:` and any
     port but 443. A real-Chromium test (`apps/worker/src/generic-browser-e2e.test.ts`) shows a
     page's WebSocket and request to the endpoint fail while the endpoint listens.
   - Other processes on the machine run as Paul and could already read the worker's memory, so
     the loopback listener adds no reach for them; another user on the machine would need the path.

## Alternatives considered
- **A Chromium host-resolver rule** (`--host-resolver-rules`): it pins names to addresses, but it
  needs every name known in advance. A career page loads hosts no one can list, so the rule
  would either block them or fall back to Chromium's own resolution.
- **Accept the risk:** a hostile page could reach the local API and Grafana with blind requests,
  and the local services would be one redirect away from any career site. Rejected.
- **A proxy that also terminates TLS** to inspect requests: it needs its own certificate
  authority trusted by the browser and sees Paul's values in clear. It adds nothing for this
  threat, which is about where a connection goes. Rejected.
- **A third-party proxy package:** a new dependency for some 200 lines of Node built-ins.
  Rejected.

## Consequences
- + Redirect hops and DNS rebinding over HTTP, HTTPS and WebSockets can no longer reach the
  machine's own services or the private network. WebRTC is closed by its launch flag (item 4),
  not by the proxy.
- + The check sits where the connection is made, not where Playwright happens to see it.
- − Pages that load plain `http:` or `ws:` resources through the proxy lose them. Job forms are
  https.
- − One more moving part per browser session: the proxy must start before the browser and close
  with it, and a proxy that fails to start means no submission.
- − Every tunnel costs a DNS lookup in Node as well.
- − Each session also has a loopback WebSocket listener while it runs (item 9), so the browser
  can be killed when it hangs.
- Open question: whether the deterministic driver (ADR-0028) should use the same proxy. Its
  hosts are fixed ATS domains, so its risk is lower. This record covers the general filler only.
