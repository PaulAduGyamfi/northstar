import { Resolver } from "node:dns/promises";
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

const MAX_DIALS = 4;

// c-ares, not `dns.lookup`: getaddrinfo runs on libuv's shared threadpool, where names that never
// answer would hold every thread the worker's file, crypto and database work needs. It has its own
// timeout and tries, and it never reads /etc/hosts, so a hosts-file name can't stand in for one.
function systemLookup(): (host: string) => Promise<string[]> {
  const resolver = new Resolver({ timeout: 3_000, tries: 2 });
  return async (host) => {
    const [v4, v6] = await Promise.allSettled([resolver.resolve4(host), resolver.resolve6(host)]);
    if (v4.status === "rejected" && v6.status === "rejected") throw new Error("no answer");
    return [
      ...(v4.status === "fulfilled" ? v4.value : []),
      ...(v6.status === "fulfilled" ? v6.value : []),
    ];
  };
}

// `host:port` from a CONNECT line, a bracketed IPv6 literal included. Null for anything else.
export function connectTarget(target: string | undefined): { host: string; port: number } | null {
  const m = /^(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]{1,253}):([0-9]{1,5})$/.exec(target ?? "");
  if (!m?.[1] || !m[2]) return null;
  const port = Number(m[2]);
  if (port < 1 || port > 65_535) return null;
  const bracketed = m[1].startsWith("[");
  const host = m[1]
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.$/, "");
  // Brackets hold an IPv6 literal and nothing else.
  if (bracketed && isIP(host) !== 6) return null;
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
  const lookup = options.lookup ?? systemLookup();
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

  // Dials the checked addresses in order, each a fresh try, all within one connect limit; never
  // the name. Once one connects, the tunnel carries bytes both ways until either side closes or it
  // idles past the limit.
  function tunnel(client: Duplex, head: Buffer, addresses: string[], release: () => void): void {
    const deadline = Date.now() + limits.connectMs;
    let connected = false;
    const dial = (i: number): void => {
      const address = addresses[i];
      const left = deadline - Date.now();
      if (address === undefined || left <= 0 || client.destroyed) {
        release();
        if (!client.destroyed) refuse(client, "connect_failed", 502);
        return;
      }
      let upstream: Socket;
      try {
        upstream = connect(address, 443);
      } catch {
        // A later dial runs from a close event, so a throw here must end the tunnel itself.
        release();
        if (!client.destroyed) refuse(client, "connect_failed", 502);
        return;
      }
      sockets.add(upstream);
      const timer = setTimeout(() => upstream.destroy(), left);
      // The browser gave up: stop dialing now, not at the connect limit.
      client.once("close", () => upstream.destroy());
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
      upstream.once("close", () => {
        clearTimeout(timer);
        sockets.delete(upstream);
        if (connected) {
          release();
          client.destroy();
        } else {
          dial(i + 1);
        }
      });
    };
    dial(0);
  }

  const server = createServer((_req, res) => {
    // A plain proxy request (http:, ws:) or anything that isn't a CONNECT: never forwarded.
    refused.not_connect = (refused.not_connect ?? 0) + 1;
    res.writeHead(403, { connection: "close", "content-length": "0" });
    res.end();
  });
  server.on("clientError", (_error, socket) => socket.destroy());
  // A CONNECT line must arrive within the resolve limit, and connections stay bounded even from a
  // local process that isn't the browser.
  server.headersTimeout = limits.lookupMs;
  server.requestTimeout = limits.lookupMs;
  server.maxConnections = limits.tunnels * 2;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });

  server.on("connect", (req: IncomingMessage, client: Duplex, head: Buffer) => {
    // Node's http server takes its own error listener off a CONNECT socket, so one goes on first:
    // a client that resets after a refusal must never become an uncaught error in the worker.
    client.on("error", () => client.destroy());
    let released = true;
    const release = (): void => {
      if (!released) {
        released = true;
        open--;
      }
    };
    void (async () => {
      const target = connectTarget(req.url);
      if (target === null) return refuse(client, "bad_target");
      if (target.port !== 443) return refuse(client, "port");
      // The slot is taken before the lookup, so tunnels asked for at once can't pass the limit.
      if (open >= limits.tunnels) return refuse(client, "limit");
      open++;
      released = false;
      const addresses = await addressesOf(target.host);
      if (typeof addresses === "string") {
        release();
        return refuse(client, addresses);
      }
      if (client.destroyed) return release();
      // At most 4 addresses are tried, so a nameserver with many answers can't fan one tunnel out.
      tunnel(client, head, addresses.slice(0, MAX_DIALS), release);
    })().catch(() => {
      // A port that throws (a mis-bound address rule, a connect that throws) is a 502 for this
      // tunnel, never an unhandled rejection in the worker.
      release();
      if (!client.destroyed && !client.writableEnded) refuse(client, "connect_failed", 502);
      else client.destroy();
    });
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
