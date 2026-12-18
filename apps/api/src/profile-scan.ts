import {
  PROFILE_FINDING_CODES,
  PROFILE_KINDS,
  PROFILE_SCAN_OUTCOMES,
  type ProfileFinding,
  type ProfileScanOutcome,
  type ProfileScanSource,
} from "@northstar/domain";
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

// The answer for one scan, once stored; a failed store is a bare 503.
type Answer =
  | { ok: true; body: z.infer<typeof ScanAnswer> }
  | { ok: false; status: 503; error: string };

export function profileScanEndpoints(ports: ProfileScanPorts): AnyEndpoint[] {
  const stored = async (
    source: ProfileScanSource,
    outcome: ProfileScanOutcome,
    findings: ProfileFinding[],
  ): Promise<Answer> => {
    try {
      await ports.save({ source, outcome, findings });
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
  return [github, site];
}
