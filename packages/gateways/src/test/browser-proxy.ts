// Every real browser a test starts must send what no route answers to a proxy on this machine
// (in practice a closed loopback port). Without one, Chromium on Linux takes HTTPS_PROXY or
// ALL_PROXY from the environment, and its own preconnects and DNS prefetch, which no
// `context.route` sees, would reach the hosts a test names. Tests never touch the network.

// The loopback hosts a test's proxy may name.
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

// Why a launch's options don't keep the browser off the network, or null when they do.
export function proxyProblem(options: unknown): string | null {
  const proxy = (options as { proxy?: { server?: unknown } } | undefined)?.proxy;
  if (proxy === undefined) return "no proxy option";
  if (typeof proxy.server !== "string") return "no proxy server";
  let host: string;
  try {
    host = new URL(proxy.server).hostname;
  } catch {
    return "a proxy server that isn't a URL";
  }
  return LOOPBACK.has(host) ? null : "a proxy server off this machine";
}
