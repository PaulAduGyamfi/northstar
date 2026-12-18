import { chromium } from "playwright-core";
import { POSITIVE_CONTROL, positiveControl, proxyProblem } from "../src/test/browser-proxy.js";

// Vitest runs this before every test file (`setupFiles`) in packages/gateways, apps/worker,
// apps/web (NS-491) and apps/extension (NS-512). It lives outside `src/` because only `src/apply/browser/launch.ts` may import
// playwright-core there (launch.test.ts's boundary test); `test/tsconfig.json` typechecks it.
// Each way of starting Chromium refuses, before anything starts, a launch whose options don't
// name a proxy on this machine (see `proxyProblem`), unless they name one of the listed positive
// controls (see `POSITIVE_CONTROLS`).

// The three ways playwright-core starts Chromium.
const METHODS = ["launch", "launchPersistentContext", "launchServer"] as const;
// Marks the object once wrapped, since vitest runs this file before every test file.
const WRAPPED = Symbol.for("northstar.test.browserProxyGuard");

type Launch = (...args: unknown[]) => Promise<unknown>;
const target = chromium as unknown as Record<string | symbol, unknown>;
if (target[WRAPPED] !== true) {
  for (const method of METHODS) {
    const original = target[method] as Launch;
    // launchPersistentContext takes the profile folder first, the options second.
    const optionsAt = method === "launchPersistentContext" ? 1 : 0;
    target[method] = async (...args: unknown[]) => {
      const options = args[optionsAt];
      if (positiveControl(options) !== null) {
        // The marker is ours, never Playwright's: the browser starts on the rest as written.
        const { [POSITIVE_CONTROL]: _, ...rest } = options as Record<symbol, unknown>;
        const next = [...args];
        next[optionsAt] = rest;
        return original.apply(chromium, next);
      }
      const problem = proxyProblem(options);
      if (problem !== null)
        throw new Error(
          `chromium.${method} in a test needs a dead loopback proxy (${problem}), so nothing reaches the network`,
        );
      return original.apply(chromium, args);
    };
  }
  target[WRAPPED] = true;
}
