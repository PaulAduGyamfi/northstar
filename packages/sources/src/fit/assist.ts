import type { LlmGateway } from "@northstar/llm";
import { assistUnmatched } from "./model-match.js";
import type { ScoreStore } from "./run.js";

// The job-match model's help in a scoring pass (NS-191, #158). Whenever a Claude key is set, every
// scoring pass (the worker's board poll, the `jobs` command, the API's captures and preference
// changes) asks the job-match route about the requirements the rules left unmatched.
// Several things limit it:
// - The `agent:job-match` switch (Paul's pause on Status), the `anthropic` breaker and the spend cap
//   (the route is `fresh` priority) hold it back.
// - The route keeps only matches whose quote checkJobMatches finds verbatim in a real atom.
// - A refused, cut-off, held-back or failed call keeps the rules score (scorePending).
// A score it helped is stored as `rules_model`, and no send rule reads one (readPackageInputs).

// Asks per scoring pass. Jobs come freshest first, so the newest get the help. A job past the cap
// keeps its rules score until its posting, Paul's preferences or his resume change. That keeps a
// re-score of every job (a preference change) from being hundreds of calls at once.
export const MAX_ASSISTS_PER_PASS = 20;

// A Claude key the gateway could use, by the setup check's own rule (`isRealKey` in the API: set,
// and no `change-me` in it). Without one the pass scores by the rules alone, instead of failing a
// call per job. Only the yes or no leaves.
export function hasClaudeKey(key: string | undefined): boolean {
  const value = key?.trim() ?? "";
  return value !== "" && !value.includes("change-me");
}

// scorePending's assist for one pass. The caller builds the gateway with its guard and spend cap.
// A held-back or failed call throws, and scorePending keeps the rules score for that job.
export function jobMatchAssist(
  gateway: LlmGateway,
  limit = MAX_ASSISTS_PER_PASS,
): NonNullable<ScoreStore["assist"]> {
  let asked = 0;
  return async (unmatched, profile) => {
    if (asked >= limit) return { kind: "skipped" };
    asked++;
    const result = await assistUnmatched({ gateway, enabled: true }, unmatched, profile);
    return result.kind === "assisted"
      ? { kind: "assisted", matches: result.matches }
      : { kind: result.kind };
  };
}

// The assist for one pass, or none. With a Claude key it is the gateway's assist. Without one it is
// undefined, so the pass uses the rules alone and its span stays as it was.
export function assistFor(
  keyed: boolean,
  gateway: () => LlmGateway,
): ScoreStore["assist"] | undefined {
  return keyed ? jobMatchAssist(gateway()) : undefined;
}
