import { createHash, randomUUID } from "node:crypto";
import { type CandidateId, GitHubSnapshot } from "@northstar/domain";
import { sql } from "drizzle-orm";
import { syncAiProject } from "./ai-project-write.js";
import type { Db } from "./db.js";
import { GrowthStorageError } from "./growth-storage-error.js";
import { domainEvent } from "./schema.js";

export type StoredGitHubProject = GitHubSnapshot & {
  projectId: string;
  snapshotId: string;
  savedAt: string;
};
// Snapshot history survives removal, but removed projects never contribute current evidence.
export async function readGitHubProjects(
  db: Db,
  candidateId: CandidateId,
): Promise<StoredGitHubProject[]> {
  try {
    const rows = (await db.execute(sql`with latest as (
    select distinct on (s.repository_url) s.id,s.position,s.snapshot,s.created_at,p.id as project_id
    from github_project_snapshot s join growth_ai_project p
      on p.candidate_id=s.candidate_id and p.project_url=s.repository_url
    where s.candidate_id=${candidateId}
    order by s.repository_url,s.position desc
  ) select * from latest order by position desc limit 50`)) as unknown as {
      rows: { id: string; project_id: string; snapshot: unknown; created_at: Date | string }[];
    };
    return rows.rows.map((row) => ({
      ...GitHubSnapshot.parse(row.snapshot),
      projectId: row.project_id,
      snapshotId: row.id,
      savedAt: new Date(row.created_at).toISOString(),
    }));
  } catch (error) {
    throw new GrowthStorageError("github.project_read", error);
  }
}

export async function saveGitHubProject(
  db: Db,
  input: { candidateId: CandidateId; snapshot: GitHubSnapshot },
): Promise<
  { ok: true; projectId: string; saved: boolean } | { ok: false; reason: "invalid" | "removed" }
> {
  const checked = GitHubSnapshot.safeParse(input.snapshot);
  if (!checked.success) return { ok: false, reason: "invalid" };
  const snapshot = checked.data;
  const contentSha = createHash("sha256").update(JSON.stringify(snapshot)).digest("hex");
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`select id from candidate where id=${input.candidateId} for update`);
      const linked = await syncAiProject(tx, {
        candidateId: input.candidateId,
        snapshot: {
          projectUrl: snapshot.repositoryUrl,
          title: null,
          percent: null,
        },
      });
      if (!linked.ok)
        return {
          ok: false as const,
          reason: linked.error.kind === "Removed" ? ("removed" as const) : ("invalid" as const),
        };
      const previous = (await tx.execute(sql`select content_sha256 from github_project_snapshot
     where candidate_id=${input.candidateId} and repository_url=${snapshot.repositoryUrl}
     order by position desc limit 1`)) as unknown as { rows: { content_sha256: string }[] };
      if (previous.rows[0]?.content_sha256 === contentSha)
        return { ok: true as const, projectId: linked.project.id, saved: false };
      const id = randomUUID();
      await tx.execute(sql`insert into github_project_snapshot(id,candidate_id,repository_url,content_sha256,snapshot)
     values(${id},${input.candidateId},${snapshot.repositoryUrl},${contentSha},${JSON.stringify(snapshot)}::jsonb)`);
      await tx.insert(domainEvent).values({
        id: randomUUID(),
        candidateId: input.candidateId,
        aggregate: `growth_project:${linked.project.id}`,
        type: "growth.github_synced",
        actor: "user",
        reason: "Synced public GitHub project evidence",
        inputsSummary: "",
        payload: {
          projectId: linked.project.id,
          snapshotId: id,
          commits: snapshot.commits.length,
        },
        links: [],
        traceId: null,
        idempotencyKey: `github-snapshot:${id}`,
        occurredAt: new Date(),
      });
      return { ok: true as const, projectId: linked.project.id, saved: true };
    });
  } catch (error) {
    throw new GrowthStorageError("github.project_save", error);
  }
}

export function githubProjectEvidence(project: StoredGitHubProject) {
  if (project.fork || project.attribution !== "matched") return null;
  const languages = [...new Set(project.commits.flatMap((c) => c.languages))].sort();
  if (languages.length === 0) return null;
  const links = project.commits.map((c) => `${project.repositoryUrl}/commit/${c.sha}`);
  return {
    id: project.projectId,
    kind: "project" as const,
    what: `GitHub source changes: ${languages.join(", ")}`,
    how: languages,
    quote: `GitHub links ${languages.join(", ")} source changes to ${project.username}: ${links.join(" ")}. This is activity evidence, not a skill rating.`,
  };
}
