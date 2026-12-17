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
  const ignored = launch?.ignoreDefaultArgs;
  if (ignored === true || (Array.isArray(ignored) && ignored.length > 0))
    return "default arguments left out, which may drop the proxy";
  return null;
}
