import { z } from "zod";

// "Companies to watch" on Settings (NS-298 slice 3): the boards Northstar checks, as the API
// answers them, each in plain words, and every answer to Add, Remove and Try again. The API checks
// a pasted link with the same function as `jobs watch add`; nothing here decides what is valid.

const Tier = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export type Tier = z.infer<typeof Tier>;

const WatchRow = z.object({
  id: z.string(),
  kind: z.string(),
  board: z.string(),
  tier: Tier,
  status: z.enum(["ok", "backing_off", "quarantined"]),
  droppedPostings: z.number().optional(),
  lastReadMinutesAgo: z.number().nullable(),
  jobsFound: z.number(),
  foundByNorthstar: z.boolean(),
});
export type WatchRow = z.infer<typeof WatchRow>;
export const WatchesBody = z.object({
  watches: z.array(WatchRow),
  // How many Northstar found by itself, and whether it still looks for more (NS-330 slice 4).
  foundCount: z.number().int().nonnegative(),
  discoveryOn: z.boolean(),
});

// How often to check, in the page's words and order (the tiers of `jobs watch add`).
export const TIER_CHOICES: { value: Tier; label: string }[] = [
  { value: 1, label: "Every 10 minutes, for the companies you want most" },
  { value: 2, label: "Every 20 minutes" },
  { value: 3, label: "Every hour" },
];
const EVERY: Record<Tier, string> = {
  1: "every 10 minutes",
  2: "every 20 minutes",
  3: "every hour",
};

// Where each kind of job list lives, by its own name.
const SITE: Record<string, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  smartrecruiters: "SmartRecruiters",
  workable: "Workable",
  workday: "Workday",
};

// The company's name as the link gives it, and where its jobs are listed.
export function watchName(w: WatchRow): string {
  if (w.kind === "hn_hiring") return "Hacker News: Who is hiring? (each month)";
  // Feeds are added with the command only; their address is no name.
  if (w.kind === "feed") return "A job feed you added";
  // A Workday board is `<tenant>.wd<N>/<site>`: the tenant is the company's own name.
  const name = w.kind === "workday" ? (w.board.split(".")[0] ?? w.board) : w.board;
  const site = SITE[w.kind];
  return site ? `${name} on ${site}` : name;
}

const ago = (minutes: number): string => {
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "1 minute ago" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "1 hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
};

const jobs = (n: number) => (n === 1 ? "1 job found" : `${n} jobs found`);

// Where a board came from, when Northstar added it by itself (NS-317); null when Paul did.
export function foundLine(w: WatchRow): string | null {
  return w.foundByNorthstar
    ? "Northstar added this one. A saved job had a link to it. Remove it if you don't want it."
    : null;
}

// What the page says about companies Northstar adds by itself (NS-317).
export const DISCOVERY_NOTE =
  "Northstar also adds companies by itself. When a saved job links to a company's job list, Northstar checks that list every hour. It adds at most 10 a day. If you remove one it added, it won't add it again.";

// One board's state in words: the status first (never color alone), then what it has done.
export function watchLines(w: WatchRow): { status: string; detail: string } {
  // The API's time is the last read that worked, so a board having trouble says so plainly: it
  // was tried more recently than that.
  const dropped = w.droppedPostings
    ? ` Northstar couldn’t read ${w.droppedPostings} ${w.droppedPostings === 1 ? "posting" : "postings"}.`
    : "";
  const read =
    w.lastReadMinutesAgo === null ? "Not checked yet" : `Last checked ${ago(w.lastReadMinutesAgo)}`;
  const lastWorked =
    w.lastReadMinutesAgo === null
      ? "No check has worked yet"
      : `Last check that worked: ${ago(w.lastReadMinutesAgo)}`;
  if (w.status === "quarantined")
    return {
      status: "Checked now and then",
      detail: `Its checks didn't work, so Northstar checks it once a day or less. Choose Try again to check it now. ${jobs(w.jobsFound)}.${dropped}`,
    };
  if (w.status === "backing_off")
    return {
      status: "Having trouble",
      detail: `The last tries didn't work; Northstar keeps trying, less often for now. ${lastWorked}. ${jobs(w.jobsFound)}.${dropped}`,
    };
  return {
    status: "Checking",
    detail: `Checked ${EVERY[w.tier]}. ${read}. ${jobs(w.jobsFound)}.${dropped}`,
  };
}

const NOT_A_BOARD =
  "Not added: that link isn't a company's job list Northstar can read. Paste the link to the company's jobs page, like https://boards.greenhouse.io/acme. It can be on Greenhouse, Lever, Ashby, SmartRecruiters, Workable or Workday.";

// What the page says after Add.
export function addWords(status: number, body: { status?: unknown; error?: unknown }): string {
  if (status === 200)
    return body.status === "exists"
      ? "You're already watching that company."
      : "Added. Northstar checks it for new jobs from now on.";
  if (status === 400)
    return body.error === "not_a_board"
      ? NOT_A_BOARD
      : "Not added: check the link and how often to check.";
  if (status === 401) return "Not added: sign in again.";
  return "Not added. Try again in a moment.";
}

// What the page says after Remove or Try again.
export function changeWords(action: "remove" | "retry", status: number): string {
  if (status === 200)
    return action === "remove" ? "Stopped watching it." : "It will be checked again now.";
  if (status === 404) return "That company isn't on your list any more.";
  if (status === 401) return "Nothing changed: sign in again.";
  return "Nothing changed. Try again in a moment.";
}

// NS-330 slice 4: how many companies Northstar found by itself, and whether it still looks for
// more. The switch is `source:discovery`, the same one the Status page lists.
export const DISCOVERY_SWITCH = "source:discovery";

export function foundCountLine(n: number): string {
  if (n === 0) return "Northstar hasn't added any companies by itself yet.";
  return n === 1
    ? "Northstar is watching 1 company it found."
    : `Northstar is watching ${n} companies it found.`;
}

// The one button that pauses or resumes finding new companies.
export function discoveryButton(on: boolean): string {
  return on ? "Stop finding new companies" : "Start finding new companies";
}

// Said while finding new companies is stopped: what still happens.
export const DISCOVERY_PAUSED =
  "Northstar isn't adding new companies right now. It still checks the ones it already added.";

// The reason stored with the switch, as the Status page asks for one.
export function discoveryReason(on: boolean): string {
  return on
    ? "Stopped finding new companies from Companies to watch"
    : "Started finding new companies from Companies to watch";
}

// What a refused or failed change says.
export function discoveryWords(status: number): string {
  if (status === 401) return "You've been signed out. Sign in again.";
  return "That didn't work. Nothing changed. Try again.";
}
