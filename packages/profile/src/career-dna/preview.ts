import { buildPreviewView, type PreviewView } from "@northstar/domain";
import type { ProfileExtract } from "../schema.js";
import { validateProvenance } from "../validate.js";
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

export type PreviewResult =
  | { ok: true; view: PreviewView; atomsUsed: number; atomsDropped: number }
  // No atom survived the provenance check, or the rubric's answer isn't one the view can show.
  | { ok: false; reason: "no_evidence" | "cant_show" };

// ADR-0086 item 4: every atom's quote must appear word for word in the text (ADR-0004's check,
// `validateProvenance`); an atom that fails any check is dropped before the rubric runs, so the
// model can't invent the evidence behind a band. Stories are Paul's approved ones only: none here.
export function previewFromExtract(extract: ProfileExtract, text: string): PreviewResult {
  const checked = validateProvenance(extract, text);
  const failed = new Set(
    checked.ok ? [] : checked.failures.filter((f) => f.item === "atom").map((f) => f.index),
  );
  const atoms = extract.atoms
    .map((a, i) => ({ a, i }))
    .filter(({ i }) => !failed.has(i))
    // Synthetic ids: nothing is stored, and the report never shows them.
    .map(({ a, i }) => ({
      id: `preview-${i}`,
      what: a.what,
      how: a.how,
      sourceQuote: a.sourceQuote,
    }));
  if (atoms.length === 0) return { ok: false, reason: "no_evidence" };
  const report = buildCareerDna({ atoms, stories: [] });
  const view = buildPreviewView({
    archetypeLabel: report.archetype?.label ?? null,
    dimensions: report.dimensions.map((d) => ({ key: d.key, band: d.band })),
  });
  if (view === null) return { ok: false, reason: "cant_show" };
  return { ok: true, view, atomsUsed: atoms.length, atomsDropped: failed.size };
}
