import { z } from "zod";
import { REACH_FAILED } from "./plain-words";

// "Where recruiters can find you" (NS-555, VIS-001/002): the words for the profile footprint
// checklist. The sites and their order are packages/domain's FOOTPRINT_SITES (the API sends them
// in order); this file only names them. footprint-parity.test.ts holds SITE_WORDS to the same keys.

export const FOOTPRINT_TITLE = "Where recruiters can find you";
export const FOOTPRINT_INTRO =
  "Recruiters look for people on many sites. This list puts the busiest first. You only need to keep a few of them up to date.";
export const SET_ONCE_BADGE = "Set up once";
export const SET_ONCE_HINT = "Fill it in once, then you can leave it alone.";
export const NEVER_VISITS =
  "Northstar never opens these links or signs in for you. They are only for your list.";

export const STATUSES = ["missing", "exists", "optimized"] as const;
export type Status = (typeof STATUSES)[number];

// Each status in words: shown on the pill beside its color, never color alone.
export const STATUS_WORDS: Record<Status, string> = {
  missing: "Not yet",
  exists: "Set up",
  optimized: "Up to date",
};

// The choices in a row's picker, saying what each one means.
export const STATUS_CHOICES: Record<Status, string> = {
  missing: "I don't have one yet",
  exists: "I have one",
  optimized: "I have one and it's up to date",
};

type SiteWords = { name: string; why: string; example: string };

// A name, one line on why it matters, and a sample link for the box.
export const SITE_WORDS: Record<string, SiteWords> = {
  linkedin: {
    name: "LinkedIn",
    why: "Most recruiters search here first.",
    example: "https://www.linkedin.com/in/your-name",
  },
  github: {
    name: "GitHub",
    why: "Shows the code you write.",
    example: "https://github.com/your-name",
  },
  personal_site: {
    name: "Your own website",
    why: "One place that tells your story your way.",
    example: "https://your-name.example.com",
  },
  wellfound: {
    name: "Wellfound",
    why: "Startups look for people here.",
    example: "https://wellfound.com/u/your-name",
  },
  welcome_to_the_jungle: {
    name: "Welcome to the Jungle",
    why: "Tech companies browse profiles here. It used to be called Otta.",
    example: "https://app.welcometothejungle.com/your-profile",
  },
  built_in: {
    name: "Built In",
    why: "Tech companies in big cities look here.",
    example: "https://builtin.com/your-profile",
  },
  dice: {
    name: "Dice",
    why: "Tech recruiters search the profiles here.",
    example: "https://www.dice.com/your-profile",
  },
  indeed: {
    name: "Indeed",
    why: "Lots of recruiters search the profiles here.",
    example: "https://profile.indeed.com/your-profile",
  },
  work_at_a_startup: {
    name: "Work at a Startup",
    why: "Young startups look for people here.",
    example: "https://www.workatastartup.com/your-profile",
  },
  glassdoor: {
    name: "Glassdoor",
    why: "Some companies find people from here.",
    example: "https://www.glassdoor.com/your-profile",
  },
  stack_overflow: {
    name: "Stack Overflow",
    why: "Good answers show what you know.",
    example: "https://stackoverflow.com/users/your-profile",
  },
  levels_fyi: {
    name: "Levels.fyi",
    why: "Some companies reach out to people here.",
    example: "https://www.levels.fyi/your-profile",
  },
  credly: {
    name: "Credly",
    why: "Shows the skill badges you earned.",
    example: "https://www.credly.com/users/your-name",
  },
  blog: {
    name: "A blog (dev.to, Hashnode or Medium)",
    why: "Your posts show how you think.",
    example: "https://dev.to/your-name",
  },
  social: {
    name: "X or Bluesky",
    why: "A place to share what you build.",
    example: "https://bsky.app/profile/your-name",
  },
  link_page: {
    name: "A page of your links",
    why: "One link that leads to all the others.",
    example: "https://links.example.com/your-name",
  },
};

export const FootprintRow = z.object({
  site: z.string(),
  status: z.enum(STATUSES),
  link: z.string().nullable(),
  setAndForget: z.boolean(),
  priority: z.number(),
});
export type FootprintRow = z.infer<typeof FootprintRow>;

// A status the page doesn't know fails the whole read (the API's own output schema never sends
// one); an unknown site is left out later.
export const FootprintBody = z.object({ rows: z.array(FootprintRow) });

// The rows the page can name, in the API's order. An unknown site is left out, never shown raw.
export function knownRows(rows: readonly FootprintRow[]): FootprintRow[] {
  return rows.filter((r) => Object.hasOwn(SITE_WORDS, r.site));
}

// The pill's color for each status; its words always come with it.
// "Set up" is no call to act (it may be a set-once site), so it never takes the amber "needs".
export const STATUS_TONE: Record<Status, "queue" | "sent" | "waiting"> = {
  missing: "waiting",
  exists: "queue",
  optimized: "sent",
};

// "4 of 16 set up": an existing profile counts, up to date or not.
export function summaryLine(rows: readonly FootprintRow[]): string {
  const done = rows.filter((r) => r.status !== "missing").length;
  return `${done} of ${rows.length} set up.`;
}

// The next one worth doing: the first site you don't have that is worth keeping up, in priority
// order. A set-once site is never pushed as the next step (VIS-002: no one keeps 20 profiles).
export function nextStep(rows: readonly FootprintRow[]): string | null {
  const next = rows.find((r) => r.status === "missing" && !r.setAndForget);
  if (next === undefined) return null;
  const name = SITE_WORDS[next.site]?.name ?? null;
  return name === null ? null : `Next: ${name}.`;
}

// What a save's answer means, in words; never the server's own code or the link.
const PROBLEM_WORDS: Record<string, string> = {
  "invalid:link_needed": "Add the link to your profile first.",
  "invalid:link_not_wanted": "Clear the link, or pick that you have one.",
  "invalid:link_too_long": "That link is too long. Use the short link to your profile.",
  "invalid:link_not_https": "Use the full link, starting with https://",
  "invalid:link_host": "That link isn't on this site. Copy the link from your profile page.",
};

export function saveWords(status: number, body: unknown): string {
  if (status === 200) {
    const saved = z.object({ saved: z.boolean() }).safeParse(body);
    if (saved.success)
      return saved.data.saved ? "Saved." : "Nothing changed. It was already saved.";
  }
  if (status === 400) {
    const error = z.object({ error: z.string() }).safeParse(body);
    const words = error.success ? PROBLEM_WORDS[error.data.error] : undefined;
    if (words !== undefined) return words;
    return "That couldn't be saved. Check the link and try again.";
  }
  if (status === 401) return "Your sign-in ran out. Sign in again, then try once more.";
  return REACH_FAILED;
}
