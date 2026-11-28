import type { ScoringProfile, SnapshotJobsRead, StoredInterview, StoryView } from "@northstar/db";
import {
  type BriefLine,
  buildCompanySnapshot,
  buildInterviewBrief,
  type Citation,
  checkInterviewBrief,
  quotable,
} from "@northstar/domain";
import { selectEvidence, storyEvidence } from "@northstar/profile";
import { matchRequirements } from "@northstar/sources";
import { z } from "zod";
import { postingText } from "./career-directions.js";
import { type AnyEndpoint, endpoint } from "./endpoint.js";

// The interview brief (NS-283 slice 3a, CAL-005), behind Paul's session and read-only. For a
// current detection Paul confirmed, it builds the company snapshot in memory from the stored jobs
// (no site read and nothing saved on a GET), matches the job's requirements to his resume atoms
// with the Fit Score's own matcher, picks approved stories as extra proof, and runs
// checkInterviewBrief: a brief with any problem is never shown. Each line's sources are answered as
// words (a posting by its title, a resume line by its text, a story by its title), never an id.
// bin.ts wires packages/db, tests fake it.

// Approved stories picked as proof per matched requirement, beside the matched atom.
export const STORIES_PER_MATCH = 2;

export type BriefPorts = {
  interviews: () => Promise<StoredInterview[]>;
  // The application's job and company; null when either is missing.
  target: (applicationId: string) => Promise<{ jobId: string; companyId: string } | null>;
  // The company's name and its ready jobs; null for an unknown company.
  jobs: (companyId: string) => Promise<SnapshotJobsRead | null>;
  // The current resume import's atoms; null before any import.
  profile: () => Promise<ScoringProfile | null>;
  stories: () => Promise<StoryView[]>;
};

const SECTIONS = ["role", "about", "roles", "stack", "match", "gap"] as const;

const Source = z.object({
  kind: z.enum(["posting", "site", "resume", "story"]),
  // The posting's job title, the site page's URL, the resume line or the story's title.
  label: z.string(),
});

const Brief = z.object({
  company: z.string(),
  // Requirements left out because they hold hidden characters or run over 300 characters: they
  // can't be quoted safely, and one of them must not keep the rest of the brief from Paul.
  leftOut: z.number(),
  lines: z.array(
    z.object({ section: z.enum(SECTIONS), text: z.string(), sources: z.array(Source) }),
  ),
});

type Line = z.infer<typeof Brief>["lines"][number];

export function interviewBriefEndpoints(ports: BriefPorts): AnyEndpoint[] {
  const brief = endpoint({
    method: "GET",
    path: "/interviews/brief",
    auth: "session",
    input: z.object({ detectionId: z.uuid() }),
    output: Brief,
    handler: async ({ detectionId }) => {
      try {
        const interview = (await ports.interviews()).find((i) => i.detectionId === detectionId);
        if (!interview) return { ok: false, status: 404, error: "not_found" };
        // A detection comes from an unauthenticated invite: only one Paul confirmed gets a brief.
        if (interview.decision !== "confirmed") {
          return { ok: false, status: 409, error: "not_confirmed" };
        }
        const target = await ports.target(interview.applicationId);
        const read = target ? await ports.jobs(target.companyId) : null;
        const job = read?.jobs.find((j) => j.id === target?.jobId);
        // A job no longer ready (or without a company) has nothing to brief from.
        if (!read || !job) return { ok: false, status: 404, error: "no_job" };
        const profile = await ports.profile();
        const stories = await ports.stories();
        const built = buildBrief(read, job.id, profile, stories);
        if (built === null) return { ok: false, status: 503, error: "brief_unchecked" };
        return { ok: true, body: { company: postingText(read.company), ...built } };
      } catch {
        // An unreadable store says so; it never reads as an empty brief.
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [brief];
}

// The checked brief's lines in words and how many requirements were left out, or null when
// checkInterviewBrief finds any problem (the check stays the backstop: nothing unchecked is shown).
export function buildBrief(
  read: SnapshotJobsRead,
  jobId: string,
  profile: ScoringProfile | null,
  stories: readonly StoryView[],
): { lines: Line[]; leftOut: number } | null {
  const job = read.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  // A requirement that can't be quoted (a soft hyphen from the ATS's HTML, a run-on paragraph)
  // is left out and counted, so it fails small instead of refusing the whole brief.
  const requirements = job.requirements.filter(quotable);
  const snapshot = buildCompanySnapshot({ company: read.company, jobs: read.jobs });
  const atoms = profile?.atoms ?? [];
  const { matched, unmatched } = matchRequirements(
    requirements.map((text) => ({ text, kind: "must" as const })),
    profile ?? { sourceId: "", atoms: [], skills: [] },
  );
  // Stories are picked by their four parts only: a story's title is no evidence (NS-265).
  const storyItems = stories.map(storyEvidence).map((s) => ({ ...s, text: s.checkText ?? s.text }));
  const brief = buildInterviewBrief({
    job,
    snapshot,
    matched: matched.map((m) => ({
      requirement: m.requirement,
      proof: [
        { source: "atom", id: m.atomId } satisfies Citation,
        ...selectEvidence(m.requirement, storyItems, STORIES_PER_MATCH).map(
          (s): Citation => ({ source: "story", id: s.id }),
        ),
      ],
    })),
    gaps: unmatched.map((u) => u.requirement),
  });
  const problems = checkInterviewBrief(brief, {
    company: read.company,
    jobs: read.jobs,
    atomIds: new Set(atoms.map((a) => a.id)),
    storyIds: new Set(stories.map((s) => s.id)),
  });
  if (problems.length > 0) return null;
  const titles = new Map(read.jobs.map((j) => [j.id, j.title]));
  const atomText = new Map(atoms.map((a) => [a.id, a.what]));
  const storyTitle = new Map(stories.map((s) => [s.id, s.title]));
  const label = (c: Citation): z.infer<typeof Source> => {
    if (c.source === "job") return { kind: "posting", label: postingText(titles.get(c.id) ?? "") };
    if (c.source === "site") return { kind: "site", label: postingText(c.id) };
    if (c.source === "atom") return { kind: "resume", label: atomText.get(c.id) ?? "" };
    return { kind: "story", label: storyTitle.get(c.id) ?? "" };
  };
  const lines = brief.lines.map((l: BriefLine) => ({
    section: l.section,
    // Posting or site text, shown back only. The check already held every line to `quotable` (no
    // hidden characters, at most 300 characters) or to a fixed stack term, so it is shown whole.
    text: l.text,
    sources: l.cites.map(label),
  }));
  return { lines, leftOut: job.requirements.length - requirements.length };
}
