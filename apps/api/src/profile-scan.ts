import {
  GRADE_DIMENSIONS,
  gradeProfile,
  MAX_FIX_SUBJECTS,
  PROFILE_FINDING_CODES,
  PROFILE_KINDS,
  PROFILE_SCAN_OUTCOMES,
  PROFILE_SCAN_SOURCES,
  type ProfileFinding,
  type ProfileScanOutcome,
  type ProfileScanSource,
} from "@northstar/domain";
import {
  auditLinkedin,
  type Claim,
  checkEmploymentFacts,
  consistencyFindings,
  keywordFindings,
  type ProfileText,
  parseLinkedinProfile,
  targetKeywords,
} from "@northstar/profile";
import { auditGitHub, auditSiteHtml, MAX_SITE_URL, type ProfileSiteRead } from "@northstar/sources";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import type { GitHubProfileRead } from "./github-profile-read.js";

// Profile scans (NS-530 slice 6, PRF-001…005), behind Paul's session. Each endpoint reads one
// source on his click, audits it with plain code and stores the scan (`saveProfileScan`) whatever
// the outcome, so a refusal shows too. The answer is the outcome code and the findings' codes and
// subjects: never a bio, README, page or export text. bin.ts binds the ports; tests fake them.

export type ProfileScanPorts = {
  readGitHub: (username: string) => Promise<GitHubProfileRead>;
  readSite: (url: string) => Promise<ProfileSiteRead>;
  // The official record and every stored profile's roles, as claims.
  consistencyInput: () => Promise<{ official: OfficialRecord; claims: Claim[] }>;
  // The queue-band jobs' requirement lines and description, one list per job, and the stored
  // profiles' text, held in memory for this scan only.
  keywordInput: () => Promise<{ jobs: string[][]; profiles: ProfileText[] }>;
  // Each source's newest stored scan.
  latest: () => Promise<LatestScan[]>;
  // The grade after each scan, oldest first (NS-556, `readGradeHistory`).
  history: () => Promise<{ at: Date; score: number; letter: string }[]>;
  // Stores one scan; throws when the database can't be written.
  save: (scan: {
    source: ProfileScanSource;
    outcome: ProfileScanOutcome;
    findings: ProfileFinding[];
    // Set only for the extension's tab read; the session's scans are the system's.
    actor?: "agent:extension";
  }) => Promise<void>;
  now: () => Date;
};

// The official record as `checkEmploymentFacts` reads it (packages/db's `OfficialPosition`).
type OfficialRecord = Parameters<typeof checkEmploymentFacts>[0];

export type LatestScan = {
  source: ProfileScanSource;
  outcome: string;
  createdAt: Date;
  findings: ProfileFinding[];
};

// The keyword scan looks at the newest jobs in the queue band, at most this many.
export const MAX_KEYWORD_JOBS = 50;

// A posting's description is cut to this many characters before matching: a job-data provider's
// may run to 200,000, and the terms a scan looks for are named early in any real posting.
export const MAX_KEYWORD_TEXT = 20_000;

type ListedJob = { id: string; status: string; fit: { band: string } | null };
type OpenJob = { id: string; requirements: string[]; description: string | null };

// The keyword scan's jobs: ready ones whose latest score is in the queue band and whose posting
// isn't closed (in `open`), in `listed`'s order (newest first), at most `max`, each its
// requirement lines and its cut description. Closed jobs are dropped before the cap, so they
// never crowd out open ones.
export function keywordJobs(
  listed: readonly ListedJob[],
  open: readonly OpenJob[],
  max: number,
): string[][] {
  const byId = new Map(open.map((j) => [j.id, j]));
  return listed
    .flatMap((j) => {
      const job = byId.get(j.id);
      return j.status === "ready" && j.fit?.band === "queue" && job ? [job] : [];
    })
    .slice(0, max)
    .map((j) => [...j.requirements, (j.description ?? "").slice(0, MAX_KEYWORD_TEXT)]);
}

