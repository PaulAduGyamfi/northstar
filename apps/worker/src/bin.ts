import { type CheckStage, runCheck } from "./check/run.js";
import { fillOnly } from "./fill-only.js";
import { nodePorts } from "./launch/node-ports.js";
import { launch, stopStack } from "./launch/run.js";
import { main } from "./main.js";
import { manualAlerts } from "./manual-alerts.js";
import { wakeApplication } from "./wake-application.js";

// The worker process's entry point (NS-225): the only file that reads process.env, which it
// hands to the config loaders. `pnpm --filter @northstar/worker start` loads the apps' settings
// file, like the API. `… check` (NS-295, `pnpm beta:check`) runs the read-only setup check instead
// (`--settings` and `--ready`: `pnpm start`'s two stages of it), `… launch` is `pnpm start` and
// `… stop` is `pnpm stop` (slice 2). The launcher is run without the settings file in its
// environment, and each app it starts loads its own. Since #794 its first run writes the settings
// files and reads them for the database login, holding those secrets only in its own memory.

// dist/bin.js is three folders under the repo root, where the settings files live.
const ROOT = new URL("../../../", import.meta.url);

try {
  const command = process.argv[2];
  if (command === "check") {
    process.exitCode = await runCheck(process.env, ROOT, undefined, stageOf(process.argv[3]));
  } else if (command === "launch") {
    // Exits at once when done: a wait for the app to answer may still be pending.
    process.exit(await launch(nodePorts(process.env, ROOT)));
  } else if (command === "stop") {
    process.exitCode = await stopStack(nodePorts(process.env, ROOT));
  } else if (command === "scan-alerts") {
    // Private command for the signed-in API. Send only counts and fixed states.
    if (!process.send) throw new Error("MissingScanChannel");
    const result = await manualAlerts(process.env, (counts) => {
      process.send?.({ state: "running", ...counts });
    });
    process.send(result);
  } else if (command === "fill-only") {
    // NS-459: fill each job's form and stop before the final press; prints a table, no values.
    process.exitCode = await fillOnly(process.argv.slice(3), process.env, ROOT);
  } else if (command === "wake") {
    const id = process.argv[3] ?? "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
      throw new Error("InvalidApplicationId");
    }
    process.exitCode = (await wakeApplication(id, process.env)) ? 0 : 1;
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
    console.error(`The setup check couldn't finish (${name}). Try again in a moment.`);
  } else if (process.argv[2] === "launch" || process.argv[2] === "stop") {
    // Its class only, as for the check.
    const name = error instanceof Error ? error.constructor.name : "an unknown error";
    console.error(`Northstar couldn't finish (${name}). Try again in a moment.`);
  } else if (process.argv[2] !== "scan-alerts") {
    // The scan reports failures by exit code alone. Never print a mail or database error.
    console.error(JSON.stringify({ level: "error", msg: "worker stopped", reason: message }));
  }
  process.exitCode = 1;
}

function stageOf(flag: string | undefined): CheckStage {
  if (flag === "--settings") return "settings";
  if (flag === "--ready") return "ready";
  return "full";
}
