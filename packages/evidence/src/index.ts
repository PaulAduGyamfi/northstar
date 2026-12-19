import { z } from "zod";

export const sources = z.enum([
  "credly",
  "accredible",
  "college",
  "capstone",
  "udemy",
  "coursera",
  "edx",
  "linkedin_learning",
  "datacamp",
  "pluralsight",
  "trailhead",
  "linkedin_courses",
  "linkedin_certifications",
  "linkedin_projects",
  "linkedin_publications",
  "github",
  "work_sample",
  "employment",
  "orcid",
  "pubmed",
  "arxiv",
  "kaggle",
  "hugging_face",
  "patent",
  "article",
  "portfolio",
  "capsule",
]);
export const tiers = z.enum([
  "verified_credential",
  "production",
  "applied_project",
  "coursework",
  "learning",
]);
export type Tier = z.infer<typeof tiers>;
export const modes = z.enum([
  "self_reported",
  "export_imported",
  "active_tab",
  "public_record",
  "verified",
  "attributed",
]);
const label = z
  .string()
  .trim()
  .min(1)
  .max(180)
  .refine(
    (s) =>
      !/(?:[\p{Cc}\p{Cf}]|:\/\/|www\.|@|\b(?:student\s*(?:id|number)|gpa|ssn)\b|\b\d{7,}\b)/iu.test(
        s,
      ),
  );
const skill = label.refine((s) => s.length <= 64);
export const skillList = z
  .array(skill)
  .max(40)
  .refine((xs) => new Set(xs.map((x) => x.toLowerCase())).size === xs.length);
const metadata = z.strictObject({
  institution: label.optional(),
  program: label.optional(),
  code: label.optional(),
  term: label.optional(),
  project: label.optional(),
  modules: z.array(label).max(50).optional(),
  completed: z.boolean().optional(),
});
export const proposal = z
  .strictObject({
    sourceKind: sources,
    externalId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,159}$/),
    title: label,
    issuer: label.optional(),
    issuedAt: z.iso.date().optional(),
    expiresAt: z.iso.date().optional(),
    skills: skillList,
    metadata: metadata.default({}),
  })
  .refine((x) => !x.issuedAt || !x.expiresAt || x.issuedAt <= x.expiresAt);
export type Proposal = z.infer<typeof proposal>;
export type Mode = z.infer<typeof modes>;

// Issuer verification and authorship come from server adapters, never from a review click.
export function tierFor(p: Proposal, mode: Mode): Tier {
  const source = p.sourceKind;
  if (mode === "verified") {
    if (
      !["credly", "accredible", "patent", "pubmed", "orcid"].includes(source) ||
      !p.issuer ||
      !p.issuedAt
    )
      throw Error("Missing issuer evidence");
    return "verified_credential";
  }
  if (mode === "attributed") {
    if (!["employment", "github"].includes(source)) throw Error("Missing attribution");
    return "production";
  }
  if (
    [
      "capstone",
      "linkedin_projects",
      "linkedin_publications",
      "work_sample",
      "github",
      "arxiv",
      "pubmed",
      "orcid",
      "kaggle",
      "hugging_face",
      "article",
      "portfolio",
      "capsule",
    ].includes(source)
  )
    return "applied_project";
  if (source === "college" || source === "linkedin_courses" || p.metadata.completed)
    return "coursework";
  return "learning";
}

export const snapshot = proposal
  .safeExtend({
    candidateId: z.uuid(),
    contentHash: z.string().regex(/^[a-f0-9]{64}$/),
    attributionMode: modes,
    evidenceTier: tiers,
    confirmationState: z.enum(["pending", "confirmed", "rejected", "superseded"]),
    confirmedSkills: skillList,
  })
  .refine((x) => {
    try {
      return (
        x.evidenceTier === tierFor(x, x.attributionMode) &&
        (x.confirmationState === "confirmed"
          ? x.confirmedSkills.length > 0 && x.confirmedSkills.every((s) => x.skills.includes(s))
          : x.confirmedSkills.length === 0)
      );
    } catch {
      return false;
    }
  });
export type Snapshot = z.infer<typeof snapshot>;
export function review(item: Snapshot, confirmedSkills: string[]): Snapshot {
  if (item.confirmationState !== "pending") throw Error("Review unavailable");
  return snapshot.parse({
    ...item,
    confirmationState: confirmedSkills.length ? "confirmed" : "rejected",
    confirmedSkills,
  });
}
export * from "./badges.js";
export * from "./competencies.js";
export * from "./coursework.js";
export * from "./linkedin.js";
export * from "./modules.js";
export * from "./weight.js";
