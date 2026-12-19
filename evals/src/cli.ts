import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  createLlmGateway,
  createRecordingClient,
  createReplayClient,
  type EmbedClient,
  type MessagesClient,
} from "@northstar/llm";
import { agreementPaths, runAgreement } from "./agreement.js";
import { Baseline, compareToBaseline } from "./baseline.js";
import { dupesPaths, runDupes } from "./dupes.js";
import { compareSources } from "./source-coverage.js";
import type { EvalReport, RegisteredEval } from "./types.js";

// Everything main() touches, injected so tests run offline against a temp folder.
export type CliDeps = {
  argv: string[];
  env: Record<string, string | undefined>;
  registry: Readonly<Record<string, RegisteredEval>>;
  // The evals/ folder: <root>/<route>/{cases.jsonl, baseline.json, fixtures/}.
  root: string;
  print: (line: string) => void;
  now: () => number;
  today: () => string;
  // Builds the real API client. Only --live and --record call it (they cost money).
  liveClient: (env: Record<string, string | undefined>) => MessagesClient;
  // Builds the real embeddings client (NS-284). Only `dupes --record` calls it; null without a key.
  embedClient?: (env: Record<string, string | undefined>) => EmbedClient | null;
};

type Mode = "replay" | "live" | "record";

// `eval <route> [--live | --record] [--update-baseline]`. Returns the process exit code.
export async function main(deps: CliDeps): Promise<number> {
  if (deps.argv[0] === "--all") return replayAll(deps);
  if (deps.argv[0] === "agreement") return agreement(deps);
  if (deps.argv[0] === "dupes") return dupes(deps);
  if (deps.argv[0] === "source-coverage")
    return compareSources(deps.root, deps.argv.slice(1), deps.print);
  return runOne(deps);
}

// `eval dupes [--record]` (NS-284): the duplicate threshold's report from the synthetic pair set.
async function dupes(deps: CliDeps): Promise<number> {
  const flags = deps.argv.slice(1);
  if (flags.length > 1 || flags.some((f) => f !== "--record")) {
    deps.print("usage: eval dupes [--record]");
    return 1;
  }
  const record = flags.includes("--record");
  const client = record ? (deps.embedClient?.(deps.env) ?? null) : null;
  return runDupes({
    root: deps.root,
    record,
    print: deps.print,
    embedClient: client ? () => client : null,
  });
}

// `eval agreement recruiter-grade [--live | --record]` (NS-238 item 4, REC-001): how often the
// recruiter grade agrees with Paul's own letters. It reads only his private labels, so it is
// never part of `--all` (CI has none).
async function agreement(deps: CliDeps): Promise<number> {
  const [, what, ...flags] = deps.argv;
  // At most one mode flag: --live and --record together would leave which one ran unclear.
  if (
    what !== "recruiter-grade" ||
    flags.length > 1 ||
    flags.some((f) => f !== "--live" && f !== "--record")
  ) {
    deps.print("usage: eval agreement recruiter-grade [--live | --record]");
    return 1;
  }
  const mode: Mode = flags.includes("--record")
    ? "record"
    : flags.includes("--live")
      ? "live"
      : "replay";
  deps.print(`recruiter grade agreement (${mode})`);
  return runAgreement(
    deps.root,
    gatewayFor(deps, mode, agreementPaths(deps.root).fixtures),
    deps.print,
  );
}

// The gateway for a mode: replay from the fixtures (free, offline), record into them, or live.
function gatewayFor(deps: CliDeps, mode: Mode, fixtures: string) {
  const client =
    mode === "replay"
      ? createReplayClient(fixtures)
      : mode === "record"
        ? createRecordingClient(deps.liveClient(deps.env), fixtures)
        : deps.liveClient(deps.env);
  return createLlmGateway({ client, now: deps.now });
}

