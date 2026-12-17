# NS-491: keep worker and web browser tests off the network

Status: in progress (agent 7, autonomous lane). Parent: #794. Issue: #1239.

## Why

Since #1223 every real Chromium a `packages/gateways` test starts must name a dead loopback
proxy: without one, Linux Chromium takes `HTTPS_PROXY` from the environment, and its own
requests (which no `context.route` sees) can reach the hosts a test names. `apps/worker` and
`apps/web` launched Chromium with no proxy at all. "No test calls ... the network" (AGENTS.md).

## Behaviour

- `apps/worker` and `apps/web` run the same setup file as gateways
  (`packages/gateways/test/browser-proxy-guard.ts`, by relative path in `setupFiles`). Every
  `chromium.launch`, `launchPersistentContext` and `launchServer` whose options don't name a
  loopback proxy throws before a browser starts.
- Each app has `src/test/dead-proxy.ts` (`deadProxy()`: a loopback port bound, then closed).
  Every launch in their tests names it:
  - worker: preference-browser, resume-background-browser, answer-browser-e2e (with
    `bypass: "127.0.0.1"`, since their app is on loopback), generic-browser-e2e's
    `chrome://version` probe, and the `routedChromium` launchers in beta-e2e and
    `test/ats-pages.ts`. The general filler's own launches already go through its checking proxy.
  - web: common-answer-browser, phone-browser (3), setup-browser, story-helper.
- Deliberate positive controls are a named, documented exception: `POSITIVE_CONTROLS` in
  `packages/gateways/src/test/browser-proxy.ts` lists `webrtc-without-proxy` and
  `webtransport-without-proxy` (generic-browser-e2e). A launch marked with
  `Symbol.for("northstar.test.positiveControl")` and a listed name runs as written, the marker
  taken out; an unlisted name is refused like any other launch.
- The guard's `ignoreDefaultArgs` rule now refuses `true` or any proxy switch among the dropped
  defaults, and allows dropping another default: the general filler's test drops Playwright's own
  `--disable-features=` list to replace it with a longer one, which keeps the proxy.
- `packages/gateways/test/tsconfig.json` typechecks the guard file (`typecheck` runs it).
- A dropped `--disable-features=` default is allowed only when `args` carries a longer list
  starting with it (MediaRouter's local UDP discovery would come back otherwise).
- One test in each app shows a launch with no proxy is refused there, so a dropped setup file or a
  second copy of playwright-core fails. The WebRTC control runs with `--no-proxy-server`.
- `turbo.json`'s `@northstar/web#test` inputs name the guard files, since web doesn't depend on
  `@northstar/gateways` and its cached pass would otherwise survive a guard change.

## Acceptance criteria

- Worker, gateways and web suites pass; no assertion removed or loosened.
- With every proxy variable pointed at a local listener that logs each connection, the worker and
  gateways suites log none (`temporal.test.ts` excluded: its download of Temporal's test server is
  the one allowed host).
- New gateways tests: only a listed control is named; an unlisted one is refused; a listed one
  reaches Playwright; dropping a proxy switch is refused; dropping another default is allowed.
