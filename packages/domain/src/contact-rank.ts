// Which people Paul knows are most worth asking for a referral (NS-588, OUT-003): a fixed,
// reviewed keyword list over the title he imported, matched on whole words, case-insensitive.
// Plain code, no model. packages/db builds its ORDER BY from the same list (`contactRoleSql`), and
// a parity test there holds the two to the same tiers for plain ASCII titles. Next to an accented
// letter the two word-boundary rules can differ; that only changes an order, never what is shown.

export type ContactRoleTier = { weight: number; words: readonly string[] };

// Highest first. A title takes the weight of the first tier with a word it contains.
export const CONTACT_ROLE_TIERS: readonly ContactRoleTier[] = [
  {
    // People who recruit or decide on hires.
    weight: 3,
    words: [
      "recruiter",
      "recruiting",
      "recruitment",
      "talent acquisition",
      "talent partner",
      "sourcer",
      "hiring manager",
      "engineering manager",
      "head of",
      "director",
      "vp",
      "svp",
      "evp",
      "vice president",
      "chief",
      "ceo",
      "cto",
      "coo",
      "founder",
      "cofounder",
    ],
  },
  { weight: 2, words: ["manager", "lead", "principal", "staff"] },
  { weight: 1, words: ["senior", "sr"] },
];

// The words of one tier as one pattern body: `recruiter|talent acquisition|…`. Keywords are lower-case
// letters, spaces and hyphens only (a test), so nothing in them needs escaping.
export const tierPattern = (tier: ContactRoleTier): string => tier.words.join("|");

export function contactRoleWeight(title: string | null): number {
  if (title === null || title.trim() === "") return 0;
  for (const tier of CONTACT_ROLE_TIERS) {
    if (new RegExp(`\\b(?:${tierPattern(tier)})\\b`, "i").test(title)) return tier.weight;
  }
  return 0;
}
