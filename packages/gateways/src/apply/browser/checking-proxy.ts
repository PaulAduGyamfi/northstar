import { lookup as dnsLookup } from "node:dns/promises";
import { createServer, type IncomingMessage } from "node:http";
import { isIP, connect as netConnect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { trace } from "@opentelemetry/api";

// The general filler's checking proxy (NS-316, ADR-0042, amending ADR-0034 item 7). Chromium sends
// every connection through it (7c launches the browser with it and with loopback no longer
// bypassed), so the check happens where the connection is made: a server's redirect hop is a new
// tunnel and is checked like any other, and a name can't resolve differently under an open tunnel.
//
// It only takes `CONNECT host:443`. For each tunnel it resolves the host once, refuses it unless
// every answer is a public address, then connects to the address it checked, never the name
// again. TLS stays end to end: it never sees inside a tunnel. Anything else is refused with 403:
// plain http and ws, another port, a malformed target, a request that isn't a CONNECT.
// It never puts a host, address or URL in a span or error: counts and fixed codes only.

export const PROXY_REFUSALS = [
  "not_connect",
  "bad_target",
  "port",
  "not_public",
  "lookup_failed",
  "limit",
  "connect_failed",
] as const;
export type ProxyRefusal = (typeof PROXY_REFUSALS)[number];

export type ProxyLimits = {
  // Tunnels open at once.
  tunnels: number;
  // Distinct hosts one session may ask for.
  hosts: number;
  lookupMs: number;
  connectMs: number;
  // A tunnel with no traffic either way for this long is closed.
  idleMs: number;
};
export const DEFAULT_PROXY_LIMITS: ProxyLimits = {
  tunnels: 64,
  hosts: 500,
  lookupMs: 10_000,
  connectMs: 10_000,
  idleMs: 60_000,
};

export type CheckingProxyOptions = {
  // Whether an address is public: `packages/sources`' `isPublicAddress`, bound by the worker (7c).
  isPublicAddress(address: string): boolean;
  // Every address a name resolves to. Defaults to the system resolver.
  lookup?(host: string): Promise<string[]>;
  // Opens the outgoing connection to a checked address. Tests point it at a local server.
  connect?(address: string, port: number): Socket;
  limits?: Partial<ProxyLimits>;
};

export type CheckingProxy = {
  // Where the browser sends its connections: `http://127.0.0.1:<port>`.
  url: string;
  stats(): { opened: number; refused: Partial<Record<ProxyRefusal, number>> };
  close(): Promise<void>;
};

const systemLookup = async (host: string): Promise<string[]> =>
  (await dnsLookup(host, { all: true, verbatim: true })).map((a) => a.address);

// `host:port` from a CONNECT line, a bracketed IPv6 literal included. Null for anything else.
export function connectTarget(target: string | undefined): { host: string; port: number } | null {
  const m = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]{1,253}):([0-9]{1,5})$/.exec(target ?? "");
  if (!m?.[1] || !m[2]) return null;
  const port = Number(m[2]);
  if (port < 1 || port > 65_535) return null;
  const host = m[1]
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  return host === "" ? null : { host, port };
}

function within<T>(ms: number, work: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

export async function startCheckingProxy(options: CheckingProxyOptions): Promise<CheckingProxy> {
  const limits = { ...DEFAULT_PROXY_LIMITS, ...options.limits };
  const lookup = options.lookup ?? systemLookup;
  const connect = options.connect ?? ((address, port) => netConnect({ host: address, port }));
  const sockets = new Set<Duplex>();
  const hosts = new Set<string>();
  const refused: Partial<Record<ProxyRefusal, number>> = {};
  let opened = 0;
  let open = 0;

  const refuse = (socket: Duplex, code: ProxyRefusal, status = 403): void => {
    refused[code] = (refused[code] ?? 0) + 1;
    const reason = status === 403 ? "Forbidden" : "Bad Gateway";
    socket.end(`HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  };

  // Where a host may be reached: every address it has, all public, or the reason it may not.
  async function addressesOf(host: string): Promise<string[] | ProxyRefusal> {
    if (host === "localhost" || host.endsWith(".localhost")) return "not_public";
    if (isIP(host) !== 0) return options.isPublicAddress(host) ? [host] : "not_public";
    if (!hosts.has(host)) {
      if (hosts.size >= limits.hosts) return "limit";
      hosts.add(host);
    }
    let answers: string[];
    try {
      answers = await within(limits.lookupMs, lookup(host));
    } catch {
      return "lookup_failed";
    }
    if (answers.length === 0) return "lookup_failed";
    return answers.every((a) => isIP(a) !== 0 && options.isPublicAddress(a))
      ? answers
      : "not_public";
  }

  const server = createServer((_req, res) => {
    // A plain proxy request (http:, ws:) or anything that isn't a CONNECT: never forwarded.
    refused.not_connect = (refused.not_connect ?? 0) + 1;
    res.writeHead(403, { connection: "close", "content-length": "0" });
    res.end();
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  server.on("connect", (req: IncomingMessage, client: Duplex, head: Buffer) => {
    // Node's http server takes its own error listener off a CONNECT socket, so one goes on first:
    // a client that resets after a refusal must never become an uncaught error in the worker.
    client.on("error", () => client.destroy());
    void (async () => {
      const target = connectTarget(req.url);
      if (target === null) return refuse(client, "bad_target");
      if (target.port !== 443) return refuse(client, "port");
      // The slot is taken before the lookup, so tunnels asked for at once can't pass the limit.
      if (open >= limits.tunnels) return refuse(client, "limit");
      open++;
      let released = false;
      const release = (): void => {
        if (!released) {
          released = true;
          open--;
        }
      };
      const addresses = await addressesOf(target.host);
      if (typeof addresses === "string") {
        release();
        return refuse(client, addresses);
      }
      if (client.destroyed) return release();
      let upstream: Socket;
      try {
        // The checked address, never the name: the name can't resolve again under this tunnel.
        upstream = connect(addresses[0] as string, 443);
      } catch {
        release();
        return refuse(client, "connect_failed", 502);
      }
      sockets.add(upstream);
      let connected = false;
      const timer = setTimeout(() => upstream.destroy(), limits.connectMs);
      upstream.once("connect", () => {
        clearTimeout(timer);
        connected = true;
        opened++;
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length > 0) upstream.write(head);
        upstream.setTimeout(limits.idleMs, () => upstream.destroy());
        upstream.pipe(client);
        client.pipe(upstream);
      });
      upstream.on("error", () => upstream.destroy());
      upstream.on("close", () => {
        clearTimeout(timer);
        sockets.delete(upstream);
        release();
        // Never connected (refused, failed or too slow): the browser gets a 502, not a hang.
        if (!connected && !client.destroyed) refuse(client, "connect_failed", 502);
        else client.destroy();
      });
      client.on("close", () => upstream.destroy());
    })();
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("the checking proxy has no port");
  }

  let closed = false;
  return {
    url: `http://127.0.0.1:${address.port}`,
    stats: () => ({ opened, refused: { ...refused } }),
    async close() {
      if (closed) return;
      closed = true;
      for (const s of sockets) s.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      // One span per session: counts and refusal codes only (ADR-0042 item 7). A connect handler
      // still resolving at this point may count one more refusal after the span is written.
      const span = trace.getTracer("@northstar/gateways").startSpan("apply.proxy");
      span.setAttribute("northstar.proxy.opened", opened);
      for (const [code, n] of Object.entries(refused)) {
        span.setAttribute(`northstar.proxy.refused.${code}`, n);
      }
      span.end();
    },
  };
}
