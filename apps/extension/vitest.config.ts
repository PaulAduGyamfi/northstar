import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Every test file starts with the browser proxy guard (NS-491): a real Chromium launched
    // without a dead loopback proxy fails, so the fill's fixtures (NS-512) never reach the network.
    setupFiles: ["../../packages/gateways/test/browser-proxy-guard.ts"],
  },
});
