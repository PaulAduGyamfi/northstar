import type { Snapshot, Tier } from "./index.js";
export const weights = {
  learning: 15,
  coursework: 35,
  applied_project: 70,
  verified_credential: 100,
  production: 100,
} as const satisfies Record<Tier, number>;
export type Support = { skill: string; weight: number; tier: Tier; contentHash: string };
export function skillKey(s: string) {
  return s.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}
// The caller supplies the most recent revision of each source identity.
export function strongest(
  items: readonly Snapshot[],
  candidateId: string,
  today: string,
): Support[] {
  const out = new Map<string, Support>();
  for (const item of items) {
    if (
      item.candidateId !== candidateId ||
      item.confirmationState !== "confirmed" ||
      (item.expiresAt && item.expiresAt < today) ||
      (item.issuedAt && item.issuedAt > today)
    )
      continue;
    for (const skill of item.confirmedSkills) {
      const key = skillKey(skill),
        prev = out.get(key),
        tier = item.evidenceTier,
        weight = weights[tier];
      if (
        !prev ||
        prev.weight < weight ||
        (prev.weight === weight && prev.contentHash > item.contentHash)
      )
        out.set(key, { skill, weight, tier, contentHash: item.contentHash });
    }
  }
  return [...out].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, v]) => v);
}
