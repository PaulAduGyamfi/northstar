import {
  PROFILE_FINDING_CODES,
  PROFILE_KINDS,
  PROFILE_SCAN_OUTCOMES,
  type ProfileFinding,
  type ProfileScanOutcome,
  type ProfileScanSource,
} from "@northstar/domain";
import { auditGitHub } from "@northstar/sources";
import { z } from "zod";
import { type AnyEndpoint, endpoint } from "./endpoint.js";
import type { GitHubProfileRead } from "./github-profile-read.js";

// Profile scans (NS-530 slice 6, PRF-001…005), behind Paul's session. Each endpoint reads one
// source on his click, audits it with plain code and stores the scan (`saveProfileScan`) whatever
// the outcome, so a refusal shows too. The answer is the outcome code and the findings' codes and
// subjects: never a bio, README, page or export text. bin.ts binds the ports; tests fake them.

export type ProfileScanPorts = {
  readGitHub: (username: string) => Promise<GitHubProfileRead>;
  // Stores one scan; throws when the database can't be written.
  save: (scan: {
    source: ProfileScanSource;
    outcome: ProfileScanOutcome;
    findings: ProfileFinding[];
  }) => Promise<void>;
  now: () => Date;
};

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

export function profileScanEndpoints(ports: ProfileScanPorts): AnyEndpoint[] {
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
      try {
        await ports.save({ source: "github", outcome, findings });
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
    },
  });
  return [github];
}
