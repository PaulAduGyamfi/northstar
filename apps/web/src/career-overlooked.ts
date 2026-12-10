import { z } from "zod";

// Strengths the resume doesn't mention yet (NS-130 slice 15, DNA-005): the API's answer and the
// plain words it is shown in. Counts only: the page never shows Paul's lines or their ids.

export const OverlookedBody = z.object({
  strengths: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      band: z.enum(["low", "medium", "high"]),
      linkedin: z.number(),
      site: z.number(),
    }),
  ),
});
export type OverlookedView = z.infer<typeof OverlookedBody>;

export const OVERLOOKED_INTRO =
  "These strengths come from your LinkedIn or your website. Your resume doesn't show them yet.";
// Hedged: an empty list may also mean no LinkedIn or website lines were added, or a report not yet
// rebuilt after an import (its old lines count nowhere), so it never claims the resume covers all.
export const NOTHING_OVERLOOKED =
  "We found no strengths from your LinkedIn or website that your resume leaves out.";
export const OVERLOOKED_LINK = { href: "/settings/resume", text: "Update your resume" };

const lines = (n: number) => (n === 1 ? "1 line" : `${n} lines`);

// Where the lines come from, in words: "2 lines from your LinkedIn and 1 from your website".
function fromWhere(linkedin: number, site: number): string {
  if (site === 0) return `${lines(linkedin)} from your LinkedIn`;
  if (linkedin === 0) return `${lines(site)} from your website`;
  return `${lines(linkedin)} from your LinkedIn and ${site} from your website`;
}

export type OverlookedRow = { key: string; name: string; why: string };

// One strength in words. The count says how much Paul could add; the lines stay in his own files.
export function overlookedRow(s: OverlookedView["strengths"][number]): OverlookedRow {
  const n = s.linkedin + s.site;
  return {
    key: s.key,
    name: s.label,
    why: `${fromWhere(s.linkedin, s.site)} ${n === 1 ? "backs" : "back"} this. ${n === 1 ? "It isn't" : "They aren't"} on your resume yet.`,
  };
}
