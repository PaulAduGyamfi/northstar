import { z } from "zod";
import { PROFILE_RULE_SITES, profileSiteSwitch } from "./approval.js";
import { type ByHandSite, byHandSite } from "./by-hand-site.js";

// One-click extension fill (ADR-0080, accepted option 1: the armed window; NS-522). Paul's click
// in the web app arms one application for a few minutes; the extension then sends the tab's
// address, and the API serves that application's fill once, only when the tab passes the same page
// rule the pasted-code flow uses. Plain code, no I/O.

// The Status switch for one-click matching. It starts off: no stored row reads as off
// (`OFF_UNTIL_TURNED_ON`), and off is not a problem on Status. The pasted code works whatever it
// says.
export const ONE_CLICK_SWITCH = "agent:one-click-fill";

// Switches that read as off until Paul turns them on, unlike every other switch (no row means on).
// The web app keeps a copy (`apps/web/src/system.ts`), held equal by its parity test.
// Since NS-552 (ADR-0093) also each job site's switch for the built-in "Your profile only" rule:
// a site is admitted only once Paul turns it on.
export const OFF_UNTIL_TURNED_ON: readonly string[] = [
  ONE_CLICK_SWITCH,
  ...PROFILE_RULE_SITES.map(profileSiteSwitch),
];

// How long an arm lasts (ADR-0080: 10 minutes).
export const ARM_TTL_MS = 10 * 60_000;

// The match endpoint's limits (ADR-0080): requests a minute and an hour, served or not, and the
// lockout after too many misses within its window.
export const MATCH_LIMITS = {
  perMinute: 6,
  perHour: 30,
  missesBeforeLockout: 5,
  missWindowMs: 10 * 60_000,
  lockoutMs: 10 * 60_000,
} as const;

// Files an armed fill may carry (NS-523, ADR-0083): the resume, and the cover letter Paul approved
// with a handoff's package. Never another file.
export const FILL_FILE_ROLES = ["resume", "cover_letter"] as const;
export type FillFileRole = (typeof FILL_FILE_ROLES)[number];

// The largest file a fill carries: `stored_file`'s own limit (5 MiB).
export const FILL_FILE_MAX_BYTES = 5 * 1024 * 1024;

// What the feed records of a served file: its role, hash and size, never its name or bytes
// (`.claude/rules/db.md`: "events carry the hash and size only").
export const FillFileMeta = z
  .object({
    role: z.enum(FILL_FILE_ROLES),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    byteSize: z.number().int().min(1).max(FILL_FILE_MAX_BYTES),
  })
  .strict();
export type FillFileMeta = z.infer<typeof FillFileMeta>;

// At most one file of each role.
export const FillFileMetas = z
  .array(FillFileMeta)
  .max(FILL_FILE_ROLES.length)
  .refine((files) => new Set(files.map((f) => f.role)).size === files.length, "one per role");

// The hosts of each ATS the extension's pre-fill fills a deterministic package on: a copy of
// `ADAPTERS`' hosts in `apps/extension/src/prefill.ts`, held equal by `one-click-parity.test.ts`.
export const PREFILL_HOSTS: Readonly<Record<string, readonly string[]>> = {
  greenhouse: ["boards.greenhouse.io", "job-boards.greenhouse.io"],
  lever: ["jobs.lever.co"],
  ashby: ["jobs.ashbyhq.com"],
  smartrecruiters: ["jobs.smartrecruiters.com"],
};

// Where the armed application may be filled, as the code flow decides it today:
// - `package`: a handoff's deterministic package, on one of its ATS's hosts and exactly its apply
//   URL's host and path (`prefillPlan`);
// - `label`: a handoff's label fill or a Copilot page, on `fillAt`'s host under its path prefix
//   (`labelFillTarget`);
// - `by_hand_site`: a site Paul applies to himself (`byHandSite`).
export type ArmPage =
  | { kind: "package"; ats: string; applyUrl: string }
  | { kind: "label"; fillAt: { host: string; pathPrefix: string } }
  | { kind: "by_hand_site"; site: ByHandSite };

// An https address on the default port with no user name or password, or null.
function plainHttps(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.port !== "") return null;
  if (url.username !== "" || url.password !== "") return null;
  return url;
}

// The path without a trailing slash, as the extension compares pages.
const pathOf = (url: URL) => url.pathname.replace(/\/+$/, "");

// Whether the tab at `tabUrl` is a page the code flow would fill for the armed application.
export function armPageFits(tabUrl: string, page: ArmPage): boolean {
  if (page.kind === "by_hand_site") {
    return byHandSite(tabUrl) === page.site;
  }
  const tab = plainHttps(tabUrl);
  if (tab === null) return false;
  if (page.kind === "package") {
    const apply = plainHttps(page.applyUrl);
    const hosts = PREFILL_HOSTS[page.ats];
    // An exact host from the ATS's own list, then exactly the apply URL's host and path.
    if (apply === null || hosts === undefined || !hosts.includes(tab.hostname)) return false;
    return tab.hostname === apply.hostname && pathOf(tab) === pathOf(apply);
  }
  const bare = tab.hostname.toLowerCase().replace(/\.+$/, "");
  if (bare !== page.fillAt.host.toLowerCase()) return false;
  const prefix = page.fillAt.pathPrefix;
  return prefix === "" || tab.pathname === prefix || tab.pathname.startsWith(`${prefix}/`);
}
