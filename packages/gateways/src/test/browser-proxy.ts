// Every real browser a test starts must send what no route answers to a proxy on this machine
// (in practice a closed loopback port). Without one, Chromium on Linux takes HTTPS_PROXY or
// ALL_PROXY from the environment, and its own requests, which no `context.route` sees, would
// reach the hosts a test names. Tests never touch the network. This guards against a test
// author's slip, not a determined one: it checks the launch options, and a loopback proxy that
// forwards would still pass.

// The loopback hosts a test's proxy may name.
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
// What a bypass list may hold: only this machine, so nothing skips the proxy to reach a host.
const LOOPBACK_BYPASS = new Set(["127.0.0.1", "localhost", "[::1]", "<-loopback>"]);
// Chromium switches that replace or skip the proxy option: Playwright puts the caller's `args`
// after its own proxy flags, and Chromium takes the last copy of a flag.
const PROXY_SWITCHES = [
  "--proxy-server",
  "--no-proxy-server",
  "--proxy-bypass-list",
  "--proxy-pac-url",
  "--proxy-auto-detect",
];

// The key a deliberate positive control puts in its launch options, with one of the names below,
// to start a browser with no dead proxy (NS-491). It proves the real protection is what blocks:
// the same page with no proxy reaches a local listener. Each name is one control, talking only to
// a listener on this machine; a name not listed here is refused like any other launch.
export const POSITIVE_CONTROL = Symbol.for("northstar.test.positiveControl");
export const POSITIVE_CONTROLS: Readonly<Record<string, string>> = {
  // apps/worker/src/generic-browser-e2e.test.ts: with no WebRTC switch and no proxy
  // (`--no-proxy-server`), WebRTC sends UDP to a local STUN listener, so the general filler's
  // proxied launch is what stops it.
  "webrtc-without-proxy": "WebRTC reaches a local listener when no proxy holds it back",
  // apps/worker/src/generic-browser-e2e.test.ts: with --no-proxy-server, WebTransport sends
  // datagrams to a local listener, so the checking proxy is what stops them.
  "webtransport-without-proxy": "WebTransport reaches a local listener when no proxy holds it back",
};

// The named positive control a launch's options carry, or null when they carry none or an
// unknown name.
export function positiveControl(options: unknown): string | null {
  if (typeof options !== "object" || options === null) return null;
  const name = (options as Record<symbol, unknown>)[POSITIVE_CONTROL];
  return typeof name === "string" && Object.hasOwn(POSITIVE_CONTROLS, name) ? name : null;
}

type LaunchOptions = {
  proxy?: { server?: unknown; bypass?: unknown };
  args?: unknown;
  ignoreDefaultArgs?: unknown;
};

// Why a launch's options don't keep the browser off the network, or null when they do.
export function proxyProblem(options: unknown): string | null {
  const launch = options as LaunchOptions | undefined;
  const proxy = launch?.proxy;
  if (proxy === undefined) return "no proxy option";
  if (typeof proxy.server !== "string") return "no proxy server";
  let host: string;
  try {
    host = new URL(proxy.server).hostname;
  } catch {
    return "a proxy server that isn't a URL";
  }
  if (!LOOPBACK.has(host)) return "a proxy server off this machine";
  if (proxy.bypass !== undefined) {
    if (typeof proxy.bypass !== "string") return "a bypass list that isn't text";
    const entries = proxy.bypass.split(",").map((entry) => entry.trim());
    if (entries.some((entry) => !LOOPBACK_BYPASS.has(entry)))
      return "a bypass list naming hosts off this machine";
  }
  const args = Array.isArray(launch?.args) ? launch.args : [];
  if (args.some((arg) => typeof arg === "string" && PROXY_SWITCHES.some((s) => arg.startsWith(s))))
    return "an argument that changes the proxy";
  // Leaving out all defaults, or any proxy switch among them, may drop the proxy. Leaving out
  // Playwright's `--disable-features=` list turns features back on (MediaRouter's local UDP
  // discovery, which no proxy holds), so it may go only when `args` carries a list that starts
  // with it (the general filler's test adds one feature). Other defaults keep the proxy.
  const ignored = launch?.ignoreDefaultArgs;
  const dropsProxy = (arg: unknown) =>
    typeof arg !== "string" || PROXY_SWITCHES.some((s) => arg.startsWith(s));
  if (ignored === true || (Array.isArray(ignored) && ignored.some(dropsProxy)))
    return "default arguments left out, which may drop the proxy";
  const kept = (arg: string) =>
    args.some((a) => typeof a === "string" && a.startsWith(arg) && a.length > arg.length);
  if (
    Array.isArray(ignored) &&
    ignored.some((arg) => arg.startsWith("--disable-features=") && !kept(arg))
  )
    return "disabled features left out with no longer list in their place";
  return null;
}
