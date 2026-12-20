import { ordered } from "../independent-work.js";
import { normalize } from "../validate.js";
import { atomTerms, jobTerms, mentions } from "./terms.js";
import type {
  Line,
  MasterAtom,
  MasterResume,
  TailoredResume,
  TailorJob,
  WorkSection,
} from "./types.js";

// The deterministic tailor (NS-117, TLR-001): selects and orders the master's atoms for one job
// and never rewords them. Plain code, no model: the same master and job give the same resume.

export type TailorOptions = {
  // Bullet lines to keep. The default is a guess at one page; tailorToPages (NS-145) measures the
  // rendered PDF instead (TLR-001).
  maxLines?: number;
  // Paul's choices for this job (NS-413): atom ids he always keeps (the last dropped to fit) and
  // ids he leaves out (never on this resume). An id the master doesn't hold does nothing.
  keep?: ReadonlySet<string>;
  leaveOut?: ReadonlySet<string>;
};

export const DEFAULT_MAX_LINES = 16;

// Lines each role keeps before any role gives up more (NS-424): the trim takes every other line
// first, so a role is never left as a bare title while another still shows three.
export const RESERVED_PER_ROLE = 2;

// Bullet markers a resume line may start with; the rendered resume adds its own.
const BULLET = /^[\s•·▪◦‣*-]+/;

// The atom's resume line as one tidy line: typography normalised, its bullet marker removed.
export function lineText(atom: MasterAtom): string {
  return normalize(atom.sourceQuote).replace(BULLET, "");
}

type Requirement = { text: string; weight: number };

// Must-haves count twice what nice-to-haves do, as in fit scoring's weights.
function requirementsOf(job: TailorJob): Requirement[] {
  return [
    ...job.requirements.map((text) => ({ text, weight: 2 })),
    ...job.niceToHaves.map((text) => ({ text, weight: 1 })),
  ];
}

export function tailorResume(
  master: MasterResume,
  job: TailorJob,
  options: TailorOptions = {},
): TailoredResume {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const reqs = requirementsOf(job);
  // The job's own technology words (NS-589): an atom whose text names one ranks for it.
  const jobWords = jobTerms(reqs.map((r) => r.text));
  const terms = new Map(master.atoms.map((a) => [a.id, atomTerms(a, master.skills, jobWords)]));
  const relevance = new Map(
    master.atoms.map((a) => {
      const own = terms.get(a.id) ?? [];
      const score = reqs
        .filter((r) => own.some((t) => mentions(r.text, t)))
        .reduce((s, r) => s + r.weight, 0);
      return [a.id, score];
    }),
  );
  const position = new Map(master.atoms.map((a, i) => [a.id, i]));
  const rel = (a: MasterAtom) => relevance.get(a.id) ?? 0;
  const pos = (a: MasterAtom) => position.get(a.id) ?? 0;

  const keep = options.keep ?? new Set<string>();
  const leaveOut = options.leaveOut ?? new Set<string>();
  // A line Paul left out is never shown; the rest compete for the budget.
  const shown = master.atoms.filter((a) => !leaveOut.has(a.id));
  // Each role's best lines (NS-424): its place among the role's shown lines, most relevant first,
  // so the trim can't strip a role, least of all the current one, while another keeps three.
  const rank = new Map<string, number>();
  for (const role of master.roles) {
    const best = shown
      .filter((a) => a.roleId === role.id)
      .sort((a, b) => rel(b) - rel(a) || pos(a) - pos(b));
    for (const [i, a] of best.entries()) rank.set(a.id, i);
  }
  const current = new Set(master.roles.filter((r) => r.isCurrent).map((r) => r.id));
  // Over budget: drop by tier, lowest first. Lines past each role's top two; then each role's
  // second line; then its first; within each, a past role's before the current one's. A line Paul
  // keeps goes last, so it is dropped only when his kept lines alone pass the budget.
  // Project lines (no role) have no rank, so they go in the first tier.
  const tier = (a: MasterAtom): number => {
    if (keep.has(a.id)) return 5;
    const r = rank.get(a.id);
    if (r === undefined || r >= RESERVED_PER_ROLE) return 0;
    const now = a.roleId !== null && current.has(a.roleId) ? 1 : 0;
    return r === 0 ? 3 + now : 1 + now;
  };
  const dropOrder = [...shown].sort(
    (a, b) => tier(a) - tier(b) || rel(a) - rel(b) || pos(b) - pos(a),
  );
  const dropped = new Set([
    ...master.atoms.filter((a) => leaveOut.has(a.id)).map((a) => a.id),
    ...dropOrder.slice(0, Math.max(0, shown.length - maxLines)).map((a) => a.id),
  ]);

  // Most relevant first inside a section, resume order on a tie.
  const linesFor = (roleId: string | null): Line[] =>
    master.atoms
      .filter((a) => a.roleId === roleId && !dropped.has(a.id))
      .sort((a, b) => rel(b) - rel(a) || pos(a) - pos(b))
      .map((a) => ({ text: lineText(a), atomIds: [a.id] }));

  // Every role keeps its section, even with no lines left: dropping one would hide a period of
  // the work history. Projects only when the master has any.
  const sections: TailoredResume["sections"] = master.roles.map((r) => ({
    roleId: r.id,
    lines: linesFor(r.id),
  }));
  if (master.atoms.some((a) => a.roleId === null)) {
    sections.push({ roleId: null, lines: linesFor(null) });
  }

  return {
    summary: [],
    sections,
    skills: tailorSkills(master, reqs),
    notClaimed: reqs
      .filter(
        (r) =>
          !master.skills.some((s) => mentions(r.text, s)) &&
          ![...terms.values()].some((ts) => ts.some((t) => mentions(r.text, t))) &&
          // A requirement a LinkedIn or site atom names gets that skill added (tailorSkills).
          !(master.skillEvidence ?? []).some((a) => a.how.some((t) => mentions(r.text, t))),
      )
      .map((r) => `not claimed: ${r.text} (no evidence)`),
    ...workSection(master),
  };
}

