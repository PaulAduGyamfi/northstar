import { fileURLToPath } from "node:url";
import { createAnthropicClient, createEmbedClient, loadLlmConfig } from "@northstar/llm";
import { main } from "./cli.js";
import { registry } from "./routes.js";

// Entry point for `pnpm --filter evals eval <route>`. The only place in evals that reads
// process.env, and only --live/--record use it (for the API keys).
const exitCode = await main({
  argv: process.argv.slice(2),
  // Only the API key: the loaded .env.app (NS-235) also holds the app's database URL and other secrets this never needs.
  env: {
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY,
    // For `eval dupes --record` only (NS-284).
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  },
  registry,
  // dist/bin.js runs from evals/dist, so the eval folders are one level up.
  root: fileURLToPath(new URL("..", import.meta.url)),
  print: (line) => console.log(line),
  now: () => performance.now(),
  today: () => new Date().toISOString().slice(0, 10),
  liveClient: (env) => createAnthropicClient(loadLlmConfig(env)),
  // The product's own embeddings client, for Paul's one recording of the synthetic pair set. Like
  // the route evals, it runs with no stored switch, breaker or spend cap: this command has no
  // database, and Paul runs it on purpose. The guard allows the call; the meter keeps nothing.
  embedClient: (env) => {
    const apiKey = env.OPENAI_API_KEY?.trim();
    if (!apiKey) return null;
    return createEmbedClient({
      apiKey,
      guard: {
        isOn: async () => true,
        acquire: async () => ({ allowed: true, probe: false }),
        report: async () => {},
      },
      budget: {
        caps: { dailyUsd: null, monthlyUsd: null },
        meter: { spent: async () => ({ todayUsd: 0, monthUsd: 0 }), record: async () => {} },
      },
    });
  },
});
process.exitCode = exitCode;
