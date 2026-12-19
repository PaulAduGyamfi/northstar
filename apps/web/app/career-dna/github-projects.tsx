import { ChevronDown } from "lucide-react";
import { type GitHubProject, githubEvidenceLine } from "../../src/github-projects";
import styles from "./career-dna.module.css";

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
            Open your GitHub profile. In the Northstar extension, choose{" "}
            <strong>Use this as my GitHub profile</strong>.
          </li>
          <li>Open a public project, commit or pull request.</li>
          <li>
            Choose <strong>Sync GitHub project</strong> in the extension.
          </li>
        </ol>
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
            <li key={project.projectId}>
              <h3>
                <a href={project.repositoryUrl} target="_blank" rel="noreferrer">
                  {project.repositoryUrl.split("/").slice(-2).join("/")}
                </a>
              </h3>
              <p>{githubEvidenceLine(project)}</p>
              {project.attribution === "matched" && project.commits.length > 0 && (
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
