import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { type GenericBrowser, launchGenericBrowser, startCheckingProxy } from "@northstar/gateways";
import { isPublicAddress } from "@northstar/sources";
import { chromium } from "playwright-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// The general filler's browser in a real Chromium (NS-316 slice 7c, ADR-0042 item 8): every
// connection goes through the session's checking proxy, so neither a direct request to this
// machine nor a career site's redirect hop to it ever reaches a local service. A local HTTP
// server stands in for those services and counts what reaches it; it must count nothing. The
// first page is answered by a browser route (never the network), the way a hostile site would
// answer: a redirect to loopback. Only `packages/sources`' real address rule decides. The proxy
// resolves no name and dials nothing here, so the test never reaches the network: Chromium's own
// background requests are refused like everything else.

// The browser: as the beta test finds it (NORTHSTAR_E2E_CHROMIUM, the pre-installed one, else the
// build CI installs). In CI a missing browser fails the test instead of skipping it.
const CHROMIUM =
  [process.env.NORTHSTAR_E2E_CHROMIUM, "/opt/pw-browsers/chromium", chromium.executablePath()].find(
    (path): path is string => path !== undefined && path !== "" && existsSync(path),
  ) ?? null;
const IN_CI = process.env.CI === "true";
const RUNS = CHROMIUM !== null || IN_CI;

let local: Server;
let localPort = 0;
let reached: string[] = [];
let session: GenericBrowser | null = null;

beforeEach(async () => {
  reached = [];
  local = createServer((req, res) => {
    reached.push(req.url ?? "");
    res.end("local service");
  });
  await new Promise<void>((resolve) => local.listen(0, "127.0.0.1", () => resolve()));
  localPort = (local.address() as AddressInfo).port;
});

afterEach(async () => {
  await session?.close();
  session = null;
  await new Promise<void>((resolve) => local.close(() => resolve()));
});

async function start(): Promise<GenericBrowser> {
  if (CHROMIUM === null) throw new Error("no Chromium for the general filler: install it first");
  session = await launchGenericBrowser(
    {
      executablePath: CHROMIUM,
      isPublicAddress,
      startProxy: () =>
        startCheckingProxy({
          isPublicAddress,
          lookup: async () => {
            throw new Error("no lookups in this test");
          },
          connect: () => {
            throw new Error("no outgoing connections in this test");
          },
        }),
    },
    chromium,
  );
  return session;
}

// Loads a URL and gives back whether the page loaded; a refused connection is a failed load.
async function load(s: GenericBrowser, url: string): Promise<boolean> {
  const page = s.page as unknown as { goto(u: string, o: object): Promise<unknown> };
  try {
    await page.goto(url, { waitUntil: "load", timeout: 15_000 });
    return true;
  } catch {
    return false;
  }
}

describe("the general filler's browser behind its checking proxy", () => {
  it.runIf(RUNS)(
    "never reaches a local service by a direct request, http or https",
    async () => {
      const s = await start();
      const loaded = [
        await load(s, `http://127.0.0.1:${localPort}/direct`),
        await load(s, `https://127.0.0.1:${localPort}/direct`),
        await load(s, `http://localhost:${localPort}/direct`),
      ];
      expect([loaded, reached]).toEqual([[false, false, false], []]);
      // Each was refused at the proxy: nothing went around it.
      const refused = s.proxy.stats().refused;
      expect((refused.not_connect ?? 0) + (refused.port ?? 0)).toBeGreaterThanOrEqual(3);
    },
    60_000,
  );

  it.runIf(RUNS)(
    "never follows a career site's redirect hop to a local service",
    async () => {
      const s = await start();
      const context = s.context as unknown as {
        route(
          url: string,
          handler: (route: {
            fulfill(o: { status: number; headers: Record<string, string> }): Promise<void>;
          }) => Promise<void>,
        ): Promise<void>;
      };
      // The site's answers, never from the network: 302 and 307 to this machine's services.
      await context.route("https://jobs.example.com/**", async (route) => {
        await route.fulfill({
          status: 302,
          headers: { location: `http://127.0.0.1:${localPort}/hop` },
        });
      });
      await context.route("https://careers.example.com/**", async (route) => {
        await route.fulfill({
          status: 307,
          headers: { location: `https://localhost:${localPort}/hop` },
        });
      });
      const loaded = [
        await load(s, "https://jobs.example.com/apply"),
        await load(s, "https://careers.example.com/apply"),
      ];
      expect([loaded, reached]).toEqual([[false, false], []]);
      expect(s.proxy.stats().opened).toBe(0);
    },
    60_000,
  );
});
