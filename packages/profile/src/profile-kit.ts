import type { OfficialPosition } from "@northstar/db";
import { HEADLINE_MAX_CHARS } from "./thesis-headline.js";

// The profile kit (NS-559, VIS-003): the words a candidate copies into every profile site, so each
// one tells the same story. Plain code from text already approved or recorded: the approved
// one-line summary (as NS-231's headline, word for word) and the official work history (locked
// facts the candidate set, DX-011). No model writes any of it, and Northstar never posts it
// anywhere (ADR-0003): the candidate pastes it.

// Where a site's headline or bio limit is known, in characters. The web app names each key (X and
// Bluesky are one checklist site; footprint-parity holds the names to these keys). The check counts
// JavaScript characters, so it is close, not exact: X, for one, counts some characters and links
// differently.
export const KIT_LIMITS = [
  { site: "linkedin", limit: HEADLINE_MAX_CHARS },
  { site: "github", limit: 160 },
  { site: "x", limit: 160 },
  { site: "bluesky", limit: 256 },
] as const;

export type KitSite = (typeof KIT_LIMITS)[number]["site"];

export type ProfileKit =
  | {
      ready: true;
      headline: {
        text: string;
        // Whether the headline fits each site's limit: never cut to fit, which could drop a claim.
        fits: { site: KitSite; limit: number; fits: boolean }[];
      };
      shortBio: string;
      longBio: string;
    }
  // `none`: no saved summary; `stale`: the current resume no longer backs it. Nothing to copy yet.
  | { ready: false; reason: "none" | "stale" };

// The longest title or employer the long bio will use; a longer one is left out, never cut.
export const MAX_ROLE_PART = 120;
const CONTROL = /\p{Cc}/u;

const usable = (text: string): boolean =>
  text.trim() !== "" && text.length <= MAX_ROLE_PART && !CONTROL.test(text);

const roleWords = (p: OfficialPosition): string | null =>
  usable(p.title) && usable(p.employer) ? `${p.title.trim()} at ${p.employer.trim()}` : null;

// Newest first: the current role, then the others by when they ended (or started).
function byRecency(positions: readonly OfficialPosition[]): OfficialPosition[] {
  const when = (p: OfficialPosition): string => (p.current ? "9999" : (p.endDate ?? p.startDate));
  return [...positions].sort((a, b) => when(b).localeCompare(when(a)));
}

// The summary, then the current (or most recent) role and the one before it, from the official
// record only. It stops at the first role whose words can't be used, never skipping past it: an
// older role after a skipped one would read "Most recently" or "Before that" and be false.
export function longBio(summary: string, positions: readonly OfficialPosition[]): string {
  const [first, second] = byRecency(positions);
  const lines = [summary];
  const firstWords = first === undefined ? null : roleWords(first);
  if (first === undefined || firstWords === null) return summary;
  lines.push(`${first.current ? "Currently" : "Most recently"} ${firstWords}.`);
  const secondWords = second === undefined ? null : roleWords(second);
  if (second !== undefined && secondWords !== null) {
    // Two current roles at once: the second is "also" now, never "before that".
    lines.push(second.current ? `Also ${secondWords}.` : `Before that, ${secondWords}.`);
  }
  return lines.join(" ");
}

export function profileKit(
  headline: { status: "ready"; text: string } | { status: "stale" } | null,
  positions: readonly OfficialPosition[],
): ProfileKit {
  if (headline === null) return { ready: false, reason: "none" };
  if (headline.status === "stale") return { ready: false, reason: "stale" };
  const text = headline.text;
  return {
    ready: true,
    headline: {
      text,
      fits: KIT_LIMITS.map((l) => ({ site: l.site, limit: l.limit, fits: text.length <= l.limit })),
    },
    shortBio: text,
    longBio: longBio(text, positions),
  };
}
