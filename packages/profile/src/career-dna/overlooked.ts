import { lineKey } from "./line-key.js";
import type { Band } from "./score.js";

// Strengths the resume doesn't mention yet (NS-130 slice 15, DNA-005, detection only). Plain code:
// for each dimension of the newest stored report that has a band, how many of the atoms it cites
// are LinkedIn or personal site lines that aren't lines of the current resume. Counts only: the
// page shows no line text (web.md), and stories never count, since a story is Paul's answers, not
// a line his resume could hold.

export type OverlookedInput = {
  // The newest stored report's dimensions, in report order, with the atom ids each cites.
  dimensions: { key: string; band: Band; atomIds: string[] }[];
  // The current LinkedIn and site imports' atoms (id and verbatim line).
  linkedin: { id: string; quote: string }[];
  site: { id: string; quote: string }[];
  // The current resume import's lines.
  resumeQuotes: string[];
};

export type OverlookedStrength = { key: string; band: Band; linkedin: number; site: number };

export function overlookedStrengths(input: OverlookedInput): OverlookedStrength[] {
  // An empty line matches nothing, as in scoring.
  const onResume = new Set(input.resumeQuotes.map(lineKey).filter((k) => k !== ""));
  // Only lines not on the resume: one copied there is no longer overlooked, whatever the report
  // cited when it was built.
  const offResume = (atoms: { id: string; quote: string }[]) =>
    new Set(atoms.filter((a) => !onResume.has(lineKey(a.quote))).map((a) => a.id));
  const linkedin = offResume(input.linkedin);
  const site = offResume(input.site);
  const out: OverlookedStrength[] = [];
  for (const d of input.dimensions) {
    // A dimension with too little evidence is no strength yet.
    if (d.band === "not_enough") continue;
    // An id cited twice is one line.
    const ids = [...new Set(d.atomIds)];
    const fromLinkedin = ids.filter((id) => linkedin.has(id)).length;
    const fromSite = ids.filter((id) => site.has(id)).length;
    if (fromLinkedin + fromSite === 0) continue;
    out.push({ key: d.key, band: d.band, linkedin: fromLinkedin, site: fromSite });
  }
  return out;
}
