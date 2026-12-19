// Where a site's headline or bio limit is known, in characters (NS-559, VIS-003). The web app names
// each key (X and Bluesky are one checklist site; footprint-parity holds the names to these keys).
// The check counts JavaScript characters, so it is close, not exact: X, for one, counts some
// characters and links differently. No imports, so the web app's parity test can read it without
// this package's dependencies. LinkedIn's 220 is HEADLINE_MAX_CHARS (profile-kit.test.ts holds
// them equal).
export const KIT_LIMITS = [
  { site: "linkedin", limit: 220 },
  { site: "github", limit: 160 },
  { site: "x", limit: 160 },
  { site: "bluesky", limit: 256 },
] as const;

export type KitSite = (typeof KIT_LIMITS)[number]["site"];
