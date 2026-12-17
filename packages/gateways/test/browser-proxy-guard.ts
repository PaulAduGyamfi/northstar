import { chromium } from "playwright-core";
import { proxyProblem } from "../src/test/browser-proxy.js";

// Vitest runs this before every test file (`setupFiles`). It lives outside `src/` because only
// `src/apply/browser/launch.ts` may import playwright-core there (launch.test.ts's boundary test).
// Each way of starting Chromium refuses, before anything starts, a launch whose options don't
// name a proxy on this machine: see `proxyProblem`.

// The three ways playwright-core starts Chromium.
const METHODS = ["launch", "launchPersistentContext", "launchServer"] as const;
// Marks the object once wrapped, since vitest runs this file before every test file.
const WRAPPED = Symbol.for("northstar.test.browserProxyGuard");

const target = chromium as unknown as Record<string | symbol, unknown>;
if (target[WRAPPED] !== true) {
  for (const method of METHODS) {
    const original = target[method] as (...args: unknown[]) => Promise<unknown>;
    // launchPersistentContext takes the profile folder first, the options second.
    const optionsAt = method === "launchPersistentContext" ? 1 : 0;
    target[method] = async (...args: unknown[]) => {
      const problem = proxyProblem(args[optionsAt]);
      if (problem !== null)
        throw new Error(
          `chromium.${method} in a test needs a dead loopback proxy (${problem}), so nothing reaches the network`,
        );
      return original.apply(chromium, args);
    };
  }
  target[WRAPPED] = true;
}
