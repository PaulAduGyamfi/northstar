import { type GitHubProject, githubEvidenceLine } from "../../src/github-projects";
import styles from "./career-dna.module.css";

export function GitHubProjects({ projects }: { projects: GitHubProject[] }) {
  return (
    <>
      <p>
        Open a public project on GitHub. Click Sync GitHub project in the extension. To link your
        work, open your own GitHub profile and choose it in the extension.
      </p>
      <p>
        Stars and the full project language mix are stats, not skill ratings. Open a public commit
        or pull request. Sync it to pick that milestone. For a pull request we check up to five of
        your commits among the first 100 and keep up to two with code changes. Sync the main project
        page to use your two latest commits. To keep a separate record,{" "}
        <a href="#work-samples">add a work sample</a>.
      </p>
      {projects.length === 0 ? (
        <p>No GitHub projects synced yet.</p>
      ) : (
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
