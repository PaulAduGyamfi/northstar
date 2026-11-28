import type { ScoringProfile, SnapshotJobsRead, StoredInterview, StoryView } from "@northstar/db";
import {
  type BriefLine,
  buildCompanySnapshot,
  buildInterviewBrief,
  type Citation,
  checkInterviewBrief,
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
        const lines = buildBrief(read, job.id, profile, stories);
        if (lines === null) return { ok: false, status: 503, error: "brief_unchecked" };
        return { ok: true, body: { company: postingText(read.company), lines } };
      } catch {
        // An unreadable store says so; it never reads as an empty brief.
        return { ok: false, status: 503, error: "unavailable" };
      }
    },
  });
  return [brief];
}

// The checked brief's lines in words, or null when checkInterviewBrief finds any problem.
export function buildBrief(
  read: SnapshotJobsRead,
  jobId: string,
  profile: ScoringProfile | null,
  stories: readonly StoryView[],
): Line[] | null {
  const job = read.jobs.find((j) => j.id === jobId);
  if (!job) return null;
  const snapshot = buildCompanySnapshot({ company: read.company, jobs: read.jobs });
  const atoms = profile?.atoms ?? [];
  const { matched, unmatched } = matchRequirements(
    job.requirements.map((text) => ({ text, kind: "must" as const })),
    profile ?? { sourceId: "", atoms: [], skills: [] },
  );
  const storyItems = stories.map(storyEvidence);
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
  return brief.lines.map((l: BriefLine) => ({
    section: l.section,
    // Every section but match and gap quotes a posting or the site; match and gap lines are the
    // job's own requirements. All of it is posting text: shown back only, cleaned and bounded.
    text: postingText(l.text),
    sources: l.cites.map(label),
  }));
}