// Paul's independent work, every entry and line verbatim and in the section's own order (ongoing
// first, then the latest), each citing its stored position. Nothing is chosen or dropped by the
// job: it is his proof of the gap since his last role (DX-010). None when there is no work.
function workSection(master: MasterResume): { independentWork?: WorkSection } {
  const work = master.independentWork;
  if (!work || work.entries.length === 0) return {};
  return {
    independentWork: {
      version: work.version,
      entries: ordered(work.entries).map(({ entry, index }) => ({
        entry: index,
        title: entry.title,
        start: entry.start,
        end: entry.end,
        lines: entry.lines.map((text, line) => ({ line, text })),
      })),
    },
  };
}

// Skills the job names first, in the job's order: the master's own, plus any term an atom's
// `how` proves that the skills section lacks (added, citing those atoms), resume atoms first,
// then LinkedIn and site atoms. Then the rest of the
// master's skills in resume order.
function tailorSkills(master: MasterResume, reqs: Requirement[]): TailoredResume["skills"] {
  const known = new Set(master.skills.map((s) => s.toLowerCase()));
  const proven = new Map<string, { name: string; atomIds: string[] }>();
  for (const a of master.atoms) {
    for (const h of a.how) {
      const key = h.toLowerCase();
      if (known.has(key)) continue;
      const entry = proven.get(key) ?? { name: h, atomIds: [] };
      entry.atomIds.push(a.id);
      proven.set(key, entry);
    }
  }
  // LinkedIn and site atoms (NS-567, ADR-0096) only fill gaps: a term a resume atom already
  // proves keeps citing the resume, which is the stronger evidence.
  const fromResume = new Set(proven.keys());
  for (const a of master.skillEvidence ?? []) {
    for (const h of a.how) {
      const key = h.toLowerCase();
      if (known.has(key) || fromResume.has(key)) continue;
      const entry = proven.get(key) ?? { name: h, atomIds: [] };
      entry.atomIds.push(a.id);
      proven.set(key, entry);
    }
  }
  const out: TailoredResume["skills"] = [];
  const taken = new Set<string>();
  const take = (name: string, atomIds: string[], added: boolean) => {
    if (taken.has(name.toLowerCase())) return;
    taken.add(name.toLowerCase());
    out.push({ name, atomIds, added });
  };
  for (const r of reqs) {
    for (const s of master.skills) if (mentions(r.text, s)) take(s, [], false);
    for (const p of proven.values()) if (mentions(r.text, p.name)) take(p.name, p.atomIds, true);
  }
  // Keep all requested skills. Fill at most 20 slots with the rest.
  for (const s of master.skills) {
    if (out.length >= 20) break;
    take(s, [], false);
  }
  return out;
}
