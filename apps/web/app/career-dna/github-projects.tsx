import { ChevronDown, CircleAlert, FolderCode } from "lucide-react";
import {
  type GitHubProject,
  githubEvidenceLine,
  projectSkillSources,
  type RepositorySkill,
} from "../../src/github-projects";
import styles from "./career-dna.module.css";
import github from "./github-projects.module.css";

function projectName(project: GitHubProject) {
  return project.repositoryUrl.split("/").slice(-2).join("/");
}

function SkillList({ skills }: { skills: RepositorySkill[] }) {
  return (
    <dl className={github.skills}>
      {skills.map(({ name, sources }) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{sources.map((source) => projectSkillSources[source]).join(" · ")}</dd>
        </div>
      ))}
    </dl>
  );
}

function ProjectSkills({ project }: { project: GitHubProject }) {
  if (project.fork || project.attribution === "fork") return null;
  const skills = project.repositorySkills;
  if (!skills && !project.scanIncomplete)
    return <p>Sync from the main project page on GitHub to find more skills.</p>;

  const total = skills?.length ?? 0;
  const more = total - 4;
  return (
    <div className={github.scan}>
      <h4>
        <FolderCode size={16} aria-hidden="true" />
        {total
          ? `${total} ${total === 1 ? "skill" : "skills"} across the project`
          : "Project skills"}
      </h4>
      {project.scanIncomplete && (
        <p className={github.partial}>
          <CircleAlert size={15} aria-hidden="true" />
          Partial scan. Some skills may be missing.
        </p>
      )}
      {skills && total > 0 ? (
        <>
          <p>
            This list can include work by others. Only your own code changes count as GitHub
            evidence.
          </p>
          <SkillList skills={skills.slice(0, 4)} />
          {more > 0 && (
            <details className={github.more}>
              <summary>
                <span>
                  Show {more} more {more === 1 ? "skill" : "skills"}
                </span>
                <span>Show fewer skills</span>
                <span className="visually-hidden"> for {projectName(project)}</span>
              </summary>
              <SkillList skills={skills.slice(4)} />
            </details>
          )}
        </>
      ) : (
        <p>No skills found in the parts we checked.</p>
      )}
    </div>
  );
}

export function GitHubProjects({ projects }: { projects: GitHubProject[] }) {
  return (
    <>
      {projects.length === 0 && <p>No GitHub projects synced yet.</p>}
      <details className={styles.setup}>
        <summary>
          How to sync a project <ChevronDown size={16} aria-hidden="true" />
        </summary>
        <ol>
          <li>
            To link your own code changes, open your GitHub profile. In the Northstar extension,
            choose <strong>Use this as my GitHub profile</strong>.
          </li>
          <li>Open a public project, commit or pull request.</li>
          <li>
            Choose <strong>Sync GitHub project</strong> in the extension.
          </li>
        </ol>
        <p>
          Project skills come from files, code imports, the README, topics, tags and other project
          details.
        </p>
        <p>
          A project sync checks your two latest commits. For a pull request, Northstar checks up to
          five of yours among the first 100 commits and keeps up to two with code changes.
        </p>
        <p>
          Stars and project languages are stats, not skill ratings. To keep a separate record,{" "}
          <a href="#work-samples">add a work sample</a>.
        </p>
      </details>
      {projects.length > 0 && (
        <ul className={styles.list}>
          {projects.map((project) => (
            <li key={project.projectId} className={github.project}>
              <h3>
                <a href={project.repositoryUrl} target="_blank" rel="noreferrer">
                  {projectName(project)}
                </a>
              </h3>
              <h4>Your code changes</h4>
              <p>{githubEvidenceLine(project)}</p>
              {!project.fork &&
                project.username &&
                project.attribution === "matched" &&
                project.commits.length > 0 && (
                  <ul aria-label="Code change sources">
                    {project.commits.map((commit) => (
                      <li key={commit.sha}>
                        <a
                          href={`${project.repositoryUrl}/commit/${commit.sha}`}
                          target="_blank"
                          rel="noreferrer"
                        >
                          View change {commit.sha.slice(0, 7)}
                        </a>
                        {commit.languages.length > 0 && ` · ${commit.languages.join(", ")}`}
                        {commit.tools?.length ? ` · ${commit.tools.join(", ")}` : null}
                      </li>
                    ))}
                  </ul>
                )}
              <ProjectSkills project={project} />
              <p>
                {project.stars.toLocaleString("en")} stars · {project.forks.toLocaleString("en")}{" "}
                forks
              </p>
              {project.languages.length > 0 && (
                <p>
                  Project language mix:{" "}
                  {project.languages.map((language) => language.name).join(", ")}
                </p>
              )}
              <p>
                Last synced{" "}
                <time dateTime={project.savedAt}>
                  {new Date(project.savedAt).toLocaleString("en", { timeZone: "UTC" })} UTC
                </time>
              </p>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
