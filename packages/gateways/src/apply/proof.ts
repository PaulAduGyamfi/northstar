import type { CandidateId } from "@northstar/domain";
import type { Span } from "@opentelemetry/api";
import type { ApplyPorts } from "./ports.js";

// A submission's proof, kept once the job site confirmed it went out: by the deterministic path
// (submit.ts) and, since NS-401 slice 3, the general filler on Ashby (generic.ts).

export type Proof = Parameters<ApplyPorts["recordSubmitted"]>[2];

// Postgres refuses a NUL character in text and jsonb for good, so a confirmation page or a typed
// value holding one would fail the proof write on every try. U+FFFD marks where it was.
const withoutNul = (text: string): string => text.replaceAll("\u0000", "\uFFFD");

// The proof with every NUL replaced: the page's HTML and each typed value.
export function cleanedProof(proof: Proof): Proof {
  const fieldValues: Record<string, string | string[]> = {};
  for (const [name, value] of Object.entries(proof.fieldValues)) {
    fieldValues[withoutNul(name)] = Array.isArray(value)
      ? value.map(withoutNul)
      : withoutNul(value);
  }
  return { ...proof, confirmationHtml: withoutNul(proof.confirmationHtml), fieldValues };
}

// The form already went out, so a proof write that throws must not turn a real submission into
// outcome_unknown (NS-376). It keeps what it can, in this order: the proof as captured; then with
// NULs replaced; then also without the screenshot (an empty one, so the page and typed values
// still stand). The span says which was kept and the class of each error, never a value. A
// refusal (the claim is no longer in progress) is answered at once: it isn't the write failing.
// If all three throw, the last error stands and the claim ends through the stale sweep.
export async function keepProof(
  ports: ApplyPorts,
  candidateId: CandidateId,
  submissionId: string,
  proof: Proof,
  span: Span,
): ReturnType<ApplyPorts["recordSubmitted"]> {
  const cleaned = cleanedProof(proof);
  const tries: [string, Proof][] = [
    ["full", proof],
    ["cleaned", cleaned],
    ["no_screenshot", { ...cleaned, screenshotPng: new Uint8Array() }],
  ];
  const errors: string[] = [];
  let last: unknown;
  for (const [kept, attempt] of tries) {
    try {
      const recorded = await ports.recordSubmitted(candidateId, submissionId, attempt);
      span.setAttribute("northstar.apply.proof_kept", kept);
      if (errors.length > 0) span.setAttribute("northstar.apply.proof_errors", errors);
      return recorded;
    } catch (error) {
      last = error;
      errors.push(error instanceof Error ? error.constructor.name : "unknown");
    }
  }
  span.setAttribute("northstar.apply.proof_kept", "none");
  span.setAttribute("northstar.apply.proof_errors", errors);
  throw last;
}
