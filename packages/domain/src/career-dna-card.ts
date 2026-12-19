import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "./canonical-json.js";

// The Career DNA share card's public view (NS-525, ADR-0081 items 4 and 5, DNA-007): the only
// shape a public page or image is ever built from. It is allow-listed: the archetype label and
// dimension names come from the fixed tables below, never from storage, and each opt-in field is
// absent unless the user turned it on. A stored view is parsed strictly, so a field this file
// doesn't name can never reach a public page.

// The three opt-ins, each off until the user turns it on.
export const CARD_FIELDS = ["employers", "role_years", "figures"] as const;
export type CardField = (typeof CARD_FIELDS)[number];
export type CardChoices = Record<CardField, boolean>;
export const CARD_CHOICES_OFF: CardChoices = {
  employers: false,
  role_years: false,
  figures: false,
};

// The public names. They mirror packages/profile's rubric and archetype tables, and a profile test
// fails if the two drift; a stored key or label missing here refuses the view.
export const CARD_DIMENSION_NAMES: Readonly<Record<string, string>> = {
  engineering: "Engineering",
  architecture: "Architecture",
  infrastructure: "Infrastructure",
  leadership: "Leadership",
  communication: "Communication",
  problem_solving: "Problem-solving",
};
export const CARD_ARCHETYPE_LABELS: ReadonlySet<string> = new Set([
  "The Builder",
  "The System Shaper",
  "The Operator",
  "The Team Organizer",
  "The Communicator",
  "The Problem Solver",
  "The Systems Builder",
  "The Platform Builder",
  "The Hands-On Organizer",
  "The Product Builder",
  "The Hands-On Problem Solver",
  "The Platform Shaper",
  "The Architecture Driver",
  "The Systems Explainer",
  "The Systems Troubleshooter",
  "The Operations Driver",
  "The Platform Partner",
  "The Reliability Fixer",
  "The Team Connector",
  "The Delivery Driver",
  "The Cross-Team Problem Solver",
]);

// Fixed words, the same on every card: what the report is built from (DNA-007's footer).
export const CARD_FOOTER =
  "Evidence-based: built from the work history, projects and stories in this person's profile, scored by a fixed rubric.";

// At most this many roles on a card, and this many characters of an employer's name.
export const CARD_MAX_ROLES = 12;
export const CARD_MAX_EMPLOYER = 80;

// Control, format, bidi and non-characters never reach a card: they could reorder or hide its
// words, and XML refuses the non-characters.
const HIDDEN = /[\p{Cc}\p{Cf}\u2028\u2029\uFFFE\uFFFF]/gu;
const HIDDEN_ONE = /[\p{Cc}\p{Cf}\u2028\u2029\uFFFE\uFFFF]/u;

export const CARD_BANDS = ["not_enough", "low", "medium", "high"] as const;
const BANDS = CARD_BANDS;
const YEAR = z.string().regex(/^\d{4}$/);

