import { runCheck } from "./check/run.js";
import { main } from "./main.js";

// The worker process's entry point (NS-225): the only file that reads process.env, which it
// hands to the config loaders. `pnpm --filter @northstar/worker start` loads the apps' settings
// file, like the API. `… check` (NS-295, `pnpm beta:check`) runs the read-only setup check instead.

// dist/bin.js is three folders under the repo root, where the settings files live.
const ROOT = new URL("../../../", import.meta.url);

try {
  if (process.argv[2] === "check") {
    process.exitCode = await runCheck(process.env, ROOT);
  } else {
    await main(process.env);
  }
} catch (error) {
  // Config errors name the setting, never its value (config.ts, packages/db's config). Only the
  // message: a stack could carry a connection string's parts.
  const message = error instanceof Error ? error.message : "unknown error";
  if (process.argv[2] === "check") {
    // The check's own failure, in one plain line: its class only, never a message that could
    // quote a setting.
    const name = error instanceof Error ? error.constructor.name : "an unknown error";
    console.error(`The setup check couldn't finish (${name}). Try again, or run: pnpm start`);
  } else {
    console.error(JSON.stringify({ level: "error", msg: "worker stopped", reason: message }));
  }
  process.exitCode = 1;
}