// `eval --all`: replay every registered eval against its baseline (what CI runs, ADR-0013).
// Replay only: live runs cost money and happen one route at a time, on purpose.
async function replayAll(deps: CliDeps): Promise<number> {
  if (deps.argv.length > 1) {
    deps.print("--all only replays; run --live or --record one route at a time");
    return 1;
  }
  const names = Object.keys(deps.registry);
  const failed: string[] = [];
  for (const name of names) {
    if ((await runOne({ ...deps, argv: [name] })) !== 0) failed.push(name);
  }
  // The duplicate threshold's report (NS-284), replayed from its committed vectors. Replay only,
  // and only where the pair set is (the real evals folder; a test's temp folder may have none).
  const dupesRan = existsSync(dupesPaths(deps.root).pairs);
  if (
    dupesRan &&
    (await runDupes({ root: deps.root, record: false, print: deps.print, embedClient: null })) !== 0
  ) {
    failed.push("dupes");
  }
  deps.print(
    failed.length === 0
      ? `all ${names.length + (dupesRan ? 1 : 0)} eval(s) at or above baseline`
      : `${failed.length} of ${names.length + (dupesRan ? 1 : 0)} eval(s) below baseline: ${failed.join(", ")}`,
  );
  return failed.length === 0 ? 0 : 1;
}

async function runOne(deps: CliDeps): Promise<number> {
  const [routeName, ...flags] = deps.argv;
  if (!routeName) {
    deps.print("usage: eval <route> [--live | --record] [--update-baseline]");
    return 1;
  }
  const evalSet = deps.registry[routeName];
  if (!evalSet) {
    const known = Object.keys(deps.registry).join(", ") || "none";
    deps.print(`unknown route: ${routeName} (known: ${known})`);
    return 1;
  }

  // Replay is the default: free, offline, and what CI runs (ADR-0013).
  const mode: Mode = flags.includes("--record")
    ? "record"
    : flags.includes("--live")
      ? "live"
      : "replay";
  const updateBaseline = flags.includes("--update-baseline");
  if (updateBaseline && mode === "replay") {
    deps.print("--update-baseline needs --live or --record");
    return 1;
  }

  const dir = join(deps.root, routeName);
  const casesPath = join(dir, "cases.jsonl");
  if (!existsSync(casesPath)) {
    deps.print(`no cases: evals/${routeName}/cases.jsonl`);
    return 1;
  }
  const cases = readFileSync(casesPath, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as unknown);

  const gateway = gatewayFor(deps, mode, join(dir, "fixtures"));

  const report = await evalSet.run(gateway, cases);
  printReport(report, mode, deps.print);

  const baselinePath = join(dir, "baseline.json");
  if (updateBaseline) {
    // A baseline measures model quality. Cases lost to the API (a wrong key, an outage) or to a
    // missing fixture would lower the bar for every later run, so refuse.
    const infraFailures = report.cases.filter(
      (c) => c.outcome.startsWith("LlmTransportError") || c.outcome.startsWith("MissingFixture"),
    ).length;
    if (infraFailures > 0) {
      deps.print(
        `not updating the baseline: ${infraFailures} case(s) failed for API or fixture reasons, not model quality`,
      );
      return 1;
    }
    const baseline: Baseline = {
      passed: report.passed,
      total: report.total,
      model: report.model,
      promptVersion: report.promptVersion,
      date: deps.today(),
      // What the accepted run cost, so later runs are gated on it too (NS-362).
      inputTokens: report.inputTokens,
      outputTokens: report.outputTokens,
      costUsd: report.costUsd,
    };
    writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
    deps.print(`baseline updated: evals/${routeName}/baseline.json`);
    return 0;
  }

  if (!existsSync(baselinePath)) {
    deps.print(`no baseline: run eval ${routeName} --live --update-baseline`);
    return 1;
  }
  const baseline = Baseline.safeParse(JSON.parse(readFileSync(baselinePath, "utf8")));
  if (!baseline.success) {
    deps.print(`invalid baseline: evals/${routeName}/baseline.json`);
    return 1;
  }
  const verdict = compareToBaseline(report, baseline.data);
  deps.print(verdict.line);
  return verdict.pass ? 0 : 1;
}

function printReport(report: EvalReport, mode: Mode, print: (line: string) => void) {
  print(`${report.route} (${mode}), prompt v${report.promptVersion}, ${report.model}`);
  for (const result of report.cases) {
    print(`  ${result.passed ? "pass" : "FAIL"} ${result.id} (${result.outcome})`);
  }
  const cost = report.costUsd === null ? "unknown" : `$${report.costUsd}`;
  print(`tokens ${report.inputTokens} in / ${report.outputTokens} out, cost ${cost}`);
}