type Words = { atoms: readonly { what: string; how: readonly string[] }[]; skills: string[] };

// Each stored profile's own words: its lines with their how-parts, and the skills it lists itself
// as tags (the resume's skills, LinkedIn's Skills.csv). Never Growth's course skills, which no
// profile document shows. LinkedIn's headline and About aren't stored, so they aren't here.
export function profileTexts(profiles: {
  resume: Words | null;
  linkedin: Words;
  site: Words;
}): ProfileText[] {
  const text = (w: Words) => w.atoms.map((a) => [a.what, ...a.how].join("\n")).join("\n");
  return [
    ...(profiles.resume
      ? [{ profile: "resume" as const, text: text(profiles.resume), tags: profiles.resume.skills }]
      : []),
    { profile: "linkedin", text: text(profiles.linkedin), tags: profiles.linkedin.skills },
    { profile: "site", text: text(profiles.site), tags: profiles.site.skills },
  ];
}

// A LinkedIn export's two CSVs are small; these caps hold far larger profiles.
export const MAX_LINKEDIN_CSV_CHARS = 256 * 1024;

const ALL_CODES = Object.values(PROFILE_FINDING_CODES).flat() as [string, ...string[]];

const ScanAnswer = z.object({
  outcome: z.enum(PROFILE_SCAN_OUTCOMES),
  findings: z.array(
    z.object({
      code: z.enum(ALL_CODES),
      subject: z.string().nullable(),
      profile: z.enum(PROFILE_KINDS).nullable(),
    }),
  ),
});

// The grade's answer: the score, its letter, each dimension's weight and points, and every fix
// (a finding code with its count, subjects and profiles, or a source to check). Codes only.
const GradeAnswer = z.object({
  score: z.number().int().min(0).max(100),
  letter: z.enum(["A", "B", "C", "D", "F"]),
  dimensions: z.array(
    z.object({
      dimension: z.enum(GRADE_DIMENSIONS),
      weight: z.number().int().min(1).max(100),
      points: z.number().int().min(0).max(100),
    }),
  ),
  fixes: z.array(
    z.discriminatedUnion("kind", [
      z.object({
        kind: z.literal("finding"),
        source: z.enum(PROFILE_SCAN_SOURCES),
        code: z.enum(ALL_CODES),
        dimension: z.enum(GRADE_DIMENSIONS),
        impact: z.number().int().min(1).max(100),
        count: z.number().int().min(1),
        subjects: z.array(z.string()).max(MAX_FIX_SUBJECTS),
        profiles: z.array(z.enum(PROFILE_KINDS)),
      }),
      z.object({
        kind: z.literal("check"),
        source: z.enum(PROFILE_SCAN_SOURCES),
        outcome: z.enum(PROFILE_SCAN_OUTCOMES).nullable(),
        impact: z.number().int().min(1).max(100),
      }),
    ]),
  ),
});

// The answer for one scan, once stored; a failed store is a bare 503.
type Answer =
  | { ok: true; body: z.infer<typeof ScanAnswer> }
  | { ok: false; status: 503; error: string };

