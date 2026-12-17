import { defineConfig } from "vitest/config";

// The sweep's dead-letter test uses @northstar/db's test database: the migrated PGlite
// snapshot is built once per run by its global setup (built to dist by `turbo run test`'s
// ^build dependency).
export default defineConfig({
  test: {
    // At most half the CPUs run test files at once: each worker holds a PGlite or a browser, and a full
    // `pnpm check` on a 4-CPU, 15 GB laptop ran out of memory with one worker per CPU in every
    // package at once (NS-430). Slower, never different.
    maxWorkers: "50%",
    globalSetup: ["../../packages/db/dist/test/global-setup.js"],
    // Every test file starts with the browser proxy guard (NS-491): a real Chromium launched
    // without a dead loopback proxy fails, unless it is a named positive control.
    setupFiles: ["../../packages/gateways/test/browser-proxy-guard.ts"],
    // Each database test's beforeEach opens a PGlite from that snapshot: 3.5-10 s on a busy CI
    // runner (8.6 s on main's run for NS-229), past the default 10 s hook limit. Only the setup
    // gets longer; every assertion is unchanged.
    hookTimeout: 30_000,
  },
});
