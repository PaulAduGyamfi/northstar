import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Every test file starts with the browser proxy guard (NS-491): a real Chromium launched
    // without a dead loopback proxy fails, so no test's browser reaches the network through the
    // environment's proxy. The guard lives with packages/gateways' tests, where it began.
    setupFiles: ["../../packages/gateways/test/browser-proxy-guard.ts"],
  },
});