export function profileScanEndpoints(ports: ProfileScanPorts): AnyEndpoint[] {
  const stored = async (
    source: ProfileScanSource,
    outcome: ProfileScanOutcome,
    findings: ProfileFinding[],
    actor?: "agent:extension",
  ): Promise<Answer> => {
    try {
      await ports.save({ source, outcome, findings, ...(actor ? { actor } : {}) });
    } catch {
      // Postgres down: the scan isn't kept, so the page says it couldn't be checked.
      return { ok: false, status: 503, error: "unavailable" };
    }
    return {
      ok: true,
      body: {
        outcome,
        findings: findings.map((f) => ({ code: f.code, subject: f.subject, profile: f.profile })),
      },
    };
  };
  const github = endpoint({
    method: "POST",
    path: "/profile/scan/github",
    auth: "session",
    // The username's own pattern is checked by the reader, which answers `invalid`.
    input: z.object({ username: z.string().max(100) }),
    output: ScanAnswer,
    handler: async ({ username }) => {
      const read = await ports.readGitHub(username);
      const outcome: ProfileScanOutcome = read.ok ? "ok" : read.reason;
      const findings = read.ok ? auditGitHub(read.profile, read.repos, ports.now()) : [];
      return stored("github", outcome, findings);
    },
  });
  const site = endpoint({
    method: "POST",
    path: "/profile/scan/site",
    auth: "session",
    // The URL's own checks (https, no port or credentials) are the reader's, which answers why.
    input: z.object({ url: z.string().max(MAX_SITE_URL) }),
    output: ScanAnswer,
    handler: async ({ url }) => {
      const read = await ports.readSite(url);
      if (!read.ok) {
        // An http: address is read as nothing and found not https (the spec's slice 1 decision).
        if (read.reason === "not_https") {
          return stored("site", "ok", [
            { source: "site", code: "site_not_https", subject: null, profile: null },
          ]);
        }
        return stored("site", read.reason, []);
      }
      return stored("site", "ok", auditSiteHtml(read.url, read.html));
    },
  });
  const linkedin = endpoint({
    method: "POST",
    path: "/profile/scan/linkedin",
    auth: "session",
    // Two CSVs as text, as the network import sends Connections.csv (NS-531): six bytes a
    // character at most (JSON writes a control character as \u00XX), plus the JSON around them.
    maxBodyBytes: MAX_LINKEDIN_CSV_CHARS * 2 * 6 + 4096,
    input: z.object({
      profile: z.string().max(MAX_LINKEDIN_CSV_CHARS),
      skills: z.string().max(MAX_LINKEDIN_CSV_CHARS).optional(),
    }),
    output: ScanAnswer,
    handler: async ({ profile, skills }) => {
      // Parsed in memory and dropped: the headline and About text never leave this handler.
      const read = parseLinkedinProfile(skills === undefined ? { profile } : { profile, skills });
      if (!read.ok) return stored("linkedin", "invalid", []);
      return stored(
        "linkedin",
        "ok",
        auditLinkedin({
          headline: read.value.headline,
          about: read.value.summary,
          skillCount: read.value.skillCount,
          // The export has no Featured section: only the tab read (slice 7) can tell.
          hasFeatured: null,
        }),
      );
    },
  });
  const consistency = endpoint({
    method: "POST",
    path: "/profile/scan/consistency",
    auth: "session",
    input: z.object({}),
    output: ScanAnswer,
    handler: async () => {
      let input: { official: OfficialRecord; claims: Claim[] };
      try {
        input = await ports.consistencyInput();
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (input.official.length === 0) return stored("consistency", "no_record", []);
      if (input.claims.length === 0) return stored("consistency", "no_profiles", []);
      const mismatches = checkEmploymentFacts(input.official, input.claims);
      return stored("consistency", "ok", consistencyFindings(mismatches));
    },
  });
  const keywords = endpoint({
    method: "POST",
    path: "/profile/scan/keywords",
    auth: "session",
    input: z.object({}),
    output: ScanAnswer,
    handler: async () => {
      let input: { jobs: string[][]; profiles: ProfileText[] };
      try {
        input = await ports.keywordInput();
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      if (input.jobs.length === 0) return stored("keywords", "no_jobs", []);
      const said = input.profiles.filter(
        (p) => p.text.trim() !== "" || (p.tags ?? []).some((tag) => tag.trim() !== ""),
      );
      if (said.length === 0) return stored("keywords", "no_profiles", []);
      // Only the fixed STACK_TERMS names: a posting's own words never become a subject.
      const targets = targetKeywords(input.jobs);
      if (targets.length === 0) return stored("keywords", "no_keywords", []);
      return stored("keywords", "ok", keywordFindings(targets, said));
    },
  });
  // The extension's read of Paul's own open LinkedIn profile tab (slice 7), on his click: only
  // whether the headline, About and Featured sections show, never their text. It stores the
  // LinkedIn scan the facts give and reads nothing of Paul's (the extension key opens no read).
  // A fixed word standing for a section the tab read found showing: its text never reaches here.
  const SHOWN = "shown";
  const tab = endpoint({
    method: "POST",
    path: "/extension/profile-tab",
    auth: "extension",
    // Three booleans: 1 KB is far more than they need (ADR-0019 asks each extension endpoint).
    maxBodyBytes: 1024,
    input: z.object({ headline: z.boolean(), about: z.boolean(), featured: z.boolean() }).strict(),
    output: ScanAnswer,
    handler: async (facts) =>
      stored(
        "linkedin",
        "ok",
        auditLinkedin({
          // The check asks only whether each part says something; the tab read already answered.
          headline: facts.headline ? SHOWN : "",
          about: facts.about ? SHOWN : "",
          // A profile tab shows only the top few skills: the count is unknown.
          skillCount: null,
          hasFeatured: facts.featured,
        }),
        "agent:extension",
      ),
  });
  const list = endpoint({
    method: "GET",
    path: "/profile/scans",
    auth: "session",
    input: z.object({}),
    output: z.object({
      scans: z.array(
        ScanAnswer.extend({
          source: z.enum(PROFILE_SCAN_SOURCES),
          scannedAt: z.string(),
        }),
      ),
    }),
    handler: async () => {
      let latest: LatestScan[];
      try {
        latest = await ports.latest();
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      // Field by field, and only outcomes on the fixed list (a stored row passed it already).
      const scans = latest.flatMap((s) => {
        const outcome = z.enum(PROFILE_SCAN_OUTCOMES).safeParse(s.outcome);
        if (!outcome.success) return [];
        return [
          {
            source: s.source,
            outcome: outcome.data,
            scannedAt: s.createdAt.toISOString(),
            findings: s.findings.map((f) => ({
              code: f.code,
              subject: f.subject,
              profile: f.profile,
            })),
          },
        ];
      });
      return { ok: true, body: { scans } };
    },
  });
  // The Profile Grade (NS-554, GRD-001/002): plain code over the same newest scans, read-only.
  const grade = endpoint({
    method: "GET",
    path: "/profile/grade",
    auth: "session",
    input: z.object({}),
    output: GradeAnswer,
    handler: async () => {
      let latest: LatestScan[];
      try {
        latest = await ports.latest();
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      return { ok: true, body: gradeProfile(latest) };
    },
  });
  // The grade's history (NS-556, GRD-004): a time, a score and a letter per stored scan, read-only.
  const history = endpoint({
    method: "GET",
    path: "/profile/grade/history",
    auth: "session",
    input: z.object({}),
    output: z.object({
      history: z.array(
        z.object({
          at: z.string(),
          score: z.number().int().min(0).max(100),
          letter: z.enum(["A", "B", "C", "D", "F"]),
        }),
      ),
    }),
    handler: async () => {
      let rows: Awaited<ReturnType<ProfileScanPorts["history"]>>;
      try {
        rows = await ports.history();
      } catch {
        return { ok: false, status: 503, error: "unavailable" };
      }
      // Field by field: a stored letter the table's CHECK already held to the fixed list. A score the
      // CHECK holds to its parts' sum, so 0–100; the output schema checks it again.
      const history = rows.flatMap((r) => {
        const letter = z.enum(["A", "B", "C", "D", "F"]).safeParse(r.letter);
        return letter.success
          ? [{ at: r.at.toISOString(), score: r.score, letter: letter.data }]
          : [];
      });
      return { ok: true, body: { history } };
    },
  });
  return [github, site, linkedin, consistency, keywords, tab, list, grade, history];
}
