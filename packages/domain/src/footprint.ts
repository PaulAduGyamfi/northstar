// The profile footprint checklist (NS-555, VIS-001/002): where a software engineer keeps a profile
// recruiters look at, in priority order, and which ones are set up once and then left alone.
// Pure code: Northstar never fetches, checks or visits a link stored here.

export const FOOTPRINT_STATUSES = ["missing", "exists", "optimized"] as const;
export type FootprintStatus = (typeof FOOTPRINT_STATUSES)[number];

export type FootprintSite = {
  key: string;
  // True when a profile there needs no upkeep once it is set up (VIS-002's "set and forget").
  setAndForget: boolean;
  // The hosts a link may point to (or a subdomain of one); "any" for the candidate's own pages.
  hosts: readonly string[] | "any";
};

// Priority order: roughly how much recruiter traffic each gets for software roles (VIS-002).
// A judgment, kept in this one list so it is easy to change. The web app's words and the
// migration's CHECK are held equal to these keys by tests.
export const FOOTPRINT_SITES = [
  { key: "linkedin", setAndForget: false, hosts: ["linkedin.com"] },
  { key: "github", setAndForget: false, hosts: ["github.com"] },
  { key: "personal_site", setAndForget: false, hosts: "any" },
  { key: "wellfound", setAndForget: true, hosts: ["wellfound.com"] },
  {
    key: "welcome_to_the_jungle",
    setAndForget: true,
    hosts: ["welcometothejungle.com", "otta.com"],
  },
  { key: "built_in", setAndForget: true, hosts: ["builtin.com"] },
  { key: "dice", setAndForget: true, hosts: ["dice.com"] },
  { key: "indeed", setAndForget: true, hosts: ["indeed.com"] },
  { key: "work_at_a_startup", setAndForget: true, hosts: ["workatastartup.com"] },
  { key: "glassdoor", setAndForget: true, hosts: ["glassdoor.com"] },
  { key: "stack_overflow", setAndForget: true, hosts: ["stackoverflow.com"] },
  { key: "levels_fyi", setAndForget: true, hosts: ["levels.fyi"] },
  { key: "credly", setAndForget: true, hosts: ["credly.com"] },
  { key: "blog", setAndForget: false, hosts: ["dev.to", "hashnode.dev", "medium.com"] },
  { key: "social", setAndForget: false, hosts: ["x.com", "twitter.com", "bsky.app"] },
  { key: "link_page", setAndForget: true, hosts: "any" },
] as const satisfies readonly FootprintSite[];

export type FootprintSiteKey = (typeof FOOTPRINT_SITES)[number]["key"];
export const FOOTPRINT_SITE_KEYS: readonly FootprintSiteKey[] = FOOTPRINT_SITES.map((s) => s.key);

export const MAX_FOOTPRINT_LINK = 500;

export const isFootprintSite = (value: string): value is FootprintSiteKey =>
  (FOOTPRINT_SITE_KEYS as readonly string[]).includes(value);
export const isFootprintStatus = (value: string): value is FootprintStatus =>
  (FOOTPRINT_STATUSES as readonly string[]).includes(value);

export type FootprintLinkProblem =
  | "link_needed"
  | "link_not_wanted"
  | "link_too_long"
  | "link_not_https"
  | "link_host";

// A public host name: dotted, letters, digits and hyphens, not a bare IP address.
const PUBLIC_HOST = /^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const IPV4 = /^\d+(\.\d+){3}$/;

// Why a status and link can't be saved for this site, or null when they can. `exists` and
// `optimized` need a link on one of the site's hosts; `missing` takes none.
export function footprintLinkProblem(
  site: FootprintSiteKey,
  status: FootprintStatus,
  link: string | null,
): FootprintLinkProblem | null {
  if (status === "missing") return link === null ? null : "link_not_wanted";
  if (link === null || link.trim() === "") return "link_needed";
  if (link.length > MAX_FOOTPRINT_LINK) return "link_too_long";
  // Control characters and spaces never belong in a link someone clicks.
  if (/[\s\p{Cc}]/u.test(link)) return "link_not_https";
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return "link_not_https";
  }
  if (url.protocol !== "https:") return "link_not_https";
  // No "user:password@" part and no port: neither belongs in a profile link.
  if (url.username !== "" || url.password !== "" || url.port !== "") return "link_host";
  const host = url.hostname;
  if (!PUBLIC_HOST.test(host) || IPV4.test(host)) return "link_host";
  const hosts = FOOTPRINT_SITES.find((s) => s.key === site)?.hosts ?? [];
  if (hosts === "any") return null;
  // The site's own host or a subdomain of it, never a look-alike (`github.com.example`).
  return hosts.some((h) => host === h || host.endsWith(`.${h}`)) ? null : "link_host";
}

export type FootprintEntry = {
  site: FootprintSiteKey;
  status: FootprintStatus;
  link: string | null;
};

export type FootprintRow = FootprintEntry & { setAndForget: boolean; priority: number };

// Every site once, in priority order (1 first); a site with no saved entry is `missing`.
export function footprintRows(entries: readonly FootprintEntry[]): FootprintRow[] {
  return FOOTPRINT_SITES.map((site, index) => {
    const saved = entries.find((e) => e.site === site.key);
    return {
      site: site.key,
      status: saved?.status ?? "missing",
      link: saved?.link ?? null,
      setAndForget: site.setAndForget,
      priority: index + 1,
    };
  });
}
