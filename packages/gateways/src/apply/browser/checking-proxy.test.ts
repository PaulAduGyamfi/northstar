import { createServer, connect as netConnect, type Server, Socket } from "node:net";
import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type CheckingProxy, connectTarget, startCheckingProxy } from "./checking-proxy.js";

// No real network: names resolve through a fake table, "public" is TEST-NET-3 (203.0.113.0/24)
// and 2001:db8::/32 by a stand-in rule, and every outgoing connection goes to a local echo server.
const isPublicAddress = (a: string): boolean =>
  a.startsWith("203.0.113.") || a.startsWith("2001:db8:");
const names: Record<string, string[]> = {
  "jobs.example.com": ["203.0.113.10"],
  "mixed.example.com": ["203.0.113.11", "10.0.0.5"],
  "inside.example.com": ["127.0.0.1"],
  "empty.example.com": [],
  "other.example.com": ["203.0.113.12"],
  "dual.example.com": ["2001:db8::1", "203.0.113.13"],
};
const lookup = async (host: string): Promise<string[]> => {
  const found = names[host];
  if (found === undefined) throw new Error("ENOTFOUND");
  return found;
};

const exporter = new InMemorySpanExporter();
beforeAll(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({ spanProcessors: [new SimpleSpanProcessor(exporter)] }),
  );
});
afterAll(() => {
  trace.disable();
});
beforeEach(() => {
  exporter.reset();
});

let echo: Server | undefined;
let echoPort = 0;
let proxy: CheckingProxy | undefined;
const dialed: string[] = [];

async function startEcho(): Promise<void> {
  const server = createServer((s) => s.pipe(s));
  echo = server;
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const a = server.address();
  echoPort = typeof a === "object" && a !== null ? a.port : 0;
}

async function start(limits = {}): Promise<CheckingProxy> {
  await startEcho();
  dialed.length = 0;
  proxy = await startCheckingProxy({
    isPublicAddress,
    lookup,
    connect: (address) => {
      dialed.push(address);
      return netConnect({ host: "127.0.0.1", port: echoPort });
    },
    limits,
  });
  return proxy;
}

afterEach(async () => {
  await proxy?.close();
  proxy = undefined;
  const server = echo;
  echo = undefined;
  if (server) await new Promise<void>((r) => server.close(() => r()));
});

// A local port with nothing listening on it, so a connection to it is refused at once.
async function deadPort(): Promise<number> {
  const closed = createServer();
  await new Promise<void>((r) => closed.listen(0, "127.0.0.1", () => r()));
  const a = closed.address();
  const port = typeof a === "object" && a !== null ? a.port : 0;
  await new Promise<void>((r) => closed.close(() => r()));
  return port;
}

// Sends `request` to the proxy and gives back the first chunk it answers, plus the socket.
async function ask(p: CheckingProxy, request: string): Promise<{ first: string; socket: Socket }> {
  const port = Number(new URL(p.url).port);
  const socket = netConnect({ host: "127.0.0.1", port });
  socket.on("error", () => {});
  socket.write(request);
  const first = await new Promise<string>((resolve) => {
    socket.once("data", (d) => resolve(d.toString("latin1")));
    socket.once("close", () => resolve(""));
  });
  return { first, socket };
}
const connectLine = (target: string): string =>
  `CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`;

describe("connectTarget", () => {
  it("reads a name, an IPv4 literal and a bracketed IPv6 literal with their port", () => {
    expect(connectTarget("Jobs.Example.com.:443")).toEqual({ host: "jobs.example.com", port: 443 });
    expect(connectTarget("203.0.113.1:443")).toEqual({ host: "203.0.113.1", port: 443 });
    expect(connectTarget("[::1]:443")).toEqual({ host: "::1", port: 443 });
  });

  it("refuses a target with no port, a bad port, a path or a user part", () => {
    for (const t of [
      "jobs.example.com",
      "jobs.example.com:0",
      "jobs.example.com:70000",
      "a/b:443",
      "u@jobs.example.com:443",
      "[abc]:443",
      "",
      undefined,
    ]) {
      expect(connectTarget(t)).toBeNull();
    }
  });
});

