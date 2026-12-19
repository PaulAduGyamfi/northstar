import { buildPreviewView, type PreviewView } from "@northstar/domain";
import { z } from "zod";
import type { ProfileExtract } from "../schema.js";
import { normalize, validateProvenance } from "../validate.js";
import { buildCareerDna } from "./report.js";

// The public Career DNA preview (NS-540, ADR-0086): a stranger's resume, held only in memory,
// turned into the allow-listed preview view. Plain code, no model and no database: it takes an
// extraction already made and the text it was made from, and reads nothing of Paul's.

// ADR-0086 item 3: the text sent to the model is cut to this many UTF-8 bytes. Every token covers
// at least one byte, so this bounds the input tokens whatever the script.
export const PREVIEW_MAX_BYTES = 8_000;

// The text cut to PREVIEW_MAX_BYTES on a character boundary, never splitting a UTF-8 sequence.
export function capPreviewText(text: string): string {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= PREVIEW_MAX_BYTES) return text;
  // `fatal: false` drops a sequence cut at the end instead of throwing; trim the replacement char.
  const cut = new TextDecoder("utf-8", { fatal: false }).decode(bytes.slice(0, PREVIEW_MAX_BYTES));
  return cut.endsWith("\uFFFD") ? cut.slice(0, -1) : cut;
}

// The most atoms the preview asks for and scores (prompt v2): enough for the rubric, few enough
// that the answer fits the route's 2,000 output tokens (Paul's live run of v1, 2026-12-19).
export const PREVIEW_MAX_ATOMS = 10;

// What the preview's route returns (prompt v2): only what the rubric reads, each a verbatim
// bullet and the tools it names. Roles, dates, education and links are left out on purpose.
export const PreviewExtract = z.object({
  atoms: z
    .array(
      z.object({
        sourceQuote: z.string().min(1),
        how: z.array(z.string().min(1)),
      }),
    )
    .max(PREVIEW_MAX_ATOMS),
});
export type PreviewExtract = z.infer<typeof PreviewExtract>;

// The provenance check takes a full extraction: the preview's atoms, under no role, with nothing
// the model could word itself (its `what` is the quote, so only the quote's numbers count).
function asExtract(extract: PreviewExtract): ProfileExtract {
  return {
    roles: [],
    education: [],
    // From the route an 11th atom fails the output's parse (`.max` above) and the whole answer
    // is refused; this cut only covers a direct caller handing in more.
    atoms: extract.atoms.slice(0, PREVIEW_MAX_ATOMS).map((a) => ({
      roleKey: null,
      what: a.sourceQuote,
      how: a.how,
      impact: null,
      scope: null,
      startMonth: null,
      endMonth: null,
      sourceQuote: a.sourceQuote,
      evidenceLink: null,
    })),
    skills: [],
    certifications: [],
    links: [],
  };
}

export type PreviewResult =
  | { ok: true; view: PreviewView; atomsUsed: number; atomsDropped: number }
  // No atom survived the provenance check, or the rubric's answer isn't one the view can show.
  | { ok: false; reason: "no_evidence" | "cant_show" };

// The fewest words a quote may have to count: a single word ("the", a name) proves nothing.
export const PREVIEW_MIN_QUOTE_WORDS = 4;

// ADR-0086 item 4: an extraction is model output, so nothing in it counts on the model's word.
// - Every atom must pass `validateProvenance` (ADR-0004) against the text the model saw.
// - It is scored from its quote alone: `what` is the model's own wording, so a rubric term there
//   counts only if the quote has it too. `how` already must be in the quote.
// - Each quote counts once, however often the model repeats it, and must have 4+ words.
// Stories are Paul's approved ones only: none here.
export function previewFromExtract(preview: PreviewExtract, resumeText: string): PreviewResult {
  const extract = asExtract(preview);
  // The same cap the caller sent to the model, so provenance is checked against that text.
  const text = capPreviewText(resumeText);
  const checked = validateProvenance(extract, text);
  const failed = new Set(
    checked.ok ? [] : checked.failures.filter((f) => f.item === "atom").map((f) => f.index),
  );
  const seen = new Set<string>();
  const atoms: { id: string; what: string; how: string[]; sourceQuote: string }[] = [];
  // Atoms past the cap are never scored: they count as dropped, like any other refused one.
  let dropped = Math.max(0, preview.atoms.length - PREVIEW_MAX_ATOMS);
  extract.atoms.forEach((a, i) => {
    const key = normalize(a.sourceQuote).toLowerCase();
    const words = key.split(/\s+/).filter(Boolean).length;
    if (failed.has(i) || words < PREVIEW_MIN_QUOTE_WORDS || seen.has(key)) {
      dropped += 1;
      return;
    }
    seen.add(key);
    // Synthetic ids: nothing is stored, and the report never shows them.
    atoms.push({ id: `preview-${i}`, what: "", how: a.how, sourceQuote: a.sourceQuote });
  });
  if (atoms.length === 0) return { ok: false, reason: "no_evidence" };
  const report = buildCareerDna({ atoms, stories: [] });
  const view = buildPreviewView({
    archetypeLabel: report.archetype?.label ?? null,
    dimensions: report.dimensions.map((d) => ({ key: d.key, band: d.band })),
  });
  if (view === null) return { ok: false, reason: "cant_show" };
  return { ok: true, view, atomsUsed: atoms.length, atomsDropped: dropped };
}
