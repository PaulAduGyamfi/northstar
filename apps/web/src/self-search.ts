import { z } from "zod";
import { calendarDay } from "./day-words";
import { REACH_FAILED } from "./plain-words";

// "Search yourself" (NS-561, VIS-005): the words and links for the reminder on the footprint
// page. Northstar never runs the search or reads the results (ADR-0003, ADR-0077): these are
// ordinary links the candidate clicks, opened in a new tab in their own browser.

export const SELF_SEARCH_TITLE = "Search yourself";
export const SELF_SEARCH_INTRO =
  "See what a recruiter sees when they look you up. Northstar opens the search for you and reads nothing back.";
export const NEED_NAME = "Add your name on Contact details first, so we know what to search for.";
export const CONTACT_HREF = "/settings/contact";
export const LOOKED_LABEL = "I looked";

export const SelfSearchBody = z.object({ lastCheckedAt: z.string().nullable(), due: z.boolean() });
export type SelfSearch = z.infer<typeof SelfSearchBody>;

type Link = { label: string; href: string };

// The quoted name, then the first saved job title, as one search. Encoded, so a name or title can
// never change the address.
export function searchLinks(
  name: { firstName: string; lastName: string } | null,
  titles: readonly string[],
): Link[] {
  const first = name?.firstName.trim() ?? "";
  const last = name?.lastName.trim() ?? "";
  if (first === "" || last === "") return [];
  const title = titles[0]?.trim() ?? "";
  const query = encodeURIComponent(`"${first} ${last}"${title === "" ? "" : ` ${title}`}`);
  return [
    { label: "Search Google", href: `https://www.google.com/search?q=${query}` },
    {
      label: "Search LinkedIn",
      href: `https://www.linkedin.com/search/results/people/?keywords=${query}`,
    },
  ];
}

// When you last looked, and, when it's been a while, that now is a good time. Never guilt copy.
export function lastLine(lastCheckedAt: string | null, due: boolean): string {
  if (lastCheckedAt === null) return "You haven't searched for yourself here yet.";
  const when = `You last looked on ${calendarDay(lastCheckedAt)}.`;
  return due ? `${when} It's a good time to look again.` : when;
}

export function recordWords(status: number): string {
  return status === 200 ? "Saved. This page will suggest looking again in a month." : REACH_FAILED;
}

// What the card shows for searching: the links, a line asking for the name, or that the name
// couldn't be read (never "add your name" when it may already be saved).
export type SearchView =
  | { kind: "links"; links: Link[] }
  | { kind: "no_name" }
  | { kind: "unreadable" };

export function searchView(
  contact:
    | { readable: false }
    | { readable: true; name: { firstName: string; lastName: string } | null },
  titles: readonly string[],
): SearchView {
  if (!contact.readable) return { kind: "unreadable" };
  const links = searchLinks(contact.name, titles);
  return links.length === 0 ? { kind: "no_name" } : { kind: "links", links };
}
