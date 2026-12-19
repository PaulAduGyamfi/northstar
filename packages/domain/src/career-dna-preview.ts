import { z } from "zod";
import { CARD_ARCHETYPE_LABELS, CARD_BANDS, CARD_DIMENSION_NAMES } from "./career-dna-card.js";

// The public Career DNA preview's view (NS-540, ADR-0086 item 7): what a stranger sees after
// uploading a resume. Like the share card's view (ADR-0081 items 4 and 5) it holds only fixed
// names and words: the archetype label and each dimension's band. No points, roles, quotes or text
// from the model. Strict, so any other field fails to parse.

// Its own footer: the share card's says "this person's profile", which a preview doesn't have.
export const PREVIEW_FOOTER = "Built from one resume, scored by a fixed rubric. Nothing was saved.";

export const PreviewView = z
  .object({
    archetype: z
      .string()
      .refine((l) => CARD_ARCHETYPE_LABELS.has(l))
      .nullable(),
    dimensions: z
      .array(
        z
          .object({
            name: z.enum(Object.values(CARD_DIMENSION_NAMES) as [string, ...string[]]),
            band: z.enum(CARD_BANDS),
          })
          .strict(),
      )
      .min(1)
      .max(20),
    footer: z.literal(PREVIEW_FOOTER),
  })
  .strict();
export type PreviewView = z.infer<typeof PreviewView>;

// What the preview is built from: the rubric's answer for an extraction held in memory.
export type PreviewSource = {
  archetypeLabel: string | null;
  dimensions: readonly { key: string; band: string }[];
};

// The view, or null when a key or label isn't one the public names know (never shown raw).
export function buildPreviewView(source: PreviewSource): PreviewView | null {
  // Own keys only, as buildCardView reads them: never a name off the prototype chain.
  if (!source.dimensions.every((d) => Object.hasOwn(CARD_DIMENSION_NAMES, d.key))) return null;
  const parsed = PreviewView.safeParse({
    archetype: source.archetypeLabel,
    dimensions: source.dimensions.map((d) => ({ name: CARD_DIMENSION_NAMES[d.key], band: d.band })),
    footer: PREVIEW_FOOTER,
  });
  return parsed.success ? parsed.data : null;
}
