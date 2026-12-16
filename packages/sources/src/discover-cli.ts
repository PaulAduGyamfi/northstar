import type { SeedResult } from "./boards/seed.js";

// `jobs discover` (NS-330 slice 2): find companies' job boards through Common Crawl's index and
// add the ones with jobs matching Paul's titles and places. Off until Paul sets DISCOVERY_SEED=on.
// It prints counts only: never a board, company or URL.

export type DiscoverCliDeps = {
  // DISCOVERY_SEED, read at startup: true only for `on`.
  enabled: boolean;
  seed: () => Promise<SeedResult>;
};

export const DISCOVER_USAGE = "usage: jobs discover";

// The setting's value, or null when it isn't one we take (the caller names the setting).
export function parseDiscoverySeed(value: string | undefined): boolean | null {
  if (value === undefined || value === "" || value === "off") return false;
  if (value === "on") return true;
  return null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

// Returns null when the arguments aren't a `jobs discover` command, so the caller prints its usage.
export async function discoverCommand(
  deps: DiscoverCliDeps & { print: (line: string) => void },
  argv: string[],
): Promise<number | null> {
  const [command, ...extra] = argv;
  if (command !== "discover") return null;
  if (extra.length > 0) {
    deps.print(DISCOVER_USAGE);
    return 1;
  }
  if (!deps.enabled) {
    deps.print(
      "Finding companies through Common Crawl is off. Set DISCOVERY_SEED=on to turn it on.",
    );
    return 0;
  }
  const r = await deps.seed();
  switch (r.status) {
    case "paused":
      deps.print("Finding companies is paused. Nothing was read.");
      return 0;
    case "no_titles":
      deps.print("Set the job titles you want first: jobs prefs set titles <title, title>.");
      return 1;
    case "index_unavailable":
      deps.print("Common Crawl's index couldn't be read. Try again later.");
      return 1;
    case "done": {
      const s = r.summary;
      deps.print(
        `Common Crawl (${s.crawl}) named ${plural(s.found, "company job board")}; ${s.known} you already have.`,
      );
      deps.print(
        `Checked ${s.checked}: ${s.kept} had jobs you want, ${s.added} added, ${s.failed} couldn't be read.`,
      );
      if (s.capped) deps.print("Today's limit was reached. Run it again tomorrow for more.");
      else if (s.left > 0) deps.print(`${s.left} left to check. Run it again tomorrow for more.`);
      if (s.skipped > 0) {
        deps.print(
          `${s.skipped} skipped because their job site is paused. A later run checks them.`,
        );
      }
      if (s.pausedMidRun) {
        deps.print("Finding companies was paused partway. The rest wait for a later run.");
      }
      if (s.patternsStopped > 0) {
        deps.print(
          `${plural(s.patternsStopped, "job site")} stopped early. The next run tries again.`,
        );
      }
      deps.print("Northstar checks the new boards every hour. Remove any in Companies to watch.");
      return 0;
    }
  }
}

export function loadDiscoverySeed(env: Record<string, string | undefined>) {
  return parseDiscoverySeed(env.DISCOVERY_SEED);
}
