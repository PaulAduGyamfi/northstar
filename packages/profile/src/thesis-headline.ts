import type { ThesisProfile } from "@northstar/db";
import { INVISIBLE_IN_WORK } from "./independent-work.js";
import { type DraftedThesis, thesisProblems } from "./thesis-draft.js";

// Paul's approved positioning thesis as his LinkedIn headline (NS-231, DX-009, PRF-004). Plain
// code: the headline is the approved sentence word for word, so his resume summary and LinkedIn
// tell one story. Northstar never writes to LinkedIn (ADR-0003, GRD-003): Paul pastes it himself.

// LinkedIn's limit on a headline, in characters. A saved thesis is at most 200 today
// (THESIS_MAX_LENGTH), so this guards a later raise of that limit, not a case Paul can hit now.
// Until then a sentence of 201 to 220 characters reads `unbacked`: checkThesis refuses it first.
export const LINKEDIN_HEADLINE_MAX = 220;

export type HeadlineResult =
  | { ok: true; text: string }
  // unbacked: the current resume no longer backs it (a cited line left the import, or a number
  // or name lost its backing); hidden: a control or invisible character; too_long: over the limit.
  | { ok: false; reason: "unbacked" | "hidden" | "too_long" };

// A control character, or the invisible ones independent work refuses: either can hide a word
// from Paul while LinkedIn shows it.
const CONTROL = /\p{Cc}/u;

export function linkedinHeadline(
  thesis: DraftedThesis,
  profile: ThesisProfile,
  asOf: string,
): HeadlineResult {
  if (CONTROL.test(thesis.text) || INVISIBLE_IN_WORK.test(thesis.text)) {
    return { ok: false, reason: "hidden" };
  }
  if (thesis.text.length > LINKEDIN_HEADLINE_MAX) return { ok: false, reason: "too_long" };
  // Checked again now, against the current resume, never trusted from the day it was saved.
  if (thesisProblems(thesis, profile, asOf).length > 0) return { ok: false, reason: "unbacked" };
  return { ok: true, text: thesis.text };
}