const CardDimension = z
  .object({
    name: z.enum(Object.values(CARD_DIMENSION_NAMES) as [string, ...string[]]),
    band: z.enum(BANDS),
    points: z.number().int().min(0).max(1000).nullable().optional(),
    evidence: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();

const CardRole = z
  .object({
    // Never a hidden, bidi or non-character, on the stored side too (buildCardView strips them).
    employer: z
      .string()
      .min(1)
      .max(CARD_MAX_EMPLOYER)
      .refine((s) => !HIDDEN_ONE.test(s))
      .optional(),
    from: YEAR.nullable().optional(),
    // A year, "now" for a current role, or null when not stated.
    to: z
      .union([YEAR, z.literal("now")])
      .nullable()
      .optional(),
  })
  .strict();

export const CardView = z
  .object({
    archetype: z
      .string()
      .refine((l) => CARD_ARCHETYPE_LABELS.has(l))
      .nullable(),
    dimensions: z.array(CardDimension).min(1).max(20),
    builtOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    roles: z.array(CardRole).max(CARD_MAX_ROLES).optional(),
    choices: z
      .object({ employers: z.boolean(), role_years: z.boolean(), figures: z.boolean() })
      .strict(),
    footer: z.literal(CARD_FOOTER),
  })
  .strict()
  // A field the user left off can't be in the view, whatever was stored (ADR-0081 item 4).
  .superRefine((v, ctx) => {
    const { employers, role_years, figures } = v.choices;
    const off = (message: string) => ctx.addIssue({ code: "custom", message });
    if (v.roles !== undefined && !employers && !role_years) off("roles");
    for (const r of v.roles ?? []) {
      if (r.employer !== undefined && !employers) off("employer");
      if ((r.from !== undefined || r.to !== undefined) && !role_years) off("role_years");
    }
    for (const d of v.dimensions) {
      if ((d.points !== undefined || d.evidence !== undefined) !== figures) off("figures");
    }
  });
export type CardView = z.infer<typeof CardView>;

// What the write path reads from storage: a report snapshot and the locked roles, resume order.
export type CardSource = {
  report: {
    createdAt: Date;
    archetypeLabel: string | null;
    dimensions: { key: string; band: string; points: number | null; evidenceCount: number }[];
  };
  roles: {
    employer: string;
    startMonth: string | null;
    endMonth: string | null;
    isCurrent: boolean;
  }[];
};

export type CardRefusal =
  | "unknown_archetype"
  | "unknown_dimension"
  | "unknown_band"
  | "no_dimensions"
  | "out_of_range";

function employerText(raw: string): string | undefined {
  // Whole characters dropped from the end until it fits, so a character outside the BMP is never
  // split in half (the limit counts UTF-16 units, as the schema does).
  const chars = [...raw.replace(HIDDEN, "").replace(/\s+/g, " ").trim()];
  while (chars.join("").length > CARD_MAX_EMPLOYER) chars.pop();
  const text = chars.join("").trim();
  return text.length > 0 ? text : undefined;
}

// "2021-03" → "2021"; anything else is "not stated".
const yearOf = (month: string | null): string | null =>
  month && /^\d{4}-\d{2}$/.test(month) ? month.slice(0, 4) : null;

export function buildCardView(
  source: CardSource,
  choices: CardChoices,
): { ok: true; view: CardView } | { ok: false; refusal: CardRefusal } {
  const { report } = source;
  if (report.archetypeLabel !== null && !CARD_ARCHETYPE_LABELS.has(report.archetypeLabel)) {
    return { ok: false, refusal: "unknown_archetype" };
  }
  if (report.dimensions.length === 0) return { ok: false, refusal: "no_dimensions" };
  if (Number.isNaN(report.createdAt.getTime())) return { ok: false, refusal: "out_of_range" };
  const dimensions: CardView["dimensions"] = [];
  for (const d of report.dimensions) {
    const name = Object.hasOwn(CARD_DIMENSION_NAMES, d.key)
      ? CARD_DIMENSION_NAMES[d.key]
      : undefined;
    if (name === undefined) return { ok: false, refusal: "unknown_dimension" };
    if (!(BANDS as readonly string[]).includes(d.band))
      return { ok: false, refusal: "unknown_band" };
    const band = d.band as (typeof BANDS)[number];
    dimensions.push(
      choices.figures
        ? { name, band, points: d.points, evidence: d.evidenceCount }
        : { name, band },
    );
  }
  const view: CardView = {
    archetype: report.archetypeLabel,
    dimensions,
    builtOn: report.createdAt.toISOString().slice(0, 10),
    // A copy of only the three booleans, never the caller's object.
    choices: {
      employers: choices.employers,
      role_years: choices.role_years,
      figures: choices.figures,
    },
    footer: CARD_FOOTER,
  };
  if (choices.employers || choices.role_years) {
    const roles = source.roles.slice(0, CARD_MAX_ROLES).map((r) => {
      const role: NonNullable<CardView["roles"]>[number] = {};
      if (choices.employers) {
        const employer = employerText(r.employer);
        if (employer !== undefined) role.employer = employer;
      }
      if (choices.role_years) {
        role.from = yearOf(r.startMonth);
        role.to = r.isCurrent ? "now" : yearOf(r.endMonth);
      }
      return role;
    });
    // A role left with nothing to show (an employer of only hidden characters) is no line at all.
    view.roles = roles.filter((r) => Object.keys(r).length > 0);
  }
  // Parsed once more, so a view this function builds can never pass more than the schema allows;
  // a figure out of range or a bad date is a refusal, never a throw.
  const parsed = CardView.safeParse(view);
  return parsed.success ? { ok: true, view: parsed.data } : { ok: false, refusal: "out_of_range" };
}

// A stored view, read back: strict, so anything outside the allow-list refuses.
export function parseCardView(stored: unknown): CardView | null {
  const parsed = CardView.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

// The approval's content hash (ADR-0081 item 2): the exact public view, choices included.
export function cardViewSha256(view: CardView): string {
  return createHash("sha256")
    .update(`career_dna_card:v1:${canonicalJson(view)}`)
    .digest("hex");
}
