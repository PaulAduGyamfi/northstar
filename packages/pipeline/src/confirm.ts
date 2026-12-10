import { isDisguisedLabel } from "@northstar/domain";
import {
  type ConfirmedMatch,
  confirmCandidates,
  isNegatedQuestion,
  matchQuestion,
} from "@northstar/profile";
import type { BankEntry, FormQuestion } from "./assemble.js";

// The caller of the question-confirm step (NS-374 item 10, slice 1; ANS-002). Before a package
// is assembled, a required question code's own matcher left new (it scored low, or two catalog
// questions tied) is put to the model's pick among the catalog questions code found close. The
// pick never decides alone: assemblePackage takes it only where code left the label new and the
// pick is one confirmCandidates offers, and a model's pick always counts as `new` for the Gate,
// so Paul approves it in To approve.

// The most model calls one package may make: a form has few such questions, and a daily rerun of
// a stopped package pays for them again.
export const MAX_CONFIRMS_PER_PREPARE = 3;

// The confirm step for one label: confirmQuestion through the caller's gateway. It may throw
// (held back, transport); a throw keeps code's own match.
export type ConfirmPort = (label: string) => Promise<ConfirmedMatch>;

// Whether this question is worth a confirm call: required (an optional one stays blank either
// way), left new by code for a reason a pick could fix, never negated or disguised, and with a
// banked answer for at least one question the step would offer (else a pick still stops it).
export function worthConfirming(q: FormQuestion, bank: ReadonlyMap<string, BankEntry>): boolean {
  if (!q.required || q.choices !== null) return false;
  if (isNegatedQuestion(q.label) || isDisguisedLabel(q.label)) return false;
  const own = matchQuestion(q.label);
  if (own.status === "matched") return false;
  if (own.reason !== "below_threshold" && own.reason !== "ambiguous") return false;
  return confirmCandidates(q.label).some((c) => bank.has(c.id));
}

// The model's picks by field name, for assemblePackage's `confirmed`. Built once a run, so the
// draft and the filed package of one round see the same picks. A call that throws, or answers
// code's own match, adds nothing.
export async function confirmedFor(
  questions: readonly FormQuestion[],
  bank: ReadonlyMap<string, BankEntry>,
  confirm: ConfirmPort,
  max = MAX_CONFIRMS_PER_PREPARE,
): Promise<{ confirmed: Map<string, ConfirmedMatch>; calls: number; failed: number }> {
  const confirmed = new Map<string, ConfirmedMatch>();
  let calls = 0;
  let failed = 0;
  for (const q of questions) {
    if (calls >= max) break;
    if (!worthConfirming(q, bank)) continue;
    calls += 1;
    try {
      const result = await confirm(q.label);
      if (result.by === "model") confirmed.set(q.fieldName, result);
    } catch {
      // Held back or unanswered: the question stops the package for Paul, as before.
      failed += 1;
    }
  }
  return { confirmed, calls, failed };
}