describe("startCheckingProxy", () => {
  it("listens on loopback only", async () => {
    const p = await start();
    expect(p.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
  });

  it("opens a tunnel to a public name through the address it checked, and carries bytes both ways", async () => {
    const p = await start();
    const { first, socket } = await ask(p, connectLine("jobs.example.com:443"));
    expect(first).toMatch(/^HTTP\/1\.1 200 /);
    socket.write("hello");
    const back = await new Promise<string>((r) => socket.once("data", (d) => r(d.toString())));
    expect(back).toBe("hello");
    expect(dialed).toEqual(["203.0.113.10"]);
    socket.destroy();
    expect(p.stats().opened).toBe(1);
  });

  it("refuses loopback, localhost and private literals without connecting", async () => {
    const p = await start();
    for (const t of [
      "127.0.0.1:443",
      "localhost:443",
      "app.localhost:443",
      "10.0.0.1:443",
      "[::1]:443",
      "169.254.169.254:443",
    ]) {
      const { first, socket } = await ask(p, connectLine(t));
      expect(first).toMatch(/^HTTP\/1\.1 403 /);
      socket.destroy();
    }
    expect(dialed).toEqual([]);
    expect(p.stats().refused.not_public).toBe(6);
  });

  it("refuses a name that resolves to a private address, even when another answer is public", async () => {
    const p = await start();
    for (const t of ["inside.example.com:443", "mixed.example.com:443"]) {
      const { first, socket } = await ask(p, connectLine(t));
      expect(first).toMatch(/^HTTP\/1\.1 403 /);
      socket.destroy();
    }
    expect(dialed).toEqual([]);
    expect(p.stats().refused).toEqual({ not_public: 2 });
  });

  it("refuses a name that doesn't resolve or resolves to nothing", async () => {
    const p = await start();
    for (const t of ["nowhere.example.com:443", "empty.example.com:443"]) {
      const { first, socket } = await ask(p, connectLine(t));
      expect(first).toMatch(/^HTTP\/1\.1 403 /);
      socket.destroy();
    }
    expect(p.stats().refused.lookup_failed).toBe(2);
  });

  it("refuses any port other than 443", async () => {
    const p = await start();
    for (const t of ["jobs.example.com:80", "jobs.example.com:8787", "203.0.113.10:5432"]) {
      const { first, socket } = await ask(p, connectLine(t));
      expect(first).toMatch(/^HTTP\/1\.1 403 /);
      socket.destroy();
    }
    expect(dialed).toEqual([]);
    expect(p.stats().refused.port).toBe(3);
  });

  it("refuses a plain proxy request and a request that isn't a CONNECT", async () => {
    const p = await start();
    for (const r of [
      "GET http://jobs.example.com/ HTTP/1.1\r\nHost: jobs.example.com\r\n\r\n",
      "GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
    ]) {
      const { first, socket } = await ask(p, r);
      expect(first).toMatch(/^HTTP\/1\.1 403 /);
      socket.destroy();
    }
    expect(dialed).toEqual([]);
    expect(p.stats().refused.not_connect).toBe(2);
  });

  it("refuses a malformed CONNECT target", async () => {
    const p = await start();
    const { first, socket } = await ask(p, connectLine("jobs.example.com"));
    expect(first).toMatch(/^HTTP\/1\.1 403 /);
    socket.destroy();
    expect(p.stats().refused.bad_target).toBe(1);
  });

  it("refuses a tunnel past the open-tunnel limit", async () => {
    const p = await start({ tunnels: 1 });
    const one = await ask(p, connectLine("jobs.example.com:443"));
    expect(one.first).toMatch(/^HTTP\/1\.1 200 /);
    const two = await ask(p, connectLine("jobs.example.com:443"));
    expect(two.first).toMatch(/^HTTP\/1\.1 403 /);
    expect(p.stats().refused.limit).toBe(1);
    one.socket.destroy();
    two.socket.destroy();
  });

  it("refuses new names past the host limit but still serves a name it already checked", async () => {
    const p = await start({ hosts: 1 });
    const one = await ask(p, connectLine("jobs.example.com:443"));
    expect(one.first).toMatch(/^HTTP\/1\.1 200 /);
    one.socket.destroy();
    const two = await ask(p, connectLine("other.example.com:443"));
    expect(two.first).toMatch(/^HTTP\/1\.1 403 /);
    two.socket.destroy();
    const again = await ask(p, connectLine("jobs.example.com:443"));
    expect(again.first).toMatch(/^HTTP\/1\.1 200 /);
    again.socket.destroy();
  });

  it("refuses a lookup that takes too long", async () => {
    await startEcho();
    proxy = await startCheckingProxy({
      isPublicAddress,
      lookup: () => new Promise(() => {}),
      connect: () => netConnect({ host: "127.0.0.1", port: echoPort }),
      limits: { lookupMs: 20 },
    });
    const { first, socket } = await ask(proxy, connectLine("jobs.example.com:443"));
    expect(first).toMatch(/^HTTP\/1\.1 403 /);
    socket.destroy();
    expect(proxy.stats().refused).toEqual({ lookup_failed: 1 });
  });

  it("answers 502 when the checked address doesn't accept the connection", async () => {
    await startEcho();
    const dead = await deadPort();
    proxy = await startCheckingProxy({
      isPublicAddress,
      lookup,
      connect: () => netConnect({ host: "127.0.0.1", port: dead }),
    });
    const { first, socket } = await ask(proxy, connectLine("jobs.example.com:443"));
    expect(first).toMatch(/^HTTP\/1\.1 502 /);
    socket.destroy();
    expect(proxy.stats().refused.connect_failed).toBe(1);
  });

  it("closes its open tunnels and stops listening on close", async () => {
    const p = await start();
    const { first, socket } = await ask(p, connectLine("jobs.example.com:443"));
    expect(first).toMatch(/^HTTP\/1\.1 200 /);
    const ended = new Promise<void>((r) => socket.once("close", () => r()));
    await p.close();
    await ended;
    const port = Number(new URL(p.url).port);
    const refused = await new Promise<boolean>((r) => {
      const s = netConnect({ host: "127.0.0.1", port });
      s.once("connect", () => {
        s.destroy();
        r(false);
      });
      s.once("error", () => r(true));
    });
    expect(refused).toBe(true);
    await p.close();
  });
  it("survives a client that resets right after a refusal and serves the next tunnel", async () => {
    const p = await start();
    const uncaught: unknown[] = [];
    const onUncaught = (e: unknown): void => {
      uncaught.push(e);
    };
    process.on("uncaughtException", onUncaught);
    try {
      for (let i = 0; i < 5; i++) {
        const { socket } = await ask(p, connectLine("jobs.example.com:80"));
        const gone = new Promise<void>((r) => socket.once("close", () => r()));
        socket.resetAndDestroy();
        await gone;
      }
      const next = await ask(p, connectLine("jobs.example.com:443"));
      expect(next.first).toMatch(/^HTTP\/1\.1 200 /);
      next.socket.destroy();
    } finally {
      process.off("uncaughtException", onUncaught);
    }
    expect(uncaught).toEqual([]);
  });

  it("frees a tunnel's slot when the tunnel closes", async () => {
    const p = await start({ tunnels: 1 });
    const one = await ask(p, connectLine("jobs.example.com:443"));
    expect(one.first).toMatch(/^HTTP\/1\.1 200 /);
    const gone = new Promise<void>((r) => one.socket.once("close", () => r()));
    one.socket.destroy();
    await gone;
    // The proxy's side closes a moment later; ask until the slot is back (each refusal is a 403).
    let answer = "";
    for (let i = 0; i < 50 && !answer.startsWith("HTTP/1.1 200"); i++) {
      const again = await ask(p, connectLine("jobs.example.com:443"));
      answer = again.first;
      again.socket.destroy();
    }
    expect(answer).toMatch(/^HTTP\/1\.1 200 /);
  });

  it("frees the slot of a client that leaves during the lookup", async () => {
    await startEcho();
    let answerLookup: (a: string[]) => void = () => {};
    let asked: () => void = () => {};
    const lookupStarted = new Promise<void>((r) => {
      asked = r;
    });
    let calls = 0;
    proxy = await startCheckingProxy({
      isPublicAddress,
      lookup: (host) => {
        calls++;
        if (calls > 1) return lookup(host);
        asked();
        return new Promise((r) => {
          answerLookup = r;
        });
      },
      connect: () => netConnect({ host: "127.0.0.1", port: echoPort }),
      limits: { tunnels: 1 },
    });
    const port = Number(new URL(proxy.url).port);
    const leaving = netConnect({ host: "127.0.0.1", port });
    leaving.on("error", () => {});
    leaving.write(connectLine("jobs.example.com:443"));
    await lookupStarted;
    const gone = new Promise<void>((r) => leaving.once("close", () => r()));
    leaving.destroy();
    await gone;
    answerLookup(["203.0.113.10"]);
    let answer = "";
    for (let i = 0; i < 50 && !answer.startsWith("HTTP/1.1 200"); i++) {
      const next = await ask(proxy, connectLine("jobs.example.com:443"));
      answer = next.first;
      next.socket.destroy();
    }
    expect(answer).toMatch(/^HTTP\/1\.1 200 /);
  });

  it("frees the slot of a tunnel refused after its lookup", async () => {
    const p = await start({ tunnels: 1 });
    const refused = await ask(p, connectLine("inside.example.com:443"));
    expect(refused.first).toMatch(/^HTTP\/1\.1 403 /);
    refused.socket.destroy();
    const next = await ask(p, connectLine("jobs.example.com:443"));
    expect(next.first).toMatch(/^HTTP\/1\.1 200 /);
    next.socket.destroy();
  });

  it("answers 502 when the connection doesn't open within the connect limit", async () => {
    proxy = await startCheckingProxy({
      isPublicAddress,
      lookup,
      // A socket that never connects: only the proxy's own limit ends it.
      connect: () => new Socket(),
      limits: { connectMs: 20 },
    });
    const { first, socket } = await ask(proxy, connectLine("jobs.example.com:443"));
    expect(first).toMatch(/^HTTP\/1\.1 502 /);
    socket.destroy();
    expect(proxy.stats().refused).toEqual({ connect_failed: 1 });
  });

  it("closes a tunnel that stays idle past the idle limit", async () => {
    const p = await start({ idleMs: 20 });
    const { first, socket } = await ask(p, connectLine("jobs.example.com:443"));
    expect(first).toMatch(/^HTTP\/1\.1 200 /);
    await new Promise<void>((r) => socket.once("close", () => r()));
    expect(socket.destroyed).toBe(true);
  });

  it("writes one apply.proxy span with counts and refusal codes, and no host or address", async () => {
    const p = await start();
    const ok = await ask(p, connectLine("jobs.example.com:443"));
    ok.socket.destroy();
    const refused = await ask(p, connectLine("jobs.example.com:80"));
    refused.socket.destroy();
    await p.close();
    const spans = exporter.getFinishedSpans().filter((s) => s.name === "apply.proxy");
    expect(spans).toHaveLength(1);
    expect(spans[0]?.attributes).toEqual({
      "northstar.proxy.opened": 1,
      "northstar.proxy.refused.port": 1,
    });
  });
  it("answers 502 and keeps serving when the address rule throws", async () => {
    await startEcho();
    proxy = await startCheckingProxy({
      isPublicAddress: (a) => {
        if (a === "203.0.113.11") throw new Error("mis-bound rule");
        return isPublicAddress(a);
      },
      lookup,
      connect: () => netConnect({ host: "127.0.0.1", port: echoPort }),
      limits: { tunnels: 1 },
    });
    const bad = await ask(proxy, connectLine("mixed.example.com:443"));
    expect(bad.first).toMatch(/^HTTP\/1\.1 502 /);
    bad.socket.destroy();
    const next = await ask(proxy, connectLine("jobs.example.com:443"));
    expect(next.first).toMatch(/^HTTP\/1\.1 200 /);
    next.socket.destroy();
  });

  it("tries the next checked address when the first one refuses the connection", async () => {
    await startEcho();
    const dead = await deadPort();
    const tried: string[] = [];
    proxy = await startCheckingProxy({
      isPublicAddress,
      lookup,
      connect: (address) => {
        tried.push(address);
        const port = address === "2001:db8::1" ? dead : echoPort;
        return netConnect({ host: "127.0.0.1", port });
      },
    });
    const { first, socket } = await ask(proxy, connectLine("dual.example.com:443"));
    expect(first).toMatch(/^HTTP\/1\.1 200 /);
    socket.destroy();
    expect(tried).toEqual(["2001:db8::1", "203.0.113.13"]);
  });
});
