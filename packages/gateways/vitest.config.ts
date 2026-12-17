import { defineConfig } from "vitest/config";

// The Apply Gateway's database tests use @northstar/db's test database: the migrated PGlite
// snapshot is built once per run by its global setup (built to dist by `turbo run test`'s
// ^build dependency).
export default defineConfig({
  test: {
    // At most half the CPUs run test files at once: each worker holds a PGlite or a browser, and a full
    // `pnpm check` on a 4-CPU, 15 GB laptop ran out of memory with one worker per CPU in every
    // package at once (NS-430). Slower, never different.
    maxWorkers: "50%",
    globalSetup: ["../db/dist/test/global-setup.js"],
    // Every test file starts with the browser proxy guard: a real Chromium launched without a dead
    // loopback proxy fails, so no test's browser can reach the network through the environment's.
    setupFiles: ["./test/browser-proxy-guard.ts"],
    // Each database test's beforeEach opens a fresh PGlite copy of that snapshot. Under CI's
    // parallel turbo load that has taken over vitest's 10 s hook default in sweep-db, submit-db
    // and others (NS-258). This only gives setup hooks more time; no test or assertion changes.
    hookTimeout: 30_000,
  },
});
