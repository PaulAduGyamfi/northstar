import type { StoredFeatures } from "@northstar/db";
import { effectiveFeature } from "@northstar/domain";
import type { LlmGateway } from "@northstar/llm";
import { assistUnmatched } from "./model-match.js";
import type { ScoreStore } from "./run.js";

// The job-match model's help in a scoring pass (NS-191, #158): while Paul's `job_match_assist` is
// on, every scoring pass (the worker's board poll, the `jobs` command, the API's captures and
// preference changes) asks the job-match route about the requirements the rules left unmatched.
// The route keeps only matches whose quote checkJobMatches finds verbatim in a real atom, and a
// refused, cut-off or failed call keeps the rules score (scorePending). A score it helped is stored
// as `rules_model`, which no send rule ever reads (readPackageInputs).

const PLACEHOLDER = "change-me";

// The setting in effect: Paul's stored value wins, else JOB_MATCH_ASSIST from the settings file,
// else on (NS-398). A file value other than on or off reads as off, never as the default.
export function jobMatchAssistOn(stored: StoredFeatures, envText: string | undefined): boolean {
  return effectiveFeature("job_match_assist", stored.job_match_assist, envText).value === true;
}

// A Claude key the gateway could use: set and not the example file's placeholder. Without one the
// pass scores by the rules alone, instead of failing a call per job.
export const hasClaudeKey = (key: string | undefined): boolean => {
  const k = (key ?? "").trim();
  return k !== "" && k !== PLACEHOLDER;
};

// scorePending's assist over a gateway the caller built with its guard (the `agent:job-match`
// switch and the `anthropic` breaker) and its spend cap. A held-back or failed call throws, and
// scorePending keeps the rules score for that job.
export function jobMatchAssist(gateway: LlmGateway): NonNullable<ScoreStore["assist"]> {
  return async (unmatched, profile) => {
    const result = await assistUnmatched({ gateway, enabled: true }, unmatched, profile);
    return result.kind === "assisted"
      ? { kind: "assisted", matches: result.matches }
      : { kind: result.kind };
  };
}

// The assist for one pass, or none: on, with a key, the gateway's assist; else undefined, so the
// pass is the rules alone and its span is as it was.
export function assistFor(
  on: boolean,
  keyed: boolean,
  gateway: LlmGateway,
): ScoreStore["assist"] | undefined {
  return on && keyed ? jobMatchAssist(gateway) : undefined;
}
